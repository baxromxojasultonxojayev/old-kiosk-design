import React, { useEffect, useState } from "react";
import { QRCode } from "react-qrcode-logo";
import "./style.scss";

const API_BASE = "https://qarshi-carwash.uz";
const kioskId = 6;
const PaymentModal = ({ openPayment }: any) => {
  const [amount, setAmount] = useState(0);
  const [qrCode, setQrCode] = useState<any>(null);
  const [isSubmitting, setSubmitting] = useState(false);

  const increase = () => setAmount((prev) => prev + 1000);
  const decrease = () => setAmount((prev) => Math.max(prev - 1000, 0));

  const loadClickQR = async () => {
    const res = await fetch(
      `${API_BASE}/api/v1/payments/click/generate-qr?kiosk_id=${encodeURIComponent(
        String(kioskId)
      )}&amount=${amount}`
    );
    const ct = res.headers.get("content-type") || "";
    let value = "";
    if (ct.includes("application/json")) {
      const json = await res.json();
      value = json?.data || json?.value || json || "";
      setQrCode(json);
    } else {
      value = await res.text();
    }
    if (!res.ok) throw new Error(value || "Click QR olishda xatolik");
  };

  const handleSubmit = async () => {
    if (amount <= 0 || isSubmitting) return;
    setSubmitting(true);
    try {
      if (openPayment?.isPayMe) {
        const response = await fetch(
          "https://qarshi-carwash.uz/api/v1/payments/create-invoice",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ post_id: 6, amount }),
          }
        );
        const data = await response.json();
        if (!response.ok) throw new Error(data?.detail || "Payme error");
        setQrCode(data);
      } else {
        await loadClickQR();
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    // modal turi o‘zgarsa reset
    // if (!(openPayment?.isPayMe || openPayment?.isClick)) {
    setAmount(0);
    setQrCode(null);
    setSubmitting(false);
    // }
  }, [openPayment]);

  const encodePaymeUrl = (canonicalUrl: string) => {
    const u = new URL(canonicalUrl);
    const merchant = u.pathname.replace(/^\//, "");
    const amount =
      u.searchParams.get("amount") ?? u.searchParams.get("a") ?? "";
    const orderId =
      u.searchParams.get("account[order_id]") ??
      u.searchParams.get("ac.order_id") ??
      "";
    const raw = `m=${merchant};ac.order_id=${orderId};a=${amount}`;
    const b64 = btoa(
      String.fromCharCode(...new Uint8Array(new TextEncoder().encode(raw)))
    );
    return `${u.origin}/${b64}`;
  };

  console.log("amount", amount);
  console.log("openPayment", openPayment);

  return (
    <div className="create-invoice-form">
      <h2>💳 {openPayment?.isPayMe ? "Pay Me" : "Click"}</h2>

      <div className="amount-controller">
        <button
          className="round-btn"
          onClick={decrease}
          disabled={amount === 0 || isSubmitting}
        >
          −
        </button>

        <div className="amount">{amount.toLocaleString("ru-RU")} сум</div>

        <button
          className="round-btn increase"
          onClick={increase}
          disabled={isSubmitting}
        >
          +
        </button>
      </div>

      <button
        className={`submit-btn ${isSubmitting ? "loading" : ""}`}
        onClick={handleSubmit}
        disabled={isSubmitting || amount === 0}
      >
        {isSubmitting ? (
          <>
            <span className="btn-spinner" />
            Подождите…
          </>
        ) : (
          "Оплатить"
        )}
      </button>

      {qrCode && (
        <div className="qr-block">
          <h3>📲 Отсканируйте QR-код</h3>
          <QRCode
            value={
              qrCode.payme_url
                ? encodePaymeUrl(qrCode.payme_url)
                : qrCode.qr_url
            }
            size={305}
            logoHeight={20}
            logoWidth={50}
            bgColor="white"
            fgColor="black"
            logoImage="./logo.png"
            eyeRadius={10}
            qrStyle="dots"
            style={{ borderRadius: "10px" }}
          />
        </div>
      )}
    </div>
  );
};

export default PaymentModal;
