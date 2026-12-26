import React, { useSyncExternalStore } from "react";
import { getAppliedBranding, subscribeBranding } from "../../branding/BrandingService";
import { ClubIdentityView } from "../../club-experience/components/ClubIdentity";
import { RIVIERA_DEFAULT_MANIFEST } from "../../club-experience/manifests/riviera-default";
import "../UserHeader.css";
import "../home/dashboard/dashboard.css";
import PlayerWallet from "./PlayerWallet";
import ClubNetwork from "./Network";

function Reception() {
  const brand = useSyncExternalStore(subscribeBranding, getAppliedBranding);
  const custom = brand?.isClubBranded === true;
  return (
    <>
      <header className="user-header ro-surface-dark rn-masthead">
        <div className="user-header-content">
          <div className="user-header-main">
            <div className="user-header-logo">
              <ClubIdentityView
                variant="header"
                showTagline={false}
                manifest={custom ? brand.manifest : RIVIERA_DEFAULT_MANIFEST}
                isClubBranded={custom}
              />
            </div>
            <a className="rn-home" href="/">← Volver al inicio</a>
          </div>
        </div>
      </header>
      <main className="rid-pilot-screen rn-reception" data-custom={custom}>
        <div className="rn-reception__shell">
          <div className="ops-head">
            <h1>Riviera Network</h1>
          </div>
          <ClubNetwork standalone />
        </div>
      </main>
    </>
  );
}

export default function PilotScreen({ rid }: { rid?: string }) {
  if (!rid) return <Reception />;
  return (
    <main className="rid-pilot-screen rid-pilot-screen--card">
      <a className="rid-pilot-screen__brand" href="/">Riviera Open</a>
      <h1>Mi Riviera Privileges</h1>
      <PlayerWallet rivieraId={rid} shortcut variant="editorial" />
    </main>
  );
}
