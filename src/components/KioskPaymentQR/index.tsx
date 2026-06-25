import React, { useEffect, useState } from "react";
import { Modal } from "antd";
// import { QRCode } from "react-qrcode-logo";
import PayMeLogo from "./payme.png";
import ClickLogo from "./click.png";

import "./style.scss";
import PaymentModal from "./component/PaymentModal";
import { useWebSocket } from "@/providers/WebSocketProvider";

// const API_BASE = "https://qarshi-carwash.uz"; // kerak bo'lsa .env dan oling

const KioskPaymentQR: React.FC = () => {
  const { cashCount, paymentCash } = useWebSocket();

  const [openPayment, setOpenPayment] = useState({
    isPayMe: false,
    isClick: false,
  });

  useEffect(() => {
    setOpenPayment({ isPayMe: false, isClick: false });
  }, [cashCount, paymentCash]);

  return (
    <div className="qr-wrapper">
      <Modal
        open={openPayment.isPayMe || openPayment.isClick}
        onCancel={() => setOpenPayment({ isPayMe: false, isClick: false })}
        footer={null}
        closeIcon={false}
        centered
        style={{ top: 0, padding: 0 }}
        bodyStyle={{
          padding: 0,
          backgroundColor: "#111",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: "50px",
        }}
        width="100vw"
      >
        <PaymentModal paymentCash={paymentCash} openPayment={openPayment} />
      </Modal>

      <div className="qr-display">
        {/* Uzum Pay */}
        {/* <div className="qr-block">
          <QRCode
            size={105}
            logoHeight={20}
            logoWidth={50}
            bgColor="white"
            fgColor={"red"}
            logoImage="./logo.png"
            eyeRadius={10}
            qrStyle="dots"
            style={{ borderRadius: "10px" }}
          />
          <div className="qr-label">Uzum Pay</div>
        </div> */}

        {/* PayMe */}
        <div className="qr-block">
          <button
            onClick={() => setOpenPayment({ isPayMe: true, isClick: false })}
          >
            <img src={PayMeLogo} />
          </button>
        </div>

        <div className="qr-block">
          <button
            onClick={() => setOpenPayment({ isPayMe: false, isClick: true })}
          >
            <img src={ClickLogo} />
          </button>
        </div>
      </div>
    </div>
  );
};

export default KioskPaymentQR;
