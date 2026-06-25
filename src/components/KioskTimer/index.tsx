"use client";

import React, { useEffect, useRef, useState } from "react";
import { useWebSocket } from "@/providers/WebSocketProvider";
import { useWashingService } from "@/hooks/use-washing-service";
import { Pause } from "lucide-react";
import loginKioskUser from "../Auth/Login/idnex";
import { getProgramIconLocal, resolveProgramKey, COLORS } from "./icons";

type Service = {
  id: string | number;
  name: string;
  is_active: boolean;
  price_per_minute: number;

  relay_bits?: string;
  pump1_power?: number;
  pump2_power?: number;
  pump3_power?: number;
  pump4_power?: number;
  motor_flag?: string;
  motor_frequency?: number;
};

interface KioskTimerProps {
  services: Service[];
}

const BASE_RATE_PER_MINUTE = 12000;
const PAUSE_FRAME = "<00000001,00,00,00,00,00.0,S>";
const SERVICES_LS_KEY = "gw_services_cache_v1";

const KioskTimer: React.FC<KioskTimerProps> = ({ services }) => {
  const {
    pulseCount,
    cashCount,
    setCashCount,
    rfidUid,
    paymentCash,
    // helpers
    send,
    fetchServices, // HTTPS refetch
  } = useWebSocket();

  const { formatTime } = useWashingService();

  // Local state of services (drawn on the screen)
  const [serviceList, setServiceList] = useState<Service[]>(services || []);

  const [selectProgram, setSelectProgram] = useState<Service | null>(null);
  const [isServiceRunning, setIsServiceRunning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [balance, setBalance] = useState(0);
  const [isFinishing, setIsFinishing] = useState(false);

  const lastPulseRef = useRef(0);
  const initialBalanceRef = useRef<number | null>(null);

  // sync from parent + cache to localStorage
  useEffect(() => {
    setServiceList(services || []);
    if (Array.isArray(services) && services.length) {
      try {
        localStorage.setItem(SERVICES_LS_KEY, JSON.stringify(services));
      } catch {
        // ignore
      }
    }
  }, [services]);

  const activeServices = (serviceList || []).filter(
    (s) => s.is_active && (s.price_per_minute || 0) > 0
  );

  const currentRatePerMinute =
    selectProgram?.price_per_minute ??
    (activeServices.length
      ? Math.min(...activeServices.map((s) => Number(s.price_per_minute) || 0))
      : BASE_RATE_PER_MINUTE);

  useEffect(() => {
    if (balance > 0 && initialBalanceRef.current === null) {
      initialBalanceRef.current = balance;
    }
  }, [balance]);

  const num = (v: any) => (typeof v === "number" ? v : Number(v) || 0);
  const str = (v: any) => (v ?? "").toString();

  const buildControllerFrame = (s: Service) => {
    const relay_bits = str(s.relay_bits);
    const p1 = num(s.pump1_power);
    const p2 = num(s.pump2_power);
    const p3 = num(s.pump3_power);
    const p4 = num(s.pump4_power);
    const mfreq = num(s.motor_frequency);
    const mflag = str(s.motor_flag);
    return `<${relay_bits},${p1},${p2},${p3},${p4},${mfreq},${mflag}>`;
  };

  // HTTPS orqali servicesni qayta olib kelish + localStorage cache yangilash
  const refetchServices = async () => {
    try {
      const list = await fetchServices();
      if (Array.isArray(list)) {
        setServiceList(list as Service[]);
        try {
          localStorage.setItem(SERVICES_LS_KEY, JSON.stringify(list));
        } catch {
          // ignore
        }
      }
    } catch (e) {
      console.error("refetch services error:", e);
      // Agar offline bo‘lsa — localStorage dan o‘qib beramiz
      try {
        const cached = localStorage.getItem(SERVICES_LS_KEY);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) setServiceList(parsed);
        }
      } catch {
        // ignore
      }
    }
  };

  const handlePauseToggle = async () => {
    try {
      send(PAUSE_FRAME);
      setIsPaused(true);
      setIsServiceRunning(false);
      setSelectProgram(null);
      if (secondsLeft === 0 && balance === 0) {
        await refetchServices();
      }
    } catch (e) {
      console.error("❌ Pause frame yuborishda xatolik:", e);
    }
  };

  const sendCashReceived = async () => {
    const url = "https://qarshi-carwash.uz/api/v1/desktop/cash-received";
    const authHeader = "Basic " + btoa("desktop_client:carwash_desktop_2024!");

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
      },
      body: JSON.stringify({
        post_id: 6,
        amount: cashCount,
        bill_denomination: cashCount,
      }),
    });
    setCashCount(0);
    if (!response.ok) throw new Error("Server error: " + response.statusText);
    return await response.json();
  };
  // “Зачислить на карту”: PAUSE → UI 0 → update-balance → refetch → cache
  const handleFinish = async () => {
    if (isFinishing || balance <= 0) return;
    setIsFinishing(true);

    const amountToCredit = Number(balance.toFixed(0));

    try {
      try {
        send(PAUSE_FRAME);
      } catch {
        // ignore
      }

      setIsPaused(true);
      setIsServiceRunning(false);
      setSelectProgram(null);
      setSecondsLeft(0);
      setBalance(0);

      if (rfidUid) {
        const res = await fetch(
          "https://qarshi-carwash.uz/api/v1/controller/rfid/update-balance",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Api-Key": "super_secret_controller_key",
              "Cache-Control": "no-cache",
            },
            body: JSON.stringify({ uid: rfidUid, balance: amountToCredit }),
          }
        );
        if (!res.ok) {
          const err = await res.text();
          throw new Error(err || "rfid error");
        }
      } else {
        console.warn("⚠️ rfidUid yo‘q — update-balance yuborilmadi");
      }

      await refetchServices();
    } catch (e) {
      console.error("finish error", e);
    } finally {
      setIsFinishing(false);
    }
  };

  const handleProgramSelect = async (service: Service) => {
    if (isServiceRunning && selectProgram?.id === service.id) return;
    try {
      const frame = buildControllerFrame(service);
      send(frame);

      setSelectProgram(service);
      setIsServiceRunning(true);
      setIsPaused(false);

      const rate = Number(service.price_per_minute) || currentRatePerMinute;
      const secs = rate > 0 ? Math.floor((balance / rate) * 60) : 0;
      setSecondsLeft(secs);
    } catch (e) {
      console.error("❌ Critical socket emit error:", e);
    }
  };

  // pulse -> balans/sekund
  useEffect(() => {
    if (pulseCount > 0) {
      const deltaMoney = pulseCount - lastPulseRef.current;
      if (deltaMoney > 0) {
        setBalance((prev) => prev + deltaMoney);

        if (selectProgram && isServiceRunning && !isPaused) {
          const rate = Number(selectProgram.price_per_minute) || 0;
          const addSec = rate > 0 ? Math.floor((deltaMoney / rate) * 60) : 0;
          if (addSec > 0) setSecondsLeft((s) => s + addSec);
        }

        lastPulseRef.current = pulseCount;
      }
    }
  }, [
    pulseCount,
    selectProgram,
    isServiceRunning,
    isPaused,
    currentRatePerMinute,
  ]);

  // timer
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    const rate =
      Number(selectProgram?.price_per_minute) || currentRatePerMinute;

    if (isServiceRunning && !isPaused && secondsLeft > 0 && rate > 0) {
      interval = setInterval(() => {
        setSecondsLeft((prev) => {
          const next = Math.max(prev - 1, 0);
          setBalance(next > 0 ? (next * rate) / 60 : 0);
          return next;
        });
      }, 1000);
    }

    // vaqt tugasa — pauza va refetch + cache
    if (isServiceRunning && secondsLeft === 0 && selectProgram) {
      setIsServiceRunning(false);
      setIsPaused(true);
      setSelectProgram(null);
      try {
        send(PAUSE_FRAME);
      } catch {
        // ignore
      }
      refetchServices();
    }

    return () => interval && clearInterval(interval);
  }, [
    isServiceRunning,
    isPaused,
    secondsLeft,
    selectProgram,
    currentRatePerMinute,
  ]);

  // kesh keldi -> socketga jo'natamiz
  useEffect(() => {
    if (paymentCash === "cash" && cashCount > 0) {
      sendCashReceived();
    }
  }, [cashCount, paymentCash]);

  console.log("cashCount", cashCount);
  console.log("paymentCash", paymentCash);

  useEffect(() => {
    loginKioskUser();
  }, []);

  console.log("rfidUid", rfidUid);

  return (
    <>
      <div
        className={`large-timer-display ${isServiceRunning ? "active" : ""}`}
      >
        <div className="timer-row">
          <div className="timer-left">
            <div className="time-value">
              {formatTime(selectProgram ? secondsLeft : 0)}
            </div>
          </div>
          <div className="timer-right">
            <div className="time-value">
              {Number(balance).toFixed(0)} <span className="unit">сум</span>
            </div>
          </div>
        </div>
      </div>

      <div className="main-controls">
        <button
          className={`secondary-control-button pause-button ${isPaused ? "pause-button-paused" : "pause-button-running"
            }`}
          onClick={async () => {
            await handlePauseToggle();
            if (secondsLeft === 0 && balance === 0) {
              await refetchServices();
            }
          }}
          disabled={balance === 0}
        >
          <Pause className="mr-2 h-15 w-15" /> Пауза
        </button>

        <button
          className="secondary-control-button finish-button"
          onClick={handleFinish}
          disabled={!rfidUid || balance === 0}
        >
          Зачислить на карту
        </button>
      </div>

      <div className="section-title">Выберите программу</div>

      <div className="services-grid">
        {serviceList
          .filter((item) => item.is_active)
          .map((program, index) => {
            const key = resolveProgramKey(program, index);
            const bg = COLORS[key] || "#2F80FF";

            return (
              <button
                key={program.id}
                className={`service-button color-card ${selectProgram?.id === program.id ? "active" : ""
                  }`}
                onClick={() => handleProgramSelect(program)}
                disabled={balance === 0}
                style={{ background: bg }}
              >
                <div
                  className="icon-wrapper color-card__icon"
                  style={{ background: "transparent" }}
                >
                  {getProgramIconLocal(program, index)}
                </div>
                <span className="service-name color-card__title">
                  {program.name}
                </span>
              </button>
            );
          })}
      </div>
    </>
  );
};

export default KioskTimer;

// "use client";

// import React, { useEffect, useRef, useState } from "react";
// import { useWebSocket } from "@/providers/WebSocketProvider";
// import { useWashingService } from "@/hooks/use-washing-service";
// import { Pause } from "lucide-react";
// import loginKioskUser from "../Auth/Login/idnex";
// import { getProgramIconLocal, resolveProgramKey, COLORS } from "./icons";

// type Service = {
//   id: string | number;
//   name: string;
//   is_active: boolean;
//   price_per_minute: number;

//   relay_bits?: string;
//   pump1_power?: number;
//   pump2_power?: number;
//   pump3_power?: number;
//   pump4_power?: number;
//   motor_flag?: string;
//   motor_frequency?: number;
// };

// interface KioskTimerProps {
//   services: Service[];
// }

// const BASE_RATE_PER_MINUTE = 12000;
// const PAUSE_FRAME = "<00000001,00,00,00,00,00.0,S>";
// const SERVICES_LS_KEY = "gw_services_cache_v1";

// const KioskTimer: React.FC<KioskTimerProps> = ({ services }) => {
//   const {
//     pulseCount,
//     cashCount,
//     setCashCount,
//     rfidUid,
//     paymentCash,
//     // helpers
//     send,
//     emitCashReceived,
//     setRfidUid,
//     fetchServices, // HTTPS refetch
//   } = useWebSocket();

//   const { formatTime } = useWashingService();

//   // Local state of services (drawn on the screen)
//   const [serviceList, setServiceList] = useState<Service[]>(services || []);

//   const [selectProgram, setSelectProgram] = useState<Service | null>(null);
//   const [isServiceRunning, setIsServiceRunning] = useState(false);
//   const [isPaused, setIsPaused] = useState(false);
//   const [secondsLeft, setSecondsLeft] = useState(0);
//   const [balance, setBalance] = useState(0);
//   const [isFinishing, setIsFinishing] = useState(false);

//   const lastPulseRef = useRef(0);
//   const initialBalanceRef = useRef<number | null>(null);

//   // sync from parent + cache to localStorage
//   useEffect(() => {
//     setServiceList(services || []);
//     if (Array.isArray(services) && services.length) {
//       try {
//         localStorage.setItem(SERVICES_LS_KEY, JSON.stringify(services));
//       } catch {
//         // ignore
//       }
//     }
//   }, [services]);

//   const activeServices = (serviceList || []).filter(
//     (s) => s.is_active && (s.price_per_minute || 0) > 0
//   );

//   const currentRatePerMinute =
//     selectProgram?.price_per_minute ??
//     (activeServices.length
//       ? Math.min(...activeServices.map((s) => Number(s.price_per_minute) || 0))
//       : BASE_RATE_PER_MINUTE);

//   useEffect(() => {
//     if (balance > 0 && initialBalanceRef.current === null) {
//       initialBalanceRef.current = balance;
//     }
//   }, [balance]);

//   const num = (v: any) => (typeof v === "number" ? v : Number(v) || 0);
//   const str = (v: any) => (v ?? "").toString();

//   const buildControllerFrame = (s: Service) => {
//     const relay_bits = str(s.relay_bits);
//     const p1 = num(s.pump1_power);
//     const p2 = num(s.pump2_power);
//     const p3 = num(s.pump3_power);
//     const p4 = num(s.pump4_power);
//     const mfreq = num(s.motor_frequency);
//     const mflag = str(s.motor_flag);
//     return `<${relay_bits},${p1},${p2},${p3},${p4},${mfreq},${mflag}>`;
//   };

//   // HTTPS orqali servicesni qayta olib kelish + localStorage cache yangilash
//   const refetchServices = async () => {
//     try {
//       const list = await fetchServices();
//       if (Array.isArray(list)) {
//         setServiceList(list as Service[]);
//         try {
//           localStorage.setItem(SERVICES_LS_KEY, JSON.stringify(list));
//         } catch {
//           // ignore
//         }
//       }
//     } catch (e) {
//       console.error("refetch services error:", e);
//       // Agar offline bo‘lsa — localStorage dan o‘qib beramiz
//       try {
//         const cached = localStorage.getItem(SERVICES_LS_KEY);
//         if (cached) {
//           const parsed = JSON.parse(cached);
//           if (Array.isArray(parsed)) setServiceList(parsed);
//         }
//       } catch {
//         // ignore
//       }
//     }
//   };

//   const handlePauseToggle = async () => {
//     try {
//       send(PAUSE_FRAME);
//       setIsPaused(true);
//       setIsServiceRunning(false);
//       setSelectProgram(null);
//       if (secondsLeft === 0 && balance === 0) {
//         await refetchServices();
//       }
//     } catch (e) {
//       console.error("❌ Pause frame yuborishda xatolik:", e);
//     }
//   };

//   // const sendCashReceived = async () => {
//   //   try {
//   //     if (cashCount > 0) {
//   //       emitCashReceived(cashCount, cashCount);
//   //       setCashCount(0);
//   //     }
//   //   } catch (e) {
//   //     console.error("❌ Cash send error:", e);
//   //   }
//   // };

//   const sendCashReceived = async () => {
//     const url = "https://qarshi-carwash.uz/api/v1/desktop/cash-received";
//     const authHeader = "Basic " + btoa("desktop_client:carwash_desktop_2024!");
//     emitCashReceived("received");

//     const response = await fetch(url, {
//       method: "POST",
//       headers: {
//         Authorization: authHeader,
//         "Content-Type": "application/json",
//         "Cache-Control": "no-cache",
//       },
//       body: JSON.stringify({
//         post_id: 6,
//         amount: cashCount,
//         bill_denomination: cashCount,
//       }),
//     });

//     setCashCount(0);
//     if (!response.ok) throw new Error("Server error: " + response.statusText);
//     return await response.json();
//   };
//   // “Зачислить на карту”: PAUSE → UI 0 → update-balance → refetch → cache
//   const handleFinish = async () => {
//     if (isFinishing || balance <= 0) return;
//     setIsFinishing(true);

//     const amountToCredit = Number(balance.toFixed(0));

//     try {
//       try {
//         send(PAUSE_FRAME);
//       } catch {
//         // ignore
//       }

//       setIsPaused(true);
//       setIsServiceRunning(false);
//       setSelectProgram(null);
//       setSecondsLeft(0);
//       setBalance(0);

//       if (rfidUid) {
//         const res = await fetch(
//           "https://qarshi-carwash.uz/api/v1/controller/rfid/update-balance",
//           {
//             method: "POST",
//             headers: {
//               "Content-Type": "application/json",
//               "X-Api-Key": "super_secret_controller_key",
//               "Cache-Control": "no-cache",
//             },
//             body: JSON.stringify({ uid: rfidUid, balance: amountToCredit }),
//           }
//         );
//         setRfidUid("");
//         if (!res.ok) {
//           const err = await res.text();
//           throw new Error(err || "rfid error");
//         }
//       } else {
//         console.warn("⚠️ rfidUid yo‘q — update-balance yuborilmadi");
//       }

//       await refetchServices();
//     } catch (e) {
//       console.error("finish error", e);
//     } finally {
//       setIsFinishing(false);
//     }
//   };

//   const handleProgramSelect = async (service: Service) => {
//     if (isServiceRunning && selectProgram?.id === service.id) return;
//     try {
//       const frame = buildControllerFrame(service);
//       send(frame);

//       setSelectProgram(service);
//       setIsServiceRunning(true);
//       setIsPaused(false);

//       const rate = Number(service.price_per_minute) || currentRatePerMinute;
//       const secs = rate > 0 ? Math.floor((balance / rate) * 60) : 0;
//       setSecondsLeft(secs);
//     } catch (e) {
//       console.error("❌ Critical socket emit error:", e);
//     }
//   };

//   // pulse -> balans/sekund
//   useEffect(() => {
//     if (pulseCount > 0) {
//       const deltaMoney = pulseCount - lastPulseRef.current;
//       if (deltaMoney > 0) {
//         setBalance((prev) => prev + deltaMoney);

//         if (selectProgram && isServiceRunning && !isPaused) {
//           const rate = Number(selectProgram.price_per_minute) || 0;
//           const addSec = rate > 0 ? Math.floor((deltaMoney / rate) * 60) : 0;
//           if (addSec > 0) setSecondsLeft((s) => s + addSec);
//         }

//         lastPulseRef.current = pulseCount;
//       }
//     }
//   }, [
//     pulseCount,
//     selectProgram,
//     isServiceRunning,
//     isPaused,
//     currentRatePerMinute,
//   ]);

//   // timer
//   useEffect(() => {
//     let interval: ReturnType<typeof setInterval> | undefined;
//     const rate =
//       Number(selectProgram?.price_per_minute) || currentRatePerMinute;

//     if (isServiceRunning && !isPaused && secondsLeft > 0 && rate > 0) {
//       interval = setInterval(() => {
//         setSecondsLeft((prev) => {
//           const next = Math.max(prev - 1, 0);
//           setBalance(next > 0 ? (next * rate) / 60 : 0);
//           return next;
//         });
//       }, 1000);
//     }

//     // vaqt tugasa — pauza va refetch + cache
//     if (isServiceRunning && secondsLeft === 0 && selectProgram) {
//       setIsServiceRunning(false);
//       setIsPaused(true);
//       setSelectProgram(null);
//       try {
//         send(PAUSE_FRAME);
//       } catch {
//         // ignore
//       }
//       refetchServices();
//     }

//     return () => interval && clearInterval(interval);
//   }, [
//     isServiceRunning,
//     isPaused,
//     secondsLeft,
//     selectProgram,
//     currentRatePerMinute,
//   ]);

//   // kesh keldi -> socketga jo'natamiz
//   useEffect(() => {
//     if (paymentCash === "cash" && cashCount > 0) {
//       sendCashReceived();
//     }
//   }, [cashCount, paymentCash]);

//   useEffect(() => {
//     loginKioskUser();
//   }, []);

//   return (
//     <>
//       <div
//         className={`large-timer-display ${isServiceRunning ? "active" : ""}`}
//       >
//         <div className="timer-row">
//           <div className="timer-left">
//             <div className="time-value">
//               {formatTime(selectProgram ? secondsLeft : 0)}
//             </div>
//           </div>
//           <div className="timer-right">
//             <div className="time-value">
//               {Number(balance).toFixed(0)} <span className="unit">сум</span>
//             </div>
//           </div>
//         </div>
//       </div>

//       <div className="main-controls">
//         <button
//           className={`secondary-control-button pause-button ${
//             isPaused ? "pause-button-paused" : "pause-button-running"
//           }`}
//           onClick={async () => {
//             await handlePauseToggle();
//             if (secondsLeft === 0 && balance === 0) {
//               await refetchServices();
//             }
//           }}
//           disabled={balance === 0}
//         >
//           <Pause className="mr-2 h-15 w-15" /> Пауза
//         </button>

//         <button
//           className="secondary-control-button finish-button"
//           onClick={handleFinish}
//           disabled={!rfidUid || balance === 0}
//         >
//           Зачислить на карту
//         </button>
//       </div>

//       <div className="section-title">Выберите программу</div>

//       <div className="services-grid">
//         {serviceList
//           .filter((item) => item.is_active)
//           .map((program, index) => {
//             const key = resolveProgramKey(program, index);
//             const bg = COLORS[key] || "#2F80FF";

//             return (
//               <button
//                 key={program.id}
//                 className={`service-button color-card ${
//                   selectProgram?.id === program.id ? "active" : ""
//                 }`}
//                 onClick={() => handleProgramSelect(program)}
//                 disabled={balance === 0}
//                 style={{ background: bg }}
//               >
//                 <div
//                   className="icon-wrapper color-card__icon"
//                   style={{ background: "transparent" }}
//                 >
//                   {getProgramIconLocal(program, index)}
//                 </div>
//                 <span className="service-name color-card__title">
//                   {program.name}
//                 </span>
//               </button>
//             );
//           })}
//       </div>
//     </>
//   );
// };

// export default KioskTimer;

// "use client";

// import React, { useEffect, useRef, useState } from "react";
// import { useWebSocket } from "@/providers/WebSocketProvider";
// import { useWashingService } from "@/hooks/use-washing-service";
// import { Pause } from "lucide-react";
// import loginKioskUser from "../Auth/Login/idnex";
// import { getProgramIconLocal, resolveProgramKey, COLORS } from "./icons";

// type Service = {
//   id: string | number;
//   name: string;
//   is_active: boolean;
//   price_per_minute: number;
//   relay_bits?: string;
//   pump1_power?: number;
//   pump2_power?: number;
//   pump3_power?: number;
//   pump4_power?: number;
//   motor_flag?: string;
//   motor_frequency?: number;
// };

// interface KioskTimerProps {
//   services: Service[];
// }

// const PAUSE_FRAME = "<00000001,00,00,00,00,00.0,S>";

// // 👉 haqiqiy endpoint
// const CASH_URL = "https://qarshi-carwash.uz/api/v1/desktop/cash-received";
// const BASIC_AUTH = "Basic " + btoa("desktop_client:carwash_desktop_2024!");

// const CASH_AGG_KEY = "gw_offline_cash_agg_v1";
// const SERVICES_LS_KEY = "gw_services_cache_v1";

// type CashAggregate = {
//   post_id: number;
//   amount_total: number;
//   bill_total: number;
//   updated_at: number;
// };

// const emptyAgg: CashAggregate = {
//   post_id: 6,
//   amount_total: 0,
//   bill_total: 0,
//   updated_at: 0,
// };

// const KioskTimer: React.FC<KioskTimerProps> = ({ services }) => {
//   const {
//     pulseCount,
//     cashCount,
//     setCashCount,
//     rfidUid,
//     paymentCash,
//     send,
//     fetchServices,
//   } = useWebSocket();

//   console.log("cashCount", paymentCash);

//   const { formatTime } = useWashingService();

//   const [serviceList, setServiceList] = useState<Service[]>(services || []);
//   const [selectProgram, setSelectProgram] = useState<Service | null>(null);
//   const [isServiceRunning, setIsServiceRunning] = useState(false);
//   const [isPaused, setIsPaused] = useState(false);
//   const [secondsLeft, setSecondsLeft] = useState(0);
//   const [balance, setBalance] = useState(0);
//   const [isFinishing, setIsFinishing] = useState(false);

//   const lastPulseRef = useRef(0);

//   // on/offline holatni flag sifatida ham ushlab turamiz
//   const isFlushingRef = useRef(false);
//   const isOfflineRef = useRef(!navigator.onLine);

//   /* ============ OFFLINE AGGREGATE HELPERS ============ */
//   const readAgg = (): CashAggregate => {
//     try {
//       const raw = localStorage.getItem(CASH_AGG_KEY);
//       if (!raw) return { ...emptyAgg };
//       const obj = JSON.parse(raw);
//       return {
//         post_id: Number(obj?.post_id ?? 7),
//         amount_total: Number(obj?.amount_total ?? 0),
//         bill_total: Number(obj?.bill_total ?? 0),
//         updated_at: Number(obj?.updated_at ?? 0),
//       };
//     } catch {
//       return { ...emptyAgg };
//     }
//   };

//   const writeAgg = (agg: CashAggregate) => {
//     localStorage.setItem(CASH_AGG_KEY, JSON.stringify(agg));
//   };

//   // ⚠️ Faqat OFFLINE paytda yozamiz
//   const addToAgg = (amount: number, bill: number) => {
//     if (!isOfflineRef.current) return;
//     const cur = readAgg();
//     const next: CashAggregate = {
//       post_id: 6,
//       amount_total: cur.amount_total + amount,
//       bill_total: cur.bill_total + bill,
//       updated_at: Date.now(),
//     };
//     writeAgg(next);
//     console.log("📦 Offline yig‘indi yangilandi:", next);
//   };

//   const clearAgg = () => localStorage.removeItem(CASH_AGG_KEY);

//   /* ============ CASH POST (ONLINE) ============ */
//   const postCashAggregate = async (agg: CashAggregate) => {
//     const res = await fetch(CASH_URL, {
//       method: "POST",
//       headers: {
//         Authorization: BASIC_AUTH,
//         "Content-Type": "application/json",
//         "Cache-Control": "no-cache",
//       },
//       body: JSON.stringify({
//         post_id: agg.post_id,
//         amount: agg.amount_total,
//         bill_denomination: agg.bill_total,
//       }),
//     });
//     if (!res.ok) throw new Error(await res.text());
//   };

//   /* ============ FLUSH ON ONLINE (one-shot) ============ */
//   const flushOfflineAggregate = async () => {
//     if (isFlushingRef.current) return;
//     if (isOfflineRef.current) return;

//     const agg = readAgg();
//     if (!agg.amount_total && !agg.bill_total) return;

//     isFlushingRef.current = true;
//     try {
//       await postCashAggregate(agg);
//       clearAgg(); // internet bor — storage’ni tozalaymiz
//       console.log("🌐 Online: offline yig‘indi yuborildi va tozalandi.");
//     } catch (err) {
//       console.error("❌ Yuborishda xatolik (keyingi online’da urinadi):", err);
//     } finally {
//       isFlushingRef.current = false;
//     }
//   };

//   // Online/Offline eventlar
//   useEffect(() => {
//     const onOnline = () => {
//       isOfflineRef.current = false;
//       flushOfflineAggregate(); // faqat bir marta urinish
//       tryRefetchServices(); // servislar ham yangilansin
//     };
//     const onOffline = () => {
//       isOfflineRef.current = true;
//       console.log("📴 OFFLINE holat");
//     };

//     window.addEventListener("online", onOnline);
//     window.addEventListener("offline", onOffline);

//     // mount paytida ham holatni tekshirib qo‘yamiz
//     if (!isOfflineRef.current) flushOfflineAggregate();

//     return () => {
//       window.removeEventListener("online", onOnline);
//       window.removeEventListener("offline", onOffline);
//     };
//     console.log("isOfflineRef", isOfflineRef);
//   }, [paymentCash === "cash"]);

//   /* ============ CASH EVENT SUBMIT ============ */
//   const submitCash = async (amount: number) => {
//     setCashCount(0);

//     // OFFLINE — darhol yig‘indiga yozamiz
//     if (isOfflineRef.current) {
//       addToAgg(amount, amount);
//       return;
//     }

//     // ONLINE — serverga to‘g‘ridan-to‘g‘ri yuboramiz
//     try {
//       const res = await fetch(CASH_URL, {
//         method: "POST",
//         headers: {
//           Authorization: BASIC_AUTH,
//           "Content-Type": "application/json",
//           "Cache-Control": "no-cache",
//         },
//         body: JSON.stringify({
//           post_id: 6,
//           amount,
//           bill_denomination: amount,
//         }),
//       });
//       if (!res.ok) throw new Error(await res.text());
//       console.log("✅ Online yuborildi:", amount);
//     } catch (e) {
//       // agar xato bo‘lsa — offline sifatida hisoblab, yig‘indiga yozamiz
//       console.warn("⚠️ Online yuborilmadi, offline saqlandi:", e);
//       isOfflineRef.current = true;
//       addToAgg(amount, amount);
//     }
//   };

//   /* ============ SERVICES CACHE (online saqlanadi, offline’da o‘qiladi) ============ */
//   const tryRefetchServices = async () => {
//     try {
//       const list = await fetchServices?.();
//       if (Array.isArray(list) && list.length) {
//         setServiceList(list as Service[]);
//         // bu cache offline’da ishlatish uchun (servis ro‘yxati onlaynda keladi)
//         localStorage.setItem(SERVICES_LS_KEY, JSON.stringify(list));
//       } else {
//         const cached = localStorage.getItem(SERVICES_LS_KEY);
//         if (cached) setServiceList(JSON.parse(cached));
//       }
//     } catch {
//       const cached = localStorage.getItem(SERVICES_LS_KEY);
//       if (cached) setServiceList(JSON.parse(cached));
//     }
//   };

//   // parent’dan kelgan services bilan sync + cache
//   useEffect(() => {
//     if (Array.isArray(services) && services.length) {
//       setServiceList(services);
//       localStorage.setItem(SERVICES_LS_KEY, JSON.stringify(services));
//     } else {
//       const cached = localStorage.getItem(SERVICES_LS_KEY);
//       if (cached) setServiceList(JSON.parse(cached));
//     }
//   }, [services]);

//   /* ============ PAUSE / FINISH / TIMER / SELECT ============ */
//   const handlePauseToggle = () => {
//     send(PAUSE_FRAME);
//     setIsPaused(true);
//     setIsServiceRunning(false);
//     setSelectProgram(null);
//   };

//   const handleFinish = async () => {
//     if (isFinishing || balance <= 0) return;
//     setIsFinishing(true);
//     try {
//       send(PAUSE_FRAME);
//       setIsPaused(true);
//       setIsServiceRunning(false);
//       setSelectProgram(null);
//       setSecondsLeft(0);
//       setBalance(0);

//       if (rfidUid) {
//         await fetch(
//           "https://qarshi-carwash.uz/api/v1/controller/rfid/update-balance",
//           {
//             method: "POST",
//             headers: {
//               "Content-Type": "application/json",
//               "X-Api-Key": "super_secret_controller_key",
//             },
//             body: JSON.stringify({ uid: rfidUid, balance }),
//           }
//         );
//       }
//     } catch (e) {
//       console.error("finish error:", e);
//     } finally {
//       setIsFinishing(false);
//     }
//   };

//   const handleProgramSelect = (s: Service) => {
//     const frame = `<${s.relay_bits},${s.pump1_power},${s.pump2_power},${s.pump3_power},${s.pump4_power},${s.motor_frequency},${s.motor_flag}>`;
//     send(frame);
//     setSelectProgram(s);
//     setIsServiceRunning(true);
//     setIsPaused(false);
//   };

//   /* ============ BALANCE (pulse) ============ */
//   useEffect(() => {
//     if (pulseCount > 0) {
//       const delta = pulseCount - lastPulseRef.current;
//       if (delta > 0) {
//         setBalance((prev) => prev + delta);
//         lastPulseRef.current = pulseCount;
//       }
//     }
//   }, [pulseCount]);

//   /* ============ CASH TRIGGER ============ */
//   useEffect(() => {
//     if (paymentCash === "cash" && cashCount > 0) {
//       submitCash(cashCount);
//     }
//   }, [cashCount, paymentCash]);

//   useEffect(() => {
//     loginKioskUser();
//   }, []);

//   /* ============ UI ============ */
//   return (
//     <>
//       <div
//         className={`large-timer-display ${isServiceRunning ? "active" : ""}`}
//       >
//         <div className="timer-row">
//           <div className="timer-left">
//             <div className="time-value">
//               {formatTime(selectProgram ? secondsLeft : 0)}
//             </div>
//           </div>
//           <div className="timer-right">
//             <div className="time-value">
//               {Number(balance).toFixed(0)} <span className="unit">сум</span>
//             </div>
//           </div>
//         </div>
//       </div>

//       <div className="main-controls">
//         <button
//           className={`secondary-control-button pause-button ${
//             isPaused ? "pause-button-paused" : "pause-button-running"
//           }`}
//           onClick={handlePauseToggle}
//         >
//           <Pause className="mr-2 h-15 w-15" /> Пауза
//         </button>

//         <button
//           className="secondary-control-button finish-button"
//           onClick={handleFinish}
//           disabled={!rfidUid || balance === 0}
//         >
//           Зачислить на карту
//         </button>
//       </div>

//       <div className="section-title">Выберите программу</div>

//       <div className="services-grid">
//         {serviceList
//           .filter((s) => s.is_active)
//           .map((program, index) => {
//             const key = resolveProgramKey(program, index);
//             const bg = COLORS[key] || "#2F80FF";
//             return (
//               <button
//                 key={program.id}
//                 className={`service-button color-card ${
//                   selectProgram?.id === program.id ? "active" : ""
//                 }`}
//                 onClick={() => handleProgramSelect(program)}
//                 disabled={balance === 0}
//                 style={{ background: bg }}
//               >
//                 <div
//                   className="icon-wrapper color-card__icon"
//                   style={{ background: "transparent" }}
//                 >
//                   {getProgramIconLocal(program, index)}
//                 </div>
//                 <span className="service-name color-card__title">
//                   {program.name}
//                 </span>
//               </button>
//             );
//           })}
//       </div>
//     </>
//   );
// };

// export default KioskTimer;

// // "use client";

// // import React, { useEffect, useRef, useState } from "react";
// // import moment from "moment";
// // import { useWebSocket } from "@/providers/WebSocketProvider";
// // import { useWashingService } from "@/hooks/use-washing-service";
// // import { Pause } from "lucide-react";
// // import { toast } from "sonner";
// // import loginKioskUser from "../Auth/Login/idnex";
// // import { getProgramIconLocal, resolveProgramKey, COLORS } from "./icons";

// // type Service = {
// //   id: string | number;
// //   name: string;
// //   is_active: boolean;
// //   price_per_minute: number;
// // };

// // interface KioskTimerProps {
// //   services: Service[];
// // }

// // const BASE_RATE_PER_MINUTE = 12000;

// // const KioskTimer: React.FC<KioskTimerProps> = ({ services }) => {
// //   const { pulseCount, cashCount, setCashCount, rfidUid, paymentCash } =
// //     useWebSocket();

// //   const [selectProgram, setSelectProgram] = useState<Service | null>(null);
// //   const [isServiceRunning, setIsServiceRunning] = useState(false);
// //   const [isPaused, setIsPaused] = useState(false);
// //   const [secondsLeft, setSecondsLeft] = useState(0);
// //   const [balance, setBalance] = useState(0);
// //   const [isFinishing, setIsFinishing] = useState(false);

// //   const lastPulseRef = useRef(0);
// //   const initialBalanceRef = useRef<number | null>(null);
// //   const { formatTime } = useWashingService();

// //   // Reset function
// //   const hardReset = () => {
// //     setIsServiceRunning(false);
// //     setIsPaused(false);
// //     setSelectProgram(null);
// //     setSecondsLeft(0);
// //     setBalance(0);
// //     setIsFinishing(false);

// //     initialBalanceRef.current = null;
// //     lastPulseRef.current = pulseCount; // delta hisob toza bo‘lsin
// //   };

// //   const activeServices = (services || []).filter(
// //     (s) => s.is_active && (s.price_per_minute || 0) > 0
// //   );

// //   const currentRatePerMinute =
// //     selectProgram?.price_per_minute ??
// //     (activeServices.length
// //       ? Math.min(...activeServices.map((s) => Number(s.price_per_minute) || 0))
// //       : BASE_RATE_PER_MINUTE);

// //   useEffect(() => {
// //     if (balance > 0 && initialBalanceRef.current === null) {
// //       initialBalanceRef.current = balance;
// //     }
// //   }, [balance]);

// //   const handlePauseToggle = async () => {
// //     const apiKey = "super_secret_controller_key";
// //     const apiBaseUrl = "https://qarshi-carwash.uz";
// //     const requestBody = {
// //       post_id: 6,
// //       event_type: "mode_selected",
// //       data: { service_id: "PAUSE" },
// //     };

// //     try {
// //       const res = await fetch(`${apiBaseUrl}/api/v1/controller/events`, {
// //         method: "POST",
// //         headers: {
// //           "Content-Type": "application/json",
// //           "X-Api-Key": apiKey,
// //           "Cache-Control": "no-cache",
// //         },
// //         body: JSON.stringify(requestBody),
// //       });
// //       const data = await res.json();

// //       if (res.ok) {
// //         setIsPaused(true);
// //         setIsServiceRunning(false);
// //         setSelectProgram(null);
// //       } else {
// //         console.error("⚠️ Pause komandasi xatolik:", res.status, data.detail);
// //       }
// //     } catch (e) {
// //       console.error("❌ Pause yuborishda xatolik:", e);
// //     }
// //   };

// //   const sendCashReceived = async () => {
// //     const url = "https://qarshi-carwash.uz/api/v1/desktop/cash-received";
// //     const authHeader = "Basic " + btoa("desktop_client:carwash_desktop_2024!");

// //     const response = await fetch(url, {
// //       method: "POST",
// //       headers: {
// //         Authorization: authHeader,
// //         "Content-Type": "application/json",
// //         "Cache-Control": "no-cache",
// //       },
// //       body: JSON.stringify({
// //         post_id: 6,
// //         amount: cashCount,
// //         bill_denomination: cashCount,
// //       }),
// //     });

// //     setCashCount(0);
// //     if (!response.ok) throw new Error("Server error: " + response.statusText);
// //     return await response.json();
// //   };

// //   const finishSession = async ({ total_spent }: any) => {
// //     const url = "https://qarshi-carwash.uz/api/v1/desktop/session-finished";
// //     const basicAuth = "Basic " + btoa(`desktop_client:carwash_desktop_2024!`);

// //     const payload = {
// //       post_id: 6,
// //       total_spent,
// //       timestamp: moment().format("YYYY-MM-DDTHH:mm:ss"),
// //     };

// //     const response = await fetch(url, {
// //       method: "POST",
// //       headers: {
// //         Authorization: basicAuth,
// //         "Content-Type": "application/json",
// //         "Cache-Control": "no-cache",
// //       },
// //       body: JSON.stringify(payload),
// //     });
// //     const result = await response.json();
// //     if (!response.ok) throw new Error(result?.detail || "Session finish error");
// //     return result;
// //   };

// //   const sendFinishedEvent = async () => {
// //     const apiKey = "super_secret_controller_key";
// //     const apiBaseUrl = "https://qarshi-carwash.uz";
// //     const requestBody = {
// //       post_id: 6,
// //       event_type: "session_finished_by_user",
// //       data: {},
// //     };

// //     try {
// //       const response = await fetch(`${apiBaseUrl}/api/v1/controller/events`, {
// //         method: "POST",
// //         headers: {
// //           "Content-Type": "application/json",
// //           "X-Api-Key": apiKey,
// //           "Cache-Control": "no-cache",
// //         },
// //         body: JSON.stringify(requestBody),
// //       });
// //       await response.json();

// //       if (response.ok) {
// //         toast.success("Сессия завершена", {
// //           description: "Спасибо за использование нашего сервиса",
// //           duration: 3000,
// //         });
// //       }
// //     } catch (e) {
// //       console.error("❌ Finish yuborishda xatolik:", e);
// //     } finally {
// //       hardReset();
// //     }
// //   };

// //   const handleFinish = async () => {
// //     if (isFinishing) return;
// //     setIsFinishing(true);

// //     const totalSpent =
// //       initialBalanceRef.current !== null
// //         ? initialBalanceRef.current - balance
// //         : 0;

// //     try {
// //       if (rfidUid) {
// //         const response = await fetch(
// //           "https://qarshi-carwash.uz/api/v1/controller/rfid/update-balance",
// //           {
// //             method: "POST",
// //             headers: {
// //               "Content-Type": "application/json",
// //               "X-Api-Key": "super_secret_controller_key",
// //               "Cache-Control": "no-cache",
// //             },
// //             body: JSON.stringify({ uid: rfidUid, balance: balance.toFixed(0) }),
// //           }
// //         );
// //         const result = await response.json();
// //         if (!response.ok) throw new Error(result?.detail || "rfid error");
// //       } else {
// //         await handlePauseToggle().catch(() => {});
// //       }

// //       await finishSession({ post_id: 6, total_spent: totalSpent }).catch(
// //         () => {}
// //       );
// //       await sendFinishedEvent().catch(() => {});
// //     } catch (e) {
// //       console.error("finish error", e);
// //       hardReset();
// //     } finally {
// //       setIsFinishing(false);
// //     }
// //   };

// //   const handleProgramSelect = async (service: Service) => {
// //     // faqat ishlayotgan bo‘lsa bloklash
// //     if (isServiceRunning && selectProgram?.id === service.id) return;

// //     const apiKey = "super_secret_controller_key";
// //     const apiBaseUrl = "https://qarshi-carwash.uz";
// //     const requestBody = {
// //       post_id: 6,
// //       event_type: "mode_selected",
// //       data: { service_id: service.id },
// //     };

// //     try {
// //       const response = await fetch(`${apiBaseUrl}/api/v1/controller/events`, {
// //         method: "POST",
// //         headers: {
// //           "Content-Type": "application/json",
// //           "X-Api-Key": apiKey,
// //           "Cache-Control": "no-cache",
// //         },
// //         body: JSON.stringify(requestBody),
// //       });
// //       await response.json();

// //       if (response.ok) {
// //         setSelectProgram(service);
// //         setIsServiceRunning(true);
// //         setIsPaused(false);

// //         const rate = Number(service.price_per_minute) || currentRatePerMinute;
// //         const secs = rate > 0 ? Math.floor((balance / rate) * 60) : 0;
// //         setSecondsLeft(secs);
// //       }
// //     } catch (e) {
// //       console.error("❌ Critical fetch error:", e);
// //     }
// //   };

// //   useEffect(() => {
// //     if (pulseCount > 0) {
// //       const deltaMoney = pulseCount - lastPulseRef.current;
// //       if (deltaMoney > 0) {
// //         setBalance((prev) => prev + deltaMoney);

// //         if (selectProgram && isServiceRunning && !isPaused) {
// //           const rate = Number(selectProgram.price_per_minute) || 0;
// //           const addSec = rate > 0 ? Math.floor((deltaMoney / rate) * 60) : 0;
// //           if (addSec > 0) setSecondsLeft((s) => s + addSec);
// //         }

// //         lastPulseRef.current = pulseCount;
// //       }
// //     }
// //   }, [
// //     pulseCount,
// //     selectProgram,
// //     isServiceRunning,
// //     isPaused,
// //     currentRatePerMinute,
// //   ]);

// //   useEffect(() => {
// //     let interval: ReturnType<typeof setInterval> | undefined;
// //     const rate =
// //       Number(selectProgram?.price_per_minute) || currentRatePerMinute;

// //     if (isServiceRunning && !isPaused && secondsLeft > 0 && rate > 0) {
// //       interval = setInterval(() => {
// //         setSecondsLeft((prev) => {
// //           const next = Math.max(prev - 1, 0);
// //           setBalance(next > 0 ? (next * rate) / 60 : 0);
// //           return next;
// //         });
// //       }, 1000);
// //     }

// //     if (isServiceRunning && secondsLeft === 0 && selectProgram) {
// //       hardReset();
// //       handleFinish();
// //     }

// //     return () => interval && clearInterval(interval);
// //   }, [
// //     isServiceRunning,
// //     isPaused,
// //     secondsLeft,
// //     selectProgram,
// //     currentRatePerMinute,
// //   ]);

// //   useEffect(() => {
// //     if (paymentCash === "cash" && cashCount > 0) {
// //       sendCashReceived();
// //     }
// //   }, [cashCount, paymentCash]);

// //   useEffect(() => {
// //     loginKioskUser();
// //   }, []);

// //   return (
// //     <>
// //       <div
// //         className={`large-timer-display ${isServiceRunning ? "active" : ""}`}
// //       >
// //         <div className="timer-row">
// //           <div className="timer-left">
// //             <div className="time-value">
// //               {formatTime(selectProgram ? secondsLeft : 0)}
// //             </div>
// //           </div>
// //           <div className="timer-right">
// //             <div className="time-value">
// //               {Number(balance).toFixed(0)} <span className="unit">сум</span>
// //             </div>
// //           </div>
// //         </div>
// //       </div>

// //       <div className="main-controls">
// //         <button
// //           className={`secondary-control-button pause-button ${
// //             isPaused ? "pause-button-paused" : "pause-button-running"
// //           }`}
// //           onClick={handlePauseToggle}
// //           disabled={balance === 0}
// //         >
// //           <Pause className="mr-2 h-15 w-15" /> Пауза
// //         </button>

// //         <button
// //           className="secondary-control-button finish-button"
// //           onClick={handleFinish}
// //           disabled={balance === 0 || !rfidUid}
// //         >
// //           Зачислить на карту
// //         </button>
// //       </div>

// //       <div className="section-title">Выберите программу</div>

// //       <div className="services-grid">
// //         {services
// //           .filter((item) => item.is_active)
// //           .map((program, index) => {
// //             const key = resolveProgramKey(program, index);
// //             const bg = COLORS[key] || "#2F80FF";

// //             return (
// //               <button
// //                 key={program.id}
// //                 className={`service-button color-card ${
// //                   selectProgram?.id === program.id ? "active" : ""
// //                 }`}
// //                 onClick={() => handleProgramSelect(program)}
// //                 disabled={balance === 0}
// //                 style={{ background: bg }}
// //               >
// //                 <div
// //                   className="icon-wrapper color-card__icon"
// //                   style={{ background: "transparent" }}
// //                 >
// //                   {getProgramIconLocal(program, index)}
// //                 </div>
// //                 <span className="service-name color-card__title">
// //                   {program.name}
// //                 </span>
// //               </button>
// //             );
// //           })}
// //       </div>
// //     </>
// //   );
// // };

// // export default KioskTimer;
