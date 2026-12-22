import React from "react";
import PlayerWallet from "./PlayerWallet";
import ClubNetwork from "./Network";

export default function PilotScreen({ rid }: { rid?: string }) {
  return (
    <main
      className={rid ? "rid-pilot-screen" : "rid-pilot-screen rn-reception"}
    >
      <a href="/">Riviera Open</a>
      <h1>{rid ? "Mi Riviera Card" : "Riviera Network"}</h1>
      {rid ? (
        <PlayerWallet rivieraId={rid} shortcut />
      ) : (
        <ClubNetwork standalone />
      )}
    </main>
  );
}
