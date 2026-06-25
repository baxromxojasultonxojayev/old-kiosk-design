"use client";

import { useEffect, useState } from "react";
import { Toaster } from "sonner";
import { ThemeProvider } from "./providers/theme-provider";

import { WebSocketProvider } from "./providers/WebSocketProvider";
import KioskTimer from "./components/KioskTimer";
import KioskPaymentQR from "./components/KioskPaymentQR";

// styles
import "./new-garage-styles.css";
import "./kiosk-mode.css";
import "./pause-button.css";

const SERVICES_LS_KEY = "gw_services_cache_v1";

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

export default function App() {
  const [displayServices, setDisplayServices] = useState<Service[]>([]);
  const [showQR, setShowQR] = useState(false);

  // localStorage -> initial draw
  useEffect(() => {
    try {
      const cached = localStorage.getItem(SERVICES_LS_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          setDisplayServices(parsed);
        }
      }
    } catch {
      console.error("❌ localStorage o‘qishda xatolik:");
    }
    fetchServices();

    // on reconnect, refresh
    const restore = () => fetchServices();
    window.addEventListener("online", restore);
    return () => window.removeEventListener("online", restore);
  }, []);

  const fetchServices = async () => {
    const authHeader = "Basic " + btoa("desktop_client:carwash_desktop_2024!");
    try {
      const response = await fetch(
        "https://qarshi-carwash.uz/api/v1/desktop/services/",
        {
          method: "GET",
          headers: { Authorization: authHeader, "Cache-Control": "no-cache" },
        }
      );

      const data = await response.json();
      if (response.ok && Array.isArray(data)) {
        setDisplayServices(data);
        // cache to localStorage for offline refresh
        try {
          localStorage.setItem(SERVICES_LS_KEY, JSON.stringify(data));
        } catch {
          console.error("❌ localStorage yozishda xatolik:");
        }
      } else {
        console.error("❌ Server xatolik:", response.status, data);
      }
    } catch (error) {
      console.error("❌ So‘rov xatolik:", error);
      // offline holatda local cache bilan qolamiz
    }
  };

  return (
    <WebSocketProvider>
      <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
        <div className="app-container kiosk-mode">
          <header className="app-header">
            <div className="app-title-wrapper">
              <div className="main-title">
                CAR<span className="highlight">WASH</span>
              </div>
              <div className="sub-title">Самообслуживание</div>
            </div>
          </header>

          <KioskTimer services={displayServices} />

          <button
            className="qr-payment-button"
            onClick={() => setShowQR(!showQR)}
          >
            <span className="icon icon-qr-scan"></span>
            <span>QR Оплата</span>
          </button>

          <KioskPaymentQR />
        </div>

        <Toaster richColors theme="system" position="bottom-right" />
      </ThemeProvider>
    </WebSocketProvider>
  );
}
