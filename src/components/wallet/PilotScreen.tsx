import React from "react";
import PlayerWallet from "./PlayerWallet";
import ClubNetwork from "./Network";

export default function PilotScreen({ rid }: { rid?: string }) {
  return (
    <main
      className={
        rid
          ? "rid-pilot-screen rid-pilot-screen--card"
          : "rid-pilot-screen rn-reception"
      }
    >
      {rid ? <a className="rid-pilot-screen__brand" href="/">Riviera Open</a> : <a className="rn-home" href="/">← Volver al inicio</a>}
      <h1>{rid ? "Mi Riviera Card" : "Riviera Network"}</h1>
      {rid ? (
        <PlayerWallet rivieraId={rid} shortcut variant="editorial" />
      ) : (
        <ClubNetwork standalone />
      )}
    </main>
  );
}
