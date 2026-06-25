import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useApi } from "./use-post";

// Updated API response types based on the new structure
interface WashProgram {
  id: string;
  name: string;
  price_per_second: string;
  icon?: string; // Added for UI display
}

interface KioskStatusResponse {
  kiosk_state: number;
  session_id: string | null;
  session_state: SessionState | null;
  balance: number | null;
  programs: WashProgram[];
}

type SessionState =
  | "IDLE"
  | "AWAITING_PAYMENT"
  | "READY"
  | "ACTIVE"
  | "PAUSED"
  | "COMPLETED"
  | "AWAITING_SELECTION";

// WebSocket message types
interface WebSocketMessage {
  t: string; // message type
  p: any; // message payload
}

interface BalanceAddedPayload {
  amount: string;
  balance_state: SessionState;
}

interface BalanceUpdatePayload {
  balance: string;
  session_state: SessionState;
  program_id?: string; // Добавляем поле для идентификатора программы
}

interface IdleTimerUpdatePayload {
  is_active: boolean;
  remaining_seconds: number;
  total_seconds: number;
}

export function useWashingService() {
  const api = useApi();
  const [balance, setBalance] = useState(0);
  const [initialBalance, setInitialBalance] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(0);
  const [selectedProgram, setSelectedProgram] = useState<WashProgram | null>(
    null,
  );

  const [isRunning, setIsRunning] = useState(false);
  const [showAlert, setShowAlert] = useState<string | null>(null);
  const [maxTime, setMaxTime] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [programs, setPrograms] = useState<WashProgram[]>([]);
  const [isInitialized, setIsInitialized] = useState(false);
  const [currencySymbol, setCurrencySymbol] = useState("UZS");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [idleTimerData, setIdleTimerData] = useState({
    isActive: false,
    remainingTime: 0,
    totalTime: 90,
    remaining_seconds: 0,
  });
  const MAX_RETRIES = 5; // Увеличиваем количество попыток

  // WebSocket related refs and state
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pingIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const healthCheckIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const lastMessageTimeRef = useRef<number>(Date.now());
  const [wsConnected, setWsConnected] = useState(false);
  const isMounted = useRef(false);
  const lastCloseCode = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const reconnectAttemptRef = useRef(0);
  const firstConnectionRef = useRef(true);
  const pendingConnectionRef = useRef(false);
  const programRestoredFromWsRef = useRef(false);
  const sessionStatusCheckedRef = useRef(false);
  const statusCheckInProgressRef = useRef(false);

  const formatTime = useCallback((seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }, []);

  const calculateTimeRemaining = useCallback(
    (currentBalance: number, program: WashProgram | null) => {
      if (!program) return 0;
      const ratePerSecond = Number.parseFloat(program.price_per_second);
      if (isNaN(ratePerSecond) || ratePerSecond <= 0) return 0;
      return Math.floor(currentBalance / ratePerSecond);
    },
    [],
  );

  const status = useMemo(() => {
    if (balance <= 0) return "Простой";
    return isRunning ? "Работает" : "Готов к запуску";
  }, [isRunning, balance]);

  // Вычисляем статус соединения для UI
  const connectionStatus = useMemo(() => {
    if (wsConnected) return "подключено";
    if (lastCloseCode.current === 1012) return "сервер перезапускается";
    return "отключено";
  }, [wsConnected]);

  // Очистка всех таймеров и интервалов
  const clearAllTimers = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }

    if (healthCheckIntervalRef.current) {
      clearInterval(healthCheckIntervalRef.current);
      healthCheckIntervalRef.current = null;
    }
  }, []);

  const processStatusUpdate = useCallback(
    (data: any) => {
      if (data.data && Array.isArray(data.data)) {
        setPrograms(data.data);
      }

      if (data.session_id) {
        setSessionId(data.session_id);
      }

      if (data.balance !== null && data.balance !== undefined) {
        setBalance(data.balance);

        if (!initialBalance || initialBalance < data.balance) {
          setInitialBalance(data.balance);
        }

        if (selectedProgram) {
          const remaining = calculateTimeRemaining(
            data.balance,
            selectedProgram,
          );
          setTimeRemaining(remaining);
        }
      }

      // Более явная обработка статуса сессии
      if (data.session_state) {
        if (data.session_state === "ACTIVE") {
          setIsRunning(true);
          sessionStatusCheckedRef.current = true;
        } else if (data.session_state === "PAUSED") {
          setIsRunning(false);
          sessionStatusCheckedRef.current = true;
        } else if (
          data.session_state === "IDLE" ||
          data.session_state === "COMPLETED"
        ) {
          // При IDLE или COMPLETED нет активной программы
          if (!programRestoredFromWsRef.current) {
            setSelectedProgram(null);
          }
          setIsRunning(false);
          sessionStatusCheckedRef.current = true;
        }
      }

      // Если есть баланс, но нет статуса сессии (иногда случается)
      if (
        data.balance &&
        data.balance > 0 &&
        selectedProgram &&
        !data.session_state
      ) {
        setIsRunning(true);
      }
    },
    [calculateTimeRemaining, initialBalance, selectedProgram],
  );

  // Функция для проверки доступности сервера - улучшенная с предотвращением кэширования
  const checkServerAvailable = useCallback(async () => {
    try {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();

      // Уменьшаем таймаут для проверки доступности сервера
      const timeoutId = setTimeout(() => {
        if (abortControllerRef.current) {
          abortControllerRef.current.abort();
        }
      }, 1000); // 1 секунда вместо 3

      const signal = abortControllerRef.current.signal;

      // Добавляем случайный параметр для предотвращения кэширования
      const timestamp = Date.now();
      const response = await fetch(`/api/status?_=${timestamp}`, {
        signal,
        method: "GET",
        cache: "no-store", // Более строгая политика отключения кэша
        headers: {
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
          Expires: "0",
        },
      });

      clearTimeout(timeoutId);

      return response.ok;
    } catch (error) {
      console.log("Server check failed:", error);
      return false;
    } finally {
      abortControllerRef.current = null;
    }
  }, []);

  // Функция управления повторными подключениями
  const scheduleReconnect = useCallback(
    (delayMs: number = 0, resetRetries = false) => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }

      if (resetRetries) {
        setRetryCount(0);
        reconnectAttemptRef.current = 0;
      }

      // Если это первое соединение, делаем его очень быстрым
      if (firstConnectionRef.current) {
        delayMs = 100; // Очень короткая задержка для первой попытки
      }

      // Если задержка не указана, используем экспоненциальную задержку
      const delay =
        delayMs > 0
          ? delayMs
          : Math.min(1000 * Math.pow(1.5, retryCount), 5000);

      reconnectTimeoutRef.current = setTimeout(() => {
        if (isMounted.current) {
          initializeWebSocket();
        }
      }, delay);
    },
    [retryCount],
  );
  const fetchStatus = useCallback(async () => {
    setCurrencySymbol("");
    try {
      setIsLoading(true);

      const authHeader =
        "Basic " + btoa("desktop_client:carwash_desktop_2024!");

      const response = await api.get<KioskStatusResponse>({
        url: `https://qarshi-carwash.uz/api/v1/desktop/services`,
        headers: {
          Authorization: authHeader,
        },
      });

      processStatusUpdate(response);

      setIsInitialized(true);
      setRetryCount(0);
      setIsLoading(false);

      // Проверяем, нужно ли инициализировать WebSocket
      if (
        !wsConnected &&
        (!wsRef.current ||
          wsRef.current.readyState === WebSocket.CLOSED ||
          wsRef.current.readyState === WebSocket.CLOSING)
      ) {
        setTimeout(() => {
          if (isMounted.current) {
            initializeWebSocket();
          }
        }, 100);
      }
    } catch (error) {
      console.error("Failed to fetch status:", error);
      setIsLoading(false);

      if (!isInitialized) {
        setShowAlert(
          "Не удалось получить статус. Пожалуйста, обновите страницу.",
        );
      }

      if (retryCount < MAX_RETRIES) {
        setRetryCount((prev) => prev + 1);
        setTimeout(() => fetchStatus(), 1000 * Math.pow(1.5, retryCount));
      }
    }
  }, [api, processStatusUpdate, isInitialized, retryCount, wsConnected]);

  const checkSessionStatusOnce = useCallback(() => {
    // Если проверка уже выполняется или условия не подходят, пропускаем
    if (
      !isMounted.current ||
      !selectedProgram ||
      !wsConnected ||
      sessionStatusCheckedRef.current ||
      statusCheckInProgressRef.current
    ) {
      return;
    }

    statusCheckInProgressRef.current = true;

    // По умолчанию активируем программу
    setIsRunning(true);

    // Выставляем флаг, что статус проверен
    sessionStatusCheckedRef.current = true;

    // Запрашиваем актуальный статус с небольшой задержкой
    setTimeout(() => {
      if (isMounted.current) {
        fetchStatus().finally(() => {
          statusCheckInProgressRef.current = false;
        });
      } else {
        statusCheckInProgressRef.current = false;
      }
    }, 300);
  }, [selectedProgram, wsConnected, fetchStatus]);

  // Вызываем проверку статуса при изменении соединения
  useEffect(() => {
    if (wsConnected && selectedProgram && !sessionStatusCheckedRef.current) {
      const timer = setTimeout(() => {
        checkSessionStatusOnce();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [wsConnected, selectedProgram, checkSessionStatusOnce]);

  const processWebSocketMessage = useCallback(
    (message: WebSocketMessage) => {
      console.log("Processing WebSocket message:", message);
      // Обновляем время последнего сообщения
      lastMessageTimeRef.current = Date.now();

      try {
        switch (message.t) {
          case "balance_added": {
            const payload = message.p as BalanceAddedPayload;
            const amount = parseFloat(payload.amount);

            if (!isNaN(amount)) {
              setBalance((prev) => {
                const newBalance = prev + amount;
                if (!initialBalance || newBalance > initialBalance) {
                  setInitialBalance(newBalance);
                }
                return newBalance;
              });

              setShowAlert(
                `Добавлено ${amount.toLocaleString()} ${currencySymbol}`,
              );
            }

            break;
          }

          case "balance_update": {
            const payload = message.p as BalanceUpdatePayload;

            if (payload && payload.balance) {
              const newBalance = parseFloat(payload.balance);

              if (!isNaN(newBalance)) {
                setBalance(newBalance);

                if (!initialBalance || newBalance > initialBalance) {
                  setInitialBalance(newBalance);
                }

                // Проверяем статус сессии в сообщении
                if (payload.session_state) {
                  if (payload.session_state === "ACTIVE") {
                    setIsRunning(true);
                    sessionStatusCheckedRef.current = true;
                  } else if (payload.session_state === "PAUSED") {
                    setIsRunning(false);
                    sessionStatusCheckedRef.current = true;
                  }
                }

                // Если newBalance > 0 и есть выбранная программа, предполагаем что она активна
                if (newBalance > 0 && selectedProgram) {
                  setIsRunning(true);
                }

                // Восстановление выбранной программы из WebSocket
                if (payload.program_id) {
                  // Если нет выбранной программы или выбрана другая программа
                  if (
                    !selectedProgram ||
                    selectedProgram.id !== payload.program_id
                  ) {
                    // Ищем программу по ID
                    const foundProgram = programs.find(
                      (prog) => prog.id === payload.program_id,
                    );

                    if (foundProgram) {
                      console.log("Found program:", foundProgram);
                      // Устанавливаем найденную программу как выбранную
                      setSelectedProgram(foundProgram);
                      programRestoredFromWsRef.current = true;

                      // Устанавливаем состояние "работает"
                      setIsRunning(true);
                      sessionStatusCheckedRef.current = true;

                      // Обновляем оставшееся время
                      const remaining = calculateTimeRemaining(
                        newBalance,
                        foundProgram,
                      );
                      setTimeRemaining(remaining);
                      setMaxTime(Math.max(maxTime, remaining));
                    } else {
                      console.warn(
                        `Program with ID ${payload.program_id} not found in available programs`,
                      );
                    }
                  }
                }

                // Если программа уже выбрана, просто обновляем время
                if (selectedProgram) {
                  const remaining = calculateTimeRemaining(
                    newBalance,
                    selectedProgram,
                  );
                  setTimeRemaining(remaining);
                }
              }
            }

            break;
          }

          case "program_selected": {
            fetchStatus();
            break;
          }

          case "program_started": {
            setIsRunning(true);
            sessionStatusCheckedRef.current = true;
            fetchStatus();
            break;
          }

          case "program_paused": {
            setIsRunning(false);
            sessionStatusCheckedRef.current = true;
            fetchStatus();
            break;
          }

          case "session_finished": {
            setSelectedProgram(null);
            setIsRunning(false);
            sessionStatusCheckedRef.current = true;
            fetchStatus();
            break;
          }

          case "pong": {
            // Обработка ответа на ping
            console.log("Received pong from server");
            break;
          }

          case "idle_timer_update": {
            // Обработка обновления таймера неактивности
            const payload = message.p as IdleTimerUpdatePayload;
            console.log("Idle timer update received:", payload);

            // Корректировка значений, если они аномально большие
            const remainingSeconds =
              payload.remaining_seconds < 10000
                ? payload.remaining_seconds
                : payload.total_seconds;

            setIdleTimerData({
              isActive: payload.is_active,
              remainingTime: remainingSeconds,
              totalTime: payload.total_seconds,
              remaining_seconds: payload.remaining_seconds,
            });
            break;
          }

          case "balance_updated":
          case "status_update":
          default:
            console.log(
              "Unknown or generic WebSocket message type:",
              message.t,
            );
            fetchStatus();
        }
      } catch (error) {
        console.error("Error processing WebSocket message:", error);
        fetchStatus();
      }
    },
    [
      fetchStatus,
      initialBalance,
      calculateTimeRemaining,
      selectedProgram,
      currencySymbol,
      programs,
      maxTime,
    ],
  );

  // Улучшенная функция для инициализации WebSocket
  const initializeWebSocket = useCallback(async () => {
    // Предотвращаем параллельные попытки подключения
    if (pendingConnectionRef.current) {
      console.log("Connection already in progress, skipping");
      return;
    }

    pendingConnectionRef.current = true;

    try {
      // Если последнее соединение закрылось с кодом 1012, игнорируем проверку доступности
      // для первого переподключения, так как оно часто дает ложные негативные результаты
      if (
        lastCloseCode.current === 1012 &&
        (firstConnectionRef.current || reconnectAttemptRef.current === 0)
      ) {
        console.log(
          "First reconnect after server restart - skipping availability check",
        );
        // Продолжаем без проверки
      }
      // Для последующих попыток сохраняем проверку доступности
      else if (lastCloseCode.current === 1012) {
        console.log("Checking server availability before reconnecting...");
        const isAvailable = await checkServerAvailable();

        if (!isAvailable) {
          console.log("Server not available yet, delaying reconnect");
          scheduleReconnect(300); // Сокращаем время ожидания
          pendingConnectionRef.current = false;
          return;
        }

        console.log(
          "Server is available, proceeding with WebSocket connection",
        );
        lastCloseCode.current = null;
      }

      // Предотвращаем повторную инициализацию, если соединение устанавливается
      if (wsRef.current && wsRef.current.readyState === WebSocket.CONNECTING) {
        console.log("WebSocket connection already in progress");
        pendingConnectionRef.current = false;
        return;
      }

      // Очищаем все таймеры и интервалы перед созданием нового соединения
      clearAllTimers();

      // Безопасно закрываем существующее соединение
      if (wsRef.current) {
        const existingSocket = wsRef.current;
        wsRef.current = null;

        try {
          console.log("Closing existing WebSocket connection");
          existingSocket.onclose = null; // Отключаем обработчик закрытия
          existingSocket.onerror = null; // Отключаем обработчик ошибок
          existingSocket.close();
        } catch (err) {
          console.error("Error closing existing WebSocket:", err);
        }
      }

      // Защита от создания соединения после размонтирования
      if (!isMounted.current) {
        console.log("Component not mounted, skipping WebSocket initialization");
        pendingConnectionRef.current = false;
        return;
      }

      // Формирование URL WebSocket
      const baseURL = import.meta.env.VITE_CONTROLLER_WS || "10.10.4.230:8000";
      const cleanBaseURL = baseURL.replace(/^(ws|wss):\/\//, "");
      const wsUrl = `ws://${cleanBaseURL}/ws`;

      // Создание соединения с задержкой
      // setTimeout(() => {
      //   if (!isMounted.current) {
      //     pendingConnectionRef.current = false;
      //     return;
      //   }

      //   try {
      //     const ws = new WebSocket(wsUrl);
      //     wsRef.current = ws;
      //     lastMessageTimeRef.current = Date.now(); // Сбрасываем время последнего сообщения

      //     // Обработчик открытия соединения
      //     ws.onopen = () => {
      //       console.log("WebSocket connection established");
      //       setWsConnected(true);
      //       setRetryCount(0);
      //       reconnectAttemptRef.current = 0;
      //       firstConnectionRef.current = false;
      //       pendingConnectionRef.current = false;

      //       // Проверяем статус после успешного подключения
      //       if (selectedProgram && !sessionStatusCheckedRef.current) {
      //         setTimeout(() => checkSessionStatusOnce(), 300);
      //       }

      //       // Настраиваем ping для поддержания соединения активным
      //       pingIntervalRef.current = setInterval(() => {
      //         if (ws.readyState === WebSocket.OPEN) {
      //           console.log("Sending ping to keep connection alive");
      //           try {
      //             ws.send(JSON.stringify({ t: "ping" }));
      //           } catch (e) {
      //             console.error("Error sending ping:", e);
      //           }
      //         }
      //       }, 30000); // Отправка ping каждые 30 секунд

      //       // Настраиваем проверку здоровья соединения
      //       healthCheckIntervalRef.current = setInterval(() => {
      //         if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN)
      //           return;

      //         const timeSinceLastMessage =
      //           Date.now() - lastMessageTimeRef.current;
      //         if (timeSinceLastMessage > 60000) {
      //           // 1 минута без сообщений
      //           console.log("Connection seems stalled, reconnecting");

      //           const currentWs = wsRef.current;
      //           wsRef.current = null;
      //           clearAllTimers();

      //           try {
      //             currentWs.close();
      //           } catch (e) {
      //             console.error("Error closing stalled connection:", e);
      //           }

      //           // Небольшая задержка перед повторным подключением
      //           setTimeout(() => {
      //             if (isMounted.current) initializeWebSocket();
      //           }, 500);
      //         }
      //       }, 30000); // Проверка каждые 30 секунд
      //     };

      //     // Обработчик сообщений
      //     ws.onmessage = (event) => {
      //       try {
      //         const data = JSON.parse(event.data) as WebSocketMessage;
      //         processWebSocketMessage(data);
      //       } catch (error) {
      //         console.error("Failed to parse WebSocket message:", error);
      //         // Обновляем время последнего сообщения даже при ошибке парсинга
      //         lastMessageTimeRef.current = Date.now();
      //       }
      //     };

      //     // Обработчик ошибок
      //     ws.onerror = (error) => {
      //       console.error("WebSocket error:", error);
      //       setWsConnected(false);
      //       pendingConnectionRef.current = false;
      //     };

      //     // Обработчик закрытия соединения
      //     ws.onclose = (event) => {
      //       console.log(
      //         "WebSocket connection closed:",
      //         event.code,
      //         event.reason
      //       );
      //       lastCloseCode.current = event.code;
      //       setWsConnected(false);
      //       pendingConnectionRef.current = false;

      //       // Очищаем все таймеры
      //       clearAllTimers();

      //       // Проверяем, не был ли уже очищен wsRef
      //       if (wsRef.current === ws) {
      //         wsRef.current = null;

      //         // Если компонент все еще смонтирован
      //         if (isMounted.current) {
      //           // Специальная обработка для кода 1012 (Service Restart)
      //           if (event.code === 1012) {
      //             console.log(
      //               "Server restart detected, implementing immediate reconnect strategy"
      //             );

      //             // Помечаем переподключение как срочное
      //             const isFirstConnect =
      //               firstConnectionRef.current ||
      //               reconnectAttemptRef.current === 0;

      //             // Немедленная попытка переподключения без проверки доступности сервера
      //             setTimeout(() => {
      //               if (!isMounted.current) return;

      //               // Если это первая попытка после запуска, переподключаемся немедленно
      //               if (isFirstConnect) {
      //                 console.log(
      //                   "First connection attempt - immediate reconnect"
      //                 );
      //                 initializeWebSocket();

      //                 // Резервная быстрая попытка через 1 секунду
      //                 setTimeout(() => {
      //                   if (!wsConnected && isMounted.current) {
      //                     console.log(
      //                       "First connection failed, immediate retry"
      //                     );
      //                     initializeWebSocket();
      //                   }
      //                 }, 1000);

      //                 return;
      //               }

      //               // В других случаях используем агрессивную стратегию с проверками
      //               const attemptAggressiveReconnect = async () => {
      //                 // Очень короткие интервалы для первоначального подключения
      //                 const checkIntervals = [100, 500, 1000, 2000];
      //                 reconnectAttemptRef.current = 0;

      //                 const tryConnect = async () => {
      //                   console.log(
      //                     `Aggressive reconnect attempt ${
      //                       reconnectAttemptRef.current + 1
      //                     }`
      //                   );

      //                   try {
      //                     initializeWebSocket();
      //                   } catch (e) {
      //                     console.error("Error during reconnect:", e);
      //                   }

      //                   // Если соединение все еще не установлено, пробуем еще раз
      //                   setTimeout(() => {
      //                     if (
      //                       !wsConnected &&
      //                       isMounted.current &&
      //                       reconnectAttemptRef.current < checkIntervals.length
      //                     ) {
      //                       reconnectAttemptRef.current++;
      //                       const nextDelay =
      //                         checkIntervals[reconnectAttemptRef.current];
      //                       console.log(
      //                         `Still not connected, retry in ${nextDelay}ms`
      //                       );
      //                       reconnectTimeoutRef.current = setTimeout(
      //                         tryConnect,
      //                         nextDelay
      //                       );
      //                     }
      //                   }, 500); // Проверяем через 500мс после инициализации
      //                 };

      //                 tryConnect();
      //               };

      //               attemptAggressiveReconnect();
      //             }, 50); // Почти мгновенное переподключение

      //             return;
      //           }

      //           // Стандартная логика переподключения для других кодов
      //           if (retryCount < MAX_RETRIES) {
      //             setRetryCount((prev) => prev + 1);
      //             scheduleReconnect();
      //           } else {
      //             console.warn("Max WebSocket reconnection attempts reached");
      //             setShowAlert(
      //               "Потеряно соединение с сервером. Пожалуйста, обновите страницу."
      //             );

      //             // Сбрасываем счетчик попыток через некоторое время
      //             setTimeout(() => {
      //               setRetryCount(0);
      //             }, 30000);
      //           }
      //         }
      //       }
      //     };
      //   } catch (error) {
      //     console.error("Failed to initialize WebSocket:", error);
      //     setWsConnected(false);
      //     pendingConnectionRef.current = false;

      //     // Планируем повторную попытку
      //     if (retryCount < MAX_RETRIES) {
      //       setRetryCount((prev) => prev + 1);
      //       scheduleReconnect();
      //     }
      //   }
      // }, 50); // Минимальная задержка
    } catch (error) {
      console.error("Unexpected error in initializeWebSocket:", error);
      pendingConnectionRef.current = false;

      // Планируем повторную попытку
      if (retryCount < MAX_RETRIES) {
        setRetryCount((prev) => prev + 1);
        scheduleReconnect(300);
      }
    }
  }, [
    processWebSocketMessage,
    isInitialized,
    retryCount,
    scheduleReconnect,
    checkServerAvailable,
    clearAllTimers,
    wsConnected,
    selectedProgram,
    checkSessionStatusOnce,
  ]);

  // Start a session
  const startSession = useCallback(async () => {
    try {
      setIsLoading(true);
      await api.create({ url: "/api/actions/start_session", data: {} });
      setIsLoading(false);
      setRetryCount(0); // Reset retry count on success
    } catch (error) {
      console.error("Failed to start session:", error);
      setShowAlert("Не удалось начать сессию. Пожалуйста, попробуйте позже.");
      setIsLoading(false);

      // Retry logic
      if (retryCount < MAX_RETRIES) {
        setRetryCount((prev) => prev + 1);
        setTimeout(() => startSession(), 1000 * Math.pow(1.5, retryCount)); // Exponential backoff
      }
    }
  }, [api, retryCount]);

  // Select a program - Updated endpoint without localStorage caching
  const selectProgram = useCallback(
    async (program: WashProgram) => {
      try {
        setIsLoading(true);
        await api.create({
          url: "/api/actions/select_program", // Updated endpoint
          data: { program_id: program.id },
        });
        setIsRunning(true);
        sessionStatusCheckedRef.current = true;

        // Update local state immediately for better UX
        setSelectedProgram(program);

        const remaining = calculateTimeRemaining(balance, program);
        setTimeRemaining(remaining);
        setMaxTime(Math.max(maxTime, remaining));

        setIsLoading(false);
        setRetryCount(0); // Reset retry count on success
      } catch (error) {
        console.error("Failed to select program:", error);
        setShowAlert(
          "Не удалось выбрать программу. Пожалуйста, попробуйте позже.",
        );
        setIsLoading(false);

        // Retry logic
        if (retryCount < MAX_RETRIES) {
          setRetryCount((prev) => prev + 1);
          setTimeout(
            () => selectProgram(program),
            1000 * Math.pow(1.5, retryCount),
          ); // Exponential backoff
        }
      }
    },
    [api, balance, calculateTimeRemaining, retryCount, maxTime],
  );

  // Start the selected program - Updated endpoint
  const startProgram = useCallback(async () => {
    if (!selectedProgram) {
      setShowAlert("Пожалуйста, сначала выберите программу.");
      return;
    }

    try {
      setIsLoading(true);
      // The API doesn't have a specific start endpoint, so we'll select the program again
      await api.create({
        url: "/api/actions/select_program", // Updated endpoint
        data: { program_id: selectedProgram.id },
      });

      setIsRunning(true);
      sessionStatusCheckedRef.current = true;

      setIsLoading(false);
      setRetryCount(0); // Reset retry count on success
    } catch (error) {
      console.error("Failed to start program:", error);
      setShowAlert(
        "Не удалось запустить программу. Пожалуйста, попробуйте позже.",
      );
      setIsLoading(false);

      // Retry logic
      if (retryCount < MAX_RETRIES) {
        setRetryCount((prev) => prev + 1);
        setTimeout(() => startProgram(), 1000 * Math.pow(1.5, retryCount)); // Exponential backoff
      }
    }
  }, [api, selectedProgram, retryCount]);

  // Pause the active program - Updated endpoint
  const pauseProgram = useCallback(async () => {
    try {
      setIsLoading(true);
      await api.create({
        url: "/api/actions/pause", // Updated endpoint
        data: {},
      });

      setIsRunning(false);
      sessionStatusCheckedRef.current = true;

      setIsLoading(false);
      setRetryCount(0); // Reset retry count on success
    } catch (error) {
      console.error("Failed to pause program:", error);
      setShowAlert(
        "Не удалось приостановить программу. Пожалуйста, попробуйте позже.",
      );
      setIsLoading(false);

      // Retry logic
      if (retryCount < MAX_RETRIES) {
        setRetryCount((prev) => prev + 1);
        setTimeout(() => pauseProgram(), 1000 * Math.pow(1.5, retryCount)); // Exponential backoff
      }
    }
  }, [api, retryCount]);

  // Finish the current session - Updated endpoint without localStorage
  const finishSession = useCallback(async () => {
    setTimeRemaining(0);
    setBalance(0);
    try {
      setIsLoading(true);
      await api.create({
        url: "/api/actions/finish", // Updated endpoint
        data: {},
      });

      setSelectedProgram(null);
      setIsRunning(false);
      sessionStatusCheckedRef.current = true;
      setBalance(0);
      setTimeRemaining(0);
      setIsLoading(false);
    } catch (error) {
      setBalance(0);
      console.error("Failed to finish session:", error);
      setShowAlert(
        "Не удалось завершить сессию. Пожалуйста, попробуйте позже.",
      );
      setIsLoading(false);

      if (retryCount < MAX_RETRIES) {
        setRetryCount((prev) => prev + 1);
        setBalance(0);
        setTimeout(() => finishSession(), 1000 * Math.pow(1.5, retryCount));
      }
    }
  }, [api, retryCount]);

  const creditToLoyaltyCard = useCallback(
    async (cardId: string) => {
      try {
        setIsLoading(true);
        await api.create({
          url: "/api/actions/credit_loyalty", // Updated endpoint
          data: { card_id: cardId },
        });

        setIsLoading(false);
        setRetryCount(0); // Reset retry count on success
      } catch (error) {
        console.error("Failed to credit to loyalty card:", error);
        setShowAlert(
          "Не удалось зачислить баланс на карту лояльности. Пожалуйста, попробуйте позже.",
        );
        setIsLoading(false);

        // Retry logic
        if (retryCount < MAX_RETRIES) {
          setRetryCount((prev) => prev + 1);
          setTimeout(
            () => creditToLoyaltyCard(cardId),
            1000 * Math.pow(1.5, retryCount),
          ); // Exponential backoff
        }
      }
    },
    [api, retryCount],
  );

  // Decline crediting to loyalty card - Updated endpoint
  const declineCredit = useCallback(async () => {
    try {
      setIsLoading(true);
      await api.create({
        url: "/api/actions/decline_credit", // Updated endpoint
        data: {},
      });

      setIsLoading(false);
      setRetryCount(0); // Reset retry count on success
    } catch (error) {
      console.error("Failed to decline credit:", error);
      setShowAlert(
        "Не удалось отклонить зачисление. Пожалуйста, попробуйте позже.",
      );
      setIsLoading(false);

      // Retry logic
      if (retryCount < MAX_RETRIES) {
        setRetryCount((prev) => prev + 1);
        setTimeout(() => declineCredit(), 1000 * Math.pow(1.5, retryCount)); // Exponential backoff
      }
    }
  }, [api, retryCount]);

  // Initialize data on component mount - without localStorage restoration
  useEffect(() => {
    isMounted.current = true;
    firstConnectionRef.current = true;
    programRestoredFromWsRef.current = false;
    sessionStatusCheckedRef.current = false;
    statusCheckInProgressRef.current = false;

    // fetchStatus();

    // Clean up WebSocket connection on unmount
    return () => {
      isMounted.current = false;

      // Закрываем WebSocket
      if (wsRef.current) {
        try {
          const ws = wsRef.current;
          wsRef.current = null;

          // Отключаем обработчики перед закрытием
          ws.onclose = null;
          ws.onerror = null;
          ws.onmessage = null;
          ws.onopen = null;

          ws.close();
        } catch (err) {
          console.error("Error closing WebSocket on unmount:", err);
        }
      }

      // Очищаем все таймеры и интервалы
      clearAllTimers();

      // Отменяем активные запросы
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, []); // Empty dependency array ensures this runs only once on mount

  // Manual refresh - forces an HTTP request
  const refreshStatus = useCallback(() => {
    fetchStatus();
  }, [fetchStatus]);

  // Принудительное переподключение WebSocket
  const forceReconnect = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
    } else {
      initializeWebSocket();
    }
  }, [initializeWebSocket]);

  return {
    balance,
    status,
    timeRemaining,
    selectedProgram,
    selectProgram,
    startProgram,
    pauseProgram,
    formatTime,
    showAlert,
    setShowAlert,
    initialBalance,
    maxTime,
    isLoading,
    programs,
    currencySymbol,
    finishSession,
    creditToLoyaltyCard,
    declineCredit,
    sessionId,
    refreshStatus,
    wsConnected,
    setBalance,
    connectionStatus,
    forceReconnect,
    idleTimerData,
  };
}
