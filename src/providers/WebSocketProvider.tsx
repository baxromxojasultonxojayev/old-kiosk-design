"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

interface WebSocketContextType {
  pulseCount: number;
  cashCount: number;
  rfidUid: string;
  showTimer: boolean;
  paymentCash: any;
  setShowTimer: (val: boolean) => void;
  setCashCount: (val: any) => any;

  // socket helpers
  send: (msg: any) => void;
  emitCashReceived: (amount: number, bill?: number) => void;

  // HTTPS helpers
  fetchServices: () => Promise<any[]>; // <-- YANGI
}

const WebSocketContext = createContext<WebSocketContextType>({
  pulseCount: 0,
  cashCount: 0,
  rfidUid: "",
  paymentCash: {},
  showTimer: false,
  setShowTimer: () => { },
  setCashCount: () => { },

  send: () => { },
  emitCashReceived: () => { },

  fetchServices: async () => [], // default stub
});

export const useWebSocket = () => useContext(WebSocketContext);

/** brauzer/Node uchun xavfsiz btoa */
function safeBtoa(input: string): string {
  try {
    if (typeof window !== "undefined" && typeof window.btoa === "function") {
      return window.btoa(input);
    }
  } catch {
    console.error("❌ Pause frame yuborishda xatolik:");
  }
  try {
    // @ts-ignore
    if (typeof Buffer !== "undefined") {
      // @ts-ignore
      return Buffer.from(input, "binary").toString("base64");
    }
  } catch {
    console.error("❌ Pause frame yuborishda xatolik:");
  }
  return input;
}

function resolveSocketUrl(): string {
  try {
    // @ts-ignore
    const viteUrl = (import.meta as any)?.env?.VITE_SOCKET_URL as
      | string
      | undefined;
    if (viteUrl) return viteUrl;
  } catch {
    console.error("❌ Pause frame yuborishda xatolik:");
  }
  try {
    const p =
      typeof globalThis !== "undefined"
        ? (globalThis as any).process
        : undefined;
    const nextUrl = p?.env?.NEXT_PUBLIC_SOCKET_URL as string | undefined;
    if (nextUrl) return nextUrl;
  } catch {
    console.error("❌ Pause frame yuborishda xatolik:");
  }
  return "ws://127.0.0.1:9001";
}

export const WebSocketProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [pulseCount, setPulseCount] = useState(0);
  const [cashCount, setCashCount] = useState(0);
  const [paymentCash, setPaymentCash] = useState<any>();
  const [rfidUid, setRfidUid] = useState("");
  const [showTimer, setShowTimer] = useState(true);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isManuallyClosedRef = useRef(false);

  const WS_URL = resolveSocketUrl();
  const apiKey = "super_secret_controller_key";
  const basicAuth = "Basic " + safeBtoa("desktop_client:carwash_desktop_2024!");

  const pendingQueue = useRef<string[]>([]);

  // ---- SOCKET HELPERS ----
  const send = (message: any) => {
    const json =
      typeof message === "string" ? message : JSON.stringify(message);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(json);
    } else {
      pendingQueue.current.push(json);
    }
  };

  const emitCashReceived = (amount: number, bill?: number) => {
    send({ type: "cash_received", amount, bill });
  };

  // ---- HTTPS HELPERS (services) ----
  const fetchServices = async (): Promise<any[]> => {
    // Backenddagi real endpointni shu yerga qo‘ying:
    const url = "https://qarshi-carwash.uz/api/v1/desktop/services/";
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: basicAuth,
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
      },
    });
    if (!res.ok) {
      const t = await res.text();
      console.error("services fetch error:", res.status, t);
      throw new Error("services fetch error");
    }
    const list = await res.json();
    return Array.isArray(list) ? list : [];
  };

  // ---- WEBSOCKET LIFECYCLE ----
  const connectWebSocket = () => {
    if (typeof WebSocket === "undefined") {
      console.error("WebSocket mavjud emas (rendererda ishlatish kerak).");
      return;
    }
    if (wsRef.current) {
      if (
        wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING
      ) {
        return;
      }
    }

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log("✅ WebSocket ulandi:", WS_URL);
      while (pendingQueue.current.length) {
        const msg = pendingQueue.current.shift()!;
        try {
          ws.send(msg);
        } catch (e) {
          console.error("WS send failed from queue", e);
          break;
        }
      }
    };

    ws.onmessage = async (event) => {
      try {
        const raw =
          typeof event.data === "string"
            ? event.data
            : // @ts-ignore
            await (event.data?.text?.() ?? Promise.resolve(""));
        if (!raw) return;

        const data = JSON.parse(raw);
        const { total, uid, type, payment_type } = data;

        setPaymentCash(type);
        setCashCount(0);

        if (total) {
          setRfidUid("");
          setPulseCount((prev) => prev + total);
          setCashCount((prev) => prev + total);

          // RFID balans (HTTPS-da qoladi)
          if (total && uid) {
            setRfidUid(uid);
            try {
              const response = await fetch(
                "https://qarshi-carwash.uz/api/v1/controller/rfid/update-balance",
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    "X-Api-Key": apiKey,
                  },
                  body: JSON.stringify({ uid, balance: 0 }),
                }
              );
              if (!response.ok) {
                const err = await response.text();
                console.error("❌ RFID API xatolik:", err);
              }
            } catch (err) {
              console.error("❌ RFID API yuborishda xatolik:", err);
            }
          } else if (type === "online_payment") {
            try {
              const response = await fetch(
                "https://qarshi-carwash.uz/api/v1/desktop/online-payment-received",
                {
                  method: "POST",
                  headers: {
                    Authorization: basicAuth,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify({
                    post_id: 6,
                    amount: total,
                    type,
                    bill_denomination: total,
                    payment_type,
                  }),
                }
              );
              setCashCount(0);
              if (!response.ok) {
                throw new Error("Server error: " + response.statusText);
              }
              await response.json();
            } catch (e) {
              console.error("❌ Online-payment API xatolik:", e);
            }
          }
        }
      } catch (error) {
        console.error("❌ WebSocket JSON xatolik:", error);
      }
    };

    ws.onerror = (error) => {
      console.error("⚠️ WebSocket xatolik:", error);
    };

    ws.onclose = () => {
      if (!isManuallyClosedRef.current) {
        console.warn("🔌 WebSocket uzildi. Qayta ulaniladi 3s ichida...");
        reconnectTimeoutRef.current = setTimeout(connectWebSocket, 3000);
      } else {
        console.log("🔕 WebSocket qo‘l bilan yopildi.");
      }
    };
  };

  useEffect(() => {
    isManuallyClosedRef.current = false;
    connectWebSocket();

    return () => {
      isManuallyClosedRef.current = true;
      if (reconnectTimeoutRef.current)
        clearTimeout(reconnectTimeoutRef.current);
      if (wsRef.current) wsRef.current.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <WebSocketContext.Provider
      value={{
        pulseCount,
        showTimer,
        setShowTimer,
        rfidUid,
        cashCount,
        setCashCount,
        paymentCash,

        send,
        emitCashReceived,

        fetchServices, // <-- YANGI
      }}
    >
      {children}
    </WebSocketContext.Provider>
  );
};

// "use client";

// import React, {
//   createContext,
//   useContext,
//   useEffect,
//   useRef,
//   useState,
// } from "react";

// interface WebSocketContextType {
//   pulseCount: number;
//   cashCount: number;
//   rfidUid: string;
//   showTimer: boolean;
//   paymentCash: any;
//   setShowTimer: (val: boolean) => void;
//   setCashCount: (val: any) => any;
//   send: (msg: any) => void;
//   emitCashReceived: (message: string) => void;
//   setRfidUid: (val: any) => void;
//   fetchServices: () => Promise<any[]>; // <-- YANGI
// }

// const WebSocketContext = createContext<WebSocketContextType>({
//   pulseCount: 0,
//   cashCount: 0,
//   rfidUid: "",
//   paymentCash: {},
//   showTimer: false,
//   setShowTimer: () => {},
//   setCashCount: () => {},
//   setRfidUid: () => {},
//   send: () => {},
//   emitCashReceived: () => {},

//   fetchServices: async () => [], // default stub
// });

// export const useWebSocket = () => useContext(WebSocketContext);

// /** brauzer/Node uchun xavfsiz btoa */
// function safeBtoa(input: string): string {
//   try {
//     if (typeof window !== "undefined" && typeof window.btoa === "function") {
//       return window.btoa(input);
//     }
//   } catch {
//     console.error("❌ Pause frame yuborishda xatolik:");
//   }
//   try {
//     // @ts-ignore
//     if (typeof Buffer !== "undefined") {
//       // @ts-ignore
//       return Buffer.from(input, "binary").toString("base64");
//     }
//   } catch {
//     console.error("❌ Pause frame yuborishda xatolik:");
//   }
//   return input;
// }

// function resolveSocketUrl(): string {
//   try {
//     // @ts-ignore
//     const viteUrl = (import.meta as any)?.env?.VITE_SOCKET_URL as
//       | string
//       | undefined;
//     if (viteUrl) return viteUrl;
//   } catch {
//     console.error("❌ Pause frame yuborishda xatolik:");
//   }
//   try {
//     const p =
//       typeof globalThis !== "undefined"
//         ? (globalThis as any).process
//         : undefined;
//     const nextUrl = p?.env?.NEXT_PUBLIC_SOCKET_URL as string | undefined;
//     if (nextUrl) return nextUrl;
//   } catch {
//     console.error("❌ Pause frame yuborishda xatolik:");
//   }
//   return "ws://localhost:9001";
// }

// export const WebSocketProvider: React.FC<{ children: React.ReactNode }> = ({
//   children,
// }) => {
//   const [pulseCount, setPulseCount] = useState(0);
//   const [cashCount, setCashCount] = useState(0);
//   const [paymentCash, setPaymentCash] = useState<any>();
//   const [rfidUid, setRfidUid] = useState("");
//   const [showTimer, setShowTimer] = useState(true);

//   const wsRef = useRef<WebSocket | null>(null);
//   const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
//   const isManuallyClosedRef = useRef(false);

//   const WS_URL = resolveSocketUrl();
//   const apiKey = "super_secret_controller_key";
//   const basicAuth = "Basic " + safeBtoa("desktop_client:carwash_desktop_2024!");

//   const pendingQueue = useRef<string[]>([]);

//   // ---- SOCKET HELPERS ----
//   const send = (message: any) => {
//     const json =
//       typeof message === "string" ? message : JSON.stringify(message);
//     const ws = wsRef.current;
//     if (ws && ws.readyState === WebSocket.OPEN) {
//       ws.send(json);
//     } else {
//       pendingQueue.current.push(json);
//     }
//   };

//   const emitCashReceived = (message: string) => {
//     send(message);
//   };

//   // ---- HTTPS HELPERS (services) ----
//   const fetchServices = async (): Promise<any[]> => {
//     // Backenddagi real endpointni shu yerga qo‘ying:
//     const url = "https://qarshi-carwash.uz/api/v1/desktop/services/";
//     const res = await fetch(url, {
//       method: "GET",
//       headers: {
//         Authorization: basicAuth,
//         "Content-Type": "application/json",
//         "Cache-Control": "no-cache",
//       },
//     });
//     if (!res.ok) {
//       throw new Error("services fetch error");
//     }
//     const list = await res.json();
//     return Array.isArray(list) ? list : [];
//   };

//   // ---- WEBSOCKET LIFECYCLE ----
//   const connectWebSocket = () => {
//     if (typeof WebSocket === "undefined") {
//       console.error("WebSocket mavjud emas (rendererda ishlatish kerak).");
//       return;
//     }
//     if (wsRef.current) {
//       if (
//         wsRef.current.readyState === WebSocket.OPEN ||
//         wsRef.current.readyState === WebSocket.CONNECTING
//       ) {
//         return;
//       }
//     }

//     const ws = new WebSocket(WS_URL);
//     wsRef.current = ws;

//     ws.onopen = () => {
//       console.log("✅ WebSocket ulandi:", WS_URL);
//       while (pendingQueue.current.length) {
//         const msg = pendingQueue.current.shift()!;
//         try {
//           ws.send(msg);
//         } catch (e) {
//           console.error("WS send failed from queue", e);
//           break;
//         }
//       }
//     };

//     ws.onmessage = async (event) => {
//       try {
//         const raw =
//           typeof event.data === "string"
//             ? event.data
//             : // @ts-ignore
//               await (event.data?.text?.() ?? Promise.resolve(""));
//         if (!raw) return;
//         console.log("event", event);

//         const data = JSON.parse(raw);
//         const { total, uid, type, payment_type } = data;

//         setPaymentCash(type);
//         // setRfidUid("");
//         setCashCount(0);

//         if (total) {
//           setPulseCount((prev) => prev + total);
//           setCashCount((prev) => prev + total);
//           emitCashReceived("received");

//           // RFID balans (HTTPS-da qoladi)
//           if (total && uid) {
//             setRfidUid(uid);
//             console.log("outer");

//             try {
//               console.log("inner");

//               emitCashReceived("received");

//               const response = await fetch(
//                 "https://qarshi-carwash.uz/api/v1/controller/rfid/update-balance",
//                 {
//                   method: "POST",
//                   headers: {
//                     "Content-Type": "application/json",
//                     "X-Api-Key": apiKey,
//                   },
//                   body: JSON.stringify({ uid, balance: 0 }),
//                 }
//               );
//               if (!response.ok) {
//                 const err = await response.text();
//                 console.error("❌ RFID API xatolik:", err);
//               }
//             } catch (err) {
//               console.error("❌ RFID API yuborishda xatolik:", err);
//             }
//           } else if (type === "online_payment") {
//             try {
//               emitCashReceived("received");

//               const response = await fetch(
//                 "https://qarshi-carwash.uz/api/v1/desktop/online-payment-received",
//                 {
//                   method: "POST",
//                   headers: {
//                     Authorization: basicAuth,
//                     "Content-Type": "application/json",
//                   },
//                   body: JSON.stringify({
//                     post_id: 6,
//                     amount: total,
//                     type,
//                     bill_denomination: total,
//                     payment_type,
//                   }),
//                 }
//               );
//               setCashCount(0);
//               if (!response.ok) {
//                 throw new Error("Server error: " + response.statusText);
//               }
//               await response.json();
//             } catch (e) {
//               console.error("❌ Online-payment API xatolik:", e);
//             }
//           } else if (type === "admin_money") {
//             emitCashReceived("received");
//           }
//         }
//       } catch (error) {
//         console.error("❌ WebSocket JSON xatolik:", error);
//       }
//     };

//     ws.onerror = (error) => {
//       console.error("⚠️ WebSocket xatolik:", error);
//     };

//     ws.onclose = () => {
//       if (!isManuallyClosedRef.current) {
//         console.warn("🔌 WebSocket uzildi. Qayta ulaniladi 3s ichida...");
//         reconnectTimeoutRef.current = setTimeout(connectWebSocket, 3000);
//       } else {
//         console.log("🔕 WebSocket qo‘l bilan yopildi.");
//       }
//     };
//   };

//   useEffect(() => {
//     isManuallyClosedRef.current = false;
//     connectWebSocket();

//     return () => {
//       isManuallyClosedRef.current = true;
//       if (reconnectTimeoutRef.current)
//         clearTimeout(reconnectTimeoutRef.current);
//       if (wsRef.current) wsRef.current.close();
//     };
//     // eslint-disable-next-line react-hooks/exhaustive-deps
//   }, []);

//   return (
//     <WebSocketContext.Provider
//       value={{
//         pulseCount,
//         showTimer,
//         setShowTimer,
//         rfidUid,
//         cashCount,
//         setCashCount,
//         paymentCash,
//         setRfidUid,
//         send,
//         emitCashReceived,

//         fetchServices, // <-- YANGI
//       }}
//     >
//       {children}
//     </WebSocketContext.Provider>
//   );
// };

// "use client";

// import React, {
//   createContext,
//   useContext,
//   useEffect,
//   useRef,
//   useState,
// } from "react";

// interface WebSocketContextType {
//   pulseCount: number;
//   cashCount: number;
//   rfidUid: string;
//   showTimer: boolean;
//   paymentCash: any;
//   setShowTimer: (val: boolean) => void;
//   setCashCount: (val: any) => any;

//   // socket helpers
//   send: (msg: any) => void;
//   emitCashReceived: (amount: number, bill?: number) => void;

//   // HTTPS helpers
//   fetchServices: () => Promise<any[]>; // <-- YANGI
// }

// const WebSocketContext = createContext<WebSocketContextType>({
//   pulseCount: 0,
//   cashCount: 0,
//   rfidUid: "",
//   paymentCash: {},
//   showTimer: false,
//   setShowTimer: () => {},
//   setCashCount: () => {},

//   send: () => {},
//   emitCashReceived: () => {},

//   fetchServices: async () => [], // default stub
// });

// export const useWebSocket = () => useContext(WebSocketContext);

// /** brauzer/Node uchun xavfsiz btoa */
// function safeBtoa(input: string): string {
//   try {
//     if (typeof window !== "undefined" && typeof window.btoa === "function") {
//       return window.btoa(input);
//     }
//   } catch {
//     console.error("❌ Pause frame yuborishda xatolik:");
//   }
//   try {
//     // @ts-ignore
//     if (typeof Buffer !== "undefined") {
//       // @ts-ignore
//       return Buffer.from(input, "binary").toString("base64");
//     }
//   } catch {
//     console.error("❌ Pause frame yuborishda xatolik:");
//   }
//   return input;
// }

// function resolveSocketUrl(): string {
//   try {
//     // @ts-ignore
//     const viteUrl = (import.meta as any)?.env?.VITE_SOCKET_URL as
//       | string
//       | undefined;
//     if (viteUrl) return viteUrl;
//   } catch {
//     console.error("❌ Pause frame yuborishda xatolik:");
//   }
//   try {
//     const p =
//       typeof globalThis !== "undefined"
//         ? (globalThis as any).process
//         : undefined;
//     const nextUrl = p?.env?.NEXT_PUBLIC_SOCKET_URL as string | undefined;
//     if (nextUrl) return nextUrl;
//   } catch {
//     console.error("❌ Pause frame yuborishda xatolik:");
//   }
//   return "ws://127.0.0.1:9001";
// }

// export const WebSocketProvider: React.FC<{ children: React.ReactNode }> = ({
//   children,
// }) => {
//   const [pulseCount, setPulseCount] = useState(0);
//   const [cashCount, setCashCount] = useState(0);
//   const [paymentCash, setPaymentCash] = useState<any>();
//   const [rfidUid, setRfidUid] = useState("");
//   const [showTimer, setShowTimer] = useState(true);

//   const wsRef = useRef<WebSocket | null>(null);
//   const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
//   const isManuallyClosedRef = useRef(false);

//   const WS_URL = resolveSocketUrl();
//   const apiKey = "super_secret_controller_key";
//   const basicAuth = "Basic " + safeBtoa("desktop_client:carwash_desktop_2024!");

//   const pendingQueue = useRef<string[]>([]);

//   // ---- SOCKET HELPERS ----
//   const send = (message: any) => {
//     const json =
//       typeof message === "string" ? message : JSON.stringify(message);
//     const ws = wsRef.current;
//     if (ws && ws.readyState === WebSocket.OPEN) {
//       ws.send(json);
//     } else {
//       pendingQueue.current.push(json);
//     }
//   };

//   const emitCashReceived = (amount: number, bill?: number) => {
//     send({ type: "cash_received", amount, bill });
//   };

//   // ---- HTTPS HELPERS (services) ----
//   const fetchServices = async (): Promise<any[]> => {
//     // Backenddagi real endpointni shu yerga qo‘ying:
//     const url = "https://qarshi-carwash.uz/api/v1/desktop/services/";
//     const res = await fetch(url, {
//       method: "GET",
//       headers: {
//         Authorization: basicAuth,
//         "Content-Type": "application/json",
//         "Cache-Control": "no-cache",
//       },
//     });
//     if (!res.ok) {
//       const t = await res.text();
//       console.error("services fetch error:", res.status, t);
//       throw new Error("services fetch error");
//     }
//     const list = await res.json();
//     return Array.isArray(list) ? list : [];
//   };

//   // ---- WEBSOCKET LIFECYCLE ----
//   const connectWebSocket = () => {
//     if (typeof WebSocket === "undefined") {
//       console.error("WebSocket mavjud emas (rendererda ishlatish kerak).");
//       return;
//     }
//     if (wsRef.current) {
//       if (
//         wsRef.current.readyState === WebSocket.OPEN ||
//         wsRef.current.readyState === WebSocket.CONNECTING
//       ) {
//         return;
//       }
//     }

//     const ws = new WebSocket(WS_URL);
//     wsRef.current = ws;

//     ws.onopen = () => {
//       console.log("✅ WebSocket ulandi:", WS_URL);
//       while (pendingQueue.current.length) {
//         const msg = pendingQueue.current.shift()!;
//         try {
//           ws.send(msg);
//         } catch (e) {
//           console.error("WS send failed from queue", e);
//           break;
//         }
//       }
//     };

//     ws.onmessage = async (event) => {
//       try {
//         const raw =
//           typeof event.data === "string"
//             ? event.data
//             : // @ts-ignore
//               await (event.data?.text?.() ?? Promise.resolve(""));
//         if (!raw) return;

//         const data = JSON.parse(raw);
//         const { total, uid, type, payment_type } = data;

//         setPaymentCash(type);
//         setRfidUid("");
//         setCashCount(0);

//         if (total) {
//           setPulseCount((prev) => prev + total);
//           setCashCount((prev) => prev + total);

//           // RFID balans (HTTPS-da qoladi)
//           if (total && uid) {
//             setRfidUid(uid);
//             try {
//               const response = await fetch(
//                 "https://qarshi-carwash.uz/api/v1/controller/rfid/update-balance",
//                 {
//                   method: "POST",
//                   headers: {
//                     "Content-Type": "application/json",
//                     "X-Api-Key": apiKey,
//                   },
//                   body: JSON.stringify({ uid, balance: 0 }),
//                 }
//               );
//               if (!response.ok) {
//                 const err = await response.text();
//                 console.error("❌ RFID API xatolik:", err);
//               }
//             } catch (err) {
//               console.error("❌ RFID API yuborishda xatolik:", err);
//             }
//           } else if (type === "online_payment") {
//             try {
//               const response = await fetch(
//                 "https://qarshi-carwash.uz/api/v1/desktop/online-payment-received/",
//                 {
//                   method: "POST",
//                   headers: {
//                     Authorization: basicAuth,
//                     "Content-Type": "application/json",
//                   },
//                   body: JSON.stringify({
//                     post_id: 6,
//                     amount: total,
//                     type,
//                     bill_denomination: total,
//                     payment_type,
//                   }),
//                 }
//               );
//               setCashCount(0);
//               if (!response.ok) {
//                 throw new Error("Server error: " + response.statusText);
//               }
//               await response.json();
//             } catch (e) {
//               console.error("❌ Online-payment API xatolik:", e);
//             }
//           }
//         }
//       } catch (error) {
//         console.error("❌ WebSocket JSON xatolik:", error);
//       }
//     };

//     ws.onerror = (error) => {
//       console.error("⚠️ WebSocket xatolik:", error);
//     };

//     ws.onclose = () => {
//       if (!isManuallyClosedRef.current) {
//         console.warn("🔌 WebSocket uzildi. Qayta ulaniladi 3s ichida...");
//         reconnectTimeoutRef.current = setTimeout(connectWebSocket, 3000);
//       } else {
//         console.log("🔕 WebSocket qo‘l bilan yopildi.");
//       }
//     };
//   };

//   useEffect(() => {
//     isManuallyClosedRef.current = false;
//     connectWebSocket();

//     return () => {
//       isManuallyClosedRef.current = true;
//       if (reconnectTimeoutRef.current)
//         clearTimeout(reconnectTimeoutRef.current);
//       if (wsRef.current) wsRef.current.close();
//     };
//     // eslint-disable-next-line react-hooks/exhaustive-deps
//   }, []);

//   return (
//     <WebSocketContext.Provider
//       value={{
//         pulseCount,
//         showTimer,
//         setShowTimer,
//         rfidUid,
//         cashCount,
//         setCashCount,
//         paymentCash,

//         send,
//         emitCashReceived,

//         fetchServices, // <-- YANGI
//       }}
//     >
//       {children}
//     </WebSocketContext.Provider>
//   );
// };

// // "use client";

// // import React, {
// //   createContext,
// //   useContext,
// //   useEffect,
// //   useRef,
// //   useState,
// // } from "react";

// // interface WebSocketContextType {
// //   pulseCount: number;
// //   cashCount: number;
// //   rfidUid: string;
// //   showTimer: boolean;
// //   paymentCash: any;
// //   setShowTimer: (val: boolean) => void;
// //   setCashCount: (val: any) => any;
// // }

// // const WebSocketContext = createContext<WebSocketContextType>({
// //   pulseCount: 0,
// //   cashCount: 0,
// //   rfidUid: "",
// //   paymentCash: {},
// //   showTimer: false,
// //   setShowTimer: () => {},
// //   setCashCount: () => {},
// // });

// // export const useWebSocket = () => useContext(WebSocketContext);

// // export const WebSocketProvider: React.FC<{ children: React.ReactNode }> = ({
// //   children,
// // }) => {
// //   const [pulseCount, setPulseCount] = useState(0);
// //   const [cashCount, setCashCount] = useState(0);
// //   const [paymentCash, setPaymentCash] = useState();
// //   const [rfidUid, setRfidUid] = useState("");
// //   const [showTimer, setShowTimer] = useState(true);

// //   const wsRef = useRef<WebSocket | null>(null);
// //   const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
// //   const isManuallyClosedRef = useRef(false);

// //   // const WS_URL = "ws://localhost:9001";
// //   const WS_URL = "ws://127.0.0.1:9001";
// //   const apiKey = "super_secret_controller_key";

// //   const connectWebSocket = () => {
// //     if (wsRef.current) {
// //       if (
// //         wsRef.current.readyState === WebSocket.OPEN ||
// //         wsRef.current.readyState === WebSocket.CONNECTING
// //       ) {
// //         return;
// //       }
// //     }

// //     const ws = new WebSocket(WS_URL);
// //     wsRef.current = ws;

// //     ws.onopen = () => {
// //       console.log("✅ WebSocket ulandi:", WS_URL);
// //     };

// //     ws.onmessage = async (event) => {
// //       try {
// //         const data = JSON.parse(event.data);
// //         const { total, uid, type, payment_type } = data;
// //         setPaymentCash(type);
// //         setRfidUid("");
// //         setCashCount(0);
// //         if (total) {
// //           setPulseCount((prev) => prev + total);
// //           setCashCount((prev) => prev + total);
// //           if (total && uid) {
// //             setRfidUid(uid);
// //             try {
// //               const response = await fetch(
// //                 "https://qarshi-carwash.uz/api/v1/controller/rfid/update-balance",
// //                 {
// //                   method: "POST",
// //                   headers: {
// //                     "Content-Type": "application/json",
// //                     "X-Api-Key": apiKey,
// //                   },
// //                   body: JSON.stringify({
// //                     uid: uid,
// //                     balance: 0,
// //                   }),
// //                 }
// //               );

// //               const result = await response.json();

// //               if (response.ok) {
// //                 console.log("✅ Balans muvaffaqiyatli yangilandi:", result);
// //               } else {
// //                 console.error("❌ API xatolik:", result);
// //               }
// //             } catch (err) {
// //               console.error("❌ API yuborishda xatolik:", err);
// //             }
// //           } else if (type === "online_payment") {
// //             const url =
// //               "https://qarshi-carwash.uz/api/v1/desktop/online-payment-received/"; // to'liq URL yozing

// //             const authHeader =
// //               "Basic " + btoa("desktop_client:carwash_desktop_2024!"); // login:parol

// //             const response = await fetch(url, {
// //               method: "POST",
// //               headers: {
// //                 Authorization: authHeader,
// //                 "Content-Type": "application/json",
// //               },
// //               body: JSON.stringify({
// //                 post_id: 6,
// //                 amount: total,
// //                 type: type,
// //                 bill_denomination: total,
// //                 payment_type: payment_type,
// //               }),
// //             });

// //             setCashCount(0);
// //             if (!response.ok) {
// //               throw new Error("Server error: " + response.statusText);
// //             }

// //             return await response.json();
// //           }
// //         }
// //       } catch (error) {
// //         console.error("❌ WebSocket JSON xatolik:", error);
// //       }
// //     };

// //     ws.onerror = (error) => {
// //       console.error("⚠️ WebSocket xatolik:", error);
// //     };

// //     ws.onclose = () => {
// //       if (!isManuallyClosedRef.current) {
// //         console.warn("🔌 WebSocket uzildi. Qayta ulaniladi 3s ichida...");
// //         reconnectTimeoutRef.current = setTimeout(connectWebSocket, 3000);
// //       } else {
// //         console.log("🔕 WebSocket qo‘l bilan yopildi.");
// //       }
// //     };
// //   };

// //   useEffect(() => {
// //     isManuallyClosedRef.current = false;
// //     connectWebSocket();

// //     return () => {
// //       isManuallyClosedRef.current = true;

// //       if (reconnectTimeoutRef.current)
// //         clearTimeout(reconnectTimeoutRef.current);

// //       if (wsRef.current) {
// //         wsRef.current.close();
// //       }
// //     };
// //   }, []);

// //   return (
// //     <WebSocketContext.Provider
// //       value={{
// //         pulseCount,
// //         showTimer,
// //         setShowTimer,
// //         rfidUid,
// //         cashCount,
// //         setCashCount,
// //         paymentCash,
// //       }}
// //     >
// //       {children}
// //     </WebSocketContext.Provider>
// //   );
// // };
