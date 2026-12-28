import React, { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { request, walletError } from "./client";

type Ticket = { qr: string; deadline: number };
export function VisitQr({ rid, refresh }: { rid: string; refresh: () => void }) {
  const [ticket, set] = useState<Ticket>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const generation = useRef(0);
  const ticketPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const counter = generation;
    function clear() {
      counter.current++;
      set(undefined);
      wait(false);
    }
    document.addEventListener("visibilitychange", clear);
    window.addEventListener("pagehide", clear);
    return () => {
      counter.current++;
      document.removeEventListener("visibilitychange", clear);
      window.removeEventListener("pagehide", clear);
    };
  }, []);
  useEffect(() => {
    if (!ticket) return;
    ticketPanel.current?.scrollIntoView?.({ block: "center" });
    const timer = setTimeout(() => {
      set(undefined);
      fail("El QR venció.");
    }, ticket.deadline - Date.now());
    return () => clearTimeout(timer);
  }, [ticket]);
  async function toggle() {
    if (ticket) {
      set(undefined);
      refresh();
      return;
    }
    const current = ++generation.current;
    wait(true);
    fail("");
    try {
      const result = await request<Ticket>({ action: "refreshQr", rivieraId: rid });
      if (generation.current !== current) return;
      if (!result.qr || !(result.deadline > Date.now())) throw Error("Vuelve a solicitar tu QR.");
      set(result);
    } catch (e) {
      if (generation.current === current) fail(walletError(e));
    } finally {
      if (generation.current === current) wait(false);
    }
  }
  return (
    <div ref={ticketPanel} className="rc-ticket">
      {ticket && (
        <div className="rc-ticket__frame">
          <QRCodeSVG
            title="QR temporal de check-in"
            value={ticket.qr}
            marginSize={4}
            size={196}
          />
          <small className="rc-ticket__caption">QR temporal · 90 s</small>
        </div>
      )}
      {error && <small role="alert">{error}</small>}
      <button
        type="button"
        className="rc-ticket__btn"
        disabled={busy}
        onClick={toggle}
      >
        {ticket ? "Ocultar QR" : busy ? "Generando…" : "Mostrar mi QR"}
      </button>
    </div>
  );
}
