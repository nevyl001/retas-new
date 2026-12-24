import React, { useSyncExternalStore } from "react";
import { getAppliedBranding, subscribeBranding } from "../../branding/BrandingService";
import { RIVIERA_CO_BRAND_ATTRIBUTION, RIVIERA_PRODUCT_NAME } from "../../club-experience/motherBrand";
import PlayerWallet from "./PlayerWallet";
import ClubNetwork from "./Network";

function Reception() {
  const brand = useSyncExternalStore(subscribeBranding, getAppliedBranding);
  const custom = brand?.isClubBranded === true;
  return (
    <main className="rid-pilot-screen rn-reception" data-custom={custom}>
      <header className="rn-masthead">
        <div className="rn-identity">
          {custom && brand.logoUrl && (
            <img src={brand.logoUrl} alt={brand.manifest.displayName} />
          )}
          <strong>{custom ? RIVIERA_CO_BRAND_ATTRIBUTION : RIVIERA_PRODUCT_NAME}</strong>
        </div>
        <a className="rn-home" href="/">← Volver al inicio</a>
      </header>
      <h1>Riviera Network</h1>
      <ClubNetwork standalone />
    </main>
  );
}

export default function PilotScreen({ rid }: { rid?: string }) {
  if (!rid) return <Reception />;
  return (
    <main className="rid-pilot-screen rid-pilot-screen--card">
      <a className="rid-pilot-screen__brand" href="/">Riviera Open</a>
      <h1>Mi Riviera Card</h1>
      <PlayerWallet rivieraId={rid} shortcut variant="editorial" />
    </main>
  );
}
