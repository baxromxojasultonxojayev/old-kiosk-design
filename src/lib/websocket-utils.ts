import { WebSocketMessage } from "@/types/types";

// Добавляем новые параметры для более надежной обработки
export const initializeWebSocket = (
  url: string,
  messageHandler: (message: WebSocketMessage) => void,
  onStatusChange: (connected: boolean) => void,
  onClose?: (event: CloseEvent) => void,
  retryStrategy?: {
    maxRetries: number;
    retryDelay: (attempt: number) => number;
  }
): { 
  websocket: WebSocket; 
  disconnect: () => void;
  reconnect: () => WebSocket;
} => {
  let ws = new WebSocket(url);
  let retryCount = 0;
  let reconnectTimeout: NodeJS.Timeout | null = null;

  // Функция для создания нового подключения
  const createConnection = () => {
    if (reconnectTimeout) {
      clearTimeout(reconnectTimeout);
      reconnectTimeout = null;
    }
    
    try {
      ws = new WebSocket(url);
      setupEventHandlers(ws);
      return ws;
    } catch (error) {
      console.error("Failed to create WebSocket connection:", error);
      handleReconnect();
      return ws;
    }
  };

  const setupEventHandlers = (socket: WebSocket) => {
    socket.onopen = () => {
      console.log("WebSocket connection established");
      retryCount = 0;
      onStatusChange(true);
    };

    socket.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as WebSocketMessage;
        messageHandler(data);
      } catch (error) {
        console.error("Failed to parse WebSocket message:", error);
      }
    };

    socket.onerror = (error) => {
      console.error("WebSocket error:", error);
      onStatusChange(false);
    };

    socket.onclose = (event) => {
      console.log(`WebSocket connection closed: ${event.code} ${event.reason}`);
      onStatusChange(false);
      
      if (onClose) {
        onClose(event);
      }
      
      // Специальная обработка для кода 1012
      if (event.code === 1012) {
        console.log("Server restarting, waiting longer before reconnect...");
        handleReconnect(5000);
        return;
      }
      
      handleReconnect();
    };
  };

  const handleReconnect = (overrideDelay?: number) => {
    if (!retryStrategy || retryCount >= retryStrategy.maxRetries) {
      console.warn("Max WebSocket reconnection attempts reached or no retry strategy.");
      return;
    }
    
    const delay = overrideDelay || retryStrategy.retryDelay(retryCount);
    console.log(`Scheduling reconnect attempt ${retryCount + 1} in ${delay}ms`);
    
    reconnectTimeout = setTimeout(() => {
      retryCount++;
      createConnection();
    }, delay);
  };

  // Настройка начальных обработчиков
  setupEventHandlers(ws);

  return {
    websocket: ws,
    disconnect: () => {
      if (reconnectTimeout) {
        clearTimeout(reconnectTimeout);
        reconnectTimeout = null;
      }
      
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close();
        } catch (err) {
          console.error("Error closing WebSocket:", err);
        }
      }
    },
    reconnect: () => {
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close();
        } catch (err) {
          console.error("Error closing WebSocket before reconnect:", err);
        }
      }
      
      return createConnection();
    }
  };
};

export const handleWebSocketMessage = (
  message: WebSocketMessage,
  handlers: {
    onBalanceUpdate: (balance: number) => void;
    onProgramUpdate: () => void;
    onSessionEnd: () => void;
    onBalanceAdded?: (amount: number) => void;
  }
) => {
  try {
    console.log("Processing WebSocket message:", message);
    
    switch (message.t) {
      case "balance_added": {
        const amount = parseFloat(message.p.amount);
        if (!isNaN(amount) && handlers.onBalanceAdded) {
          handlers.onBalanceAdded(amount);
        }
        break;
      }
      case "balance_update": {
        const balance = parseFloat(message.p.balance);
        if (!isNaN(balance)) handlers.onBalanceUpdate(balance);
        break;
      }
      case "program_selected":
      case "program_started":
      case "program_paused":
        handlers.onProgramUpdate();
        break;
      case "session_finished":
        handlers.onSessionEnd();
        break;
      default:
        console.log("Unknown message type:", message.t);
        handlers.onProgramUpdate();
    }
  } catch (error) {
    console.error("Error processing WebSocket message:", error);
  }
};