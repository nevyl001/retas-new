import React, { useState } from "react";
import { useUser } from "../../contexts/UserContext";
import { useTorneoExpress } from "../../hooks/useTorneoExpress";
import { useTorneoPublicEventoNav } from "../../hooks/useTorneoPublicDisplayNombre";
import { copyToClipboard, publicGeneralUrl } from "../../services/torneoExpressService";
import { buildSharePublicOgUrlFromPlayUrl } from "../../lib/retaAbierta/shareOgUrl";
import { useTorneoExpressOgMeta } from "../../lib/torneoExpress/syncPublicOgMeta";
import { PublicStandingsSection } from "./public/PublicStandingsSection";
import { PublicTorneoExpressHeader } from "./public/PublicTorneoExpressHeader";
import { PublicTorneoExpressShell } from "./public/PublicTorneoExpressShell";
import { PublicTorneoExpressSyncFooter } from "./public/PublicTorneoExpressSyncFooter";
import { TePublicBannerHero } from "./public/TePublicBannerHero";
import { PublicEventNeutralLoading } from "../../club-experience";
import { TE_PUBLIC_POLL_INTERVAL_MS } from "../../lib/torneoExpress/publicPoll";
import { Button } from "../ui";
import {
  getTorneoExpressGeneralBack,
  navigateTorneoExpress,
} from "./torneoExpressNav";

export const VistaPublicaGeneral: React.FC<{ torneoId: string }> = ({ torneoId }) => {
  const { user } = useUser();
  const { bundle, loading, error, standingsGeneral, lastRefreshedAt, realtimeConnected } =
    useTorneoExpress(torneoId, {
      publicMode: true,
      realtime: true,
      pollIntervalMs: TE_PUBLIC_POLL_INTERVAL_MS,
    });
  const { displayNombre, eventoHref } = useTorneoPublicEventoNav(bundle?.torneo);
  const [copyMsg, setCopyMsg] = useState("");
  const generalNombre = displayNombre || bundle?.torneo.nombre || "";
  const generalCat = bundle?.torneo.categoria?.trim() || "";

  useTorneoExpressOgMeta({
    torneoNombre: generalNombre,
    categoria: generalCat,
    gruposCount: bundle?.grupos.length ?? 0,
    parejasCount: standingsGeneral.length,
    bannerUrl: bundle?.torneo.banner_url ?? null,
    enabled: Boolean(bundle && generalNombre),
  });

  const goBack = () => {
    navigateTorneoExpress(getTorneoExpressGeneralBack(torneoId));
  };

  const copyLink = async () => {
    const play = publicGeneralUrl(torneoId);
    const ok = await copyToClipboard(
      buildSharePublicOgUrlFromPlayUrl(play) || play
    );
    setCopyMsg(ok ? "Enlace copiado" : "No se pudo copiar");
    setTimeout(() => setCopyMsg(""), 2500);
  };

  const notFound = !loading && !bundle;

  return (
    <PublicTorneoExpressShell
      organizadorId={bundle?.torneo.organizador_id ?? null}
    >
      {loading && !bundle ? (
        <PublicEventNeutralLoading message="Cargando tabla general…" />
      ) : null}
      {notFound ? (
        <p className="te-public-error">{error ?? "Torneo no encontrado"}</p>
      ) : null}
      {bundle ? (
        <div className="te-public-general">
          {!eventoHref ? (
            <TePublicBannerHero
              bannerUrl={bundle.torneo.banner_url ?? null}
              bannerFit={bundle.torneo.banner_fit ?? null}
              bannerPositionY={bundle.torneo.banner_position_y ?? 50}
              title={displayNombre || bundle.torneo.nombre}
            />
          ) : null}
          <PublicTorneoExpressHeader
            torneoNombre={displayNombre || bundle.torneo.nombre}
            categoria={bundle.torneo.categoria}
            subtitle="Tabla general · todos los grupos"
            onCopyLink={copyLink}
            copyMsg={copyMsg || undefined}
            backHref={eventoHref}
            extraActions={
              user ? (
                <Button type="button" variant="back" size="sm" onClick={goBack}>
                  ← Regresar
                </Button>
              ) : null
            }
          />

          <PublicStandingsSection
            rows={standingsGeneral}
            showGrupoColumn
            title="Tabla general"
            clasificacionModo={bundle.clasificacion_modo}
          />

          <PublicTorneoExpressSyncFooter
            lastRefreshedAt={lastRefreshedAt}
            realtimeConnected={realtimeConnected}
          />
        </div>
      ) : null}
    </PublicTorneoExpressShell>
  );
};
