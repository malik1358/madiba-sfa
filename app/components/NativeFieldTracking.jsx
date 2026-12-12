"use client";

import { useEffect, useState } from "react";
import {
  installNativeFieldTrackingListeners,
  NATIVE_GPS_STATUS_EVENT,
  readNativeGpsStatus,
} from "../lib/nativeFieldTracking";

export default function NativeFieldTracking() {
  const [status, setStatus] = useState("");

  useEffect(() => installNativeFieldTrackingListeners(), []);

  useEffect(() => {
    setStatus(readNativeGpsStatus());
    const onStatus = (event) => setStatus(String(event?.detail || ""));
    window.addEventListener(NATIVE_GPS_STATUS_EVENT, onStatus);
    return () => window.removeEventListener(NATIVE_GPS_STATUS_EVENT, onStatus);
  }, []);

  if (!status) return null;

  return (
    <div
      role="status"
      style={{
        position: "fixed",
        left: 4,
        bottom: 4,
        zIndex: 99999,
        maxWidth: "70vw",
        padding: "2px 6px",
        borderRadius: 4,
        background: "rgba(0,0,0,0.7)",
        color: "#fff",
        fontSize: 10,
        lineHeight: 1.3,
        pointerEvents: "none",
      }}
    >
      Native GPS: {status}
    </div>
  );
}
