import React, { useEffect, useMemo, useState } from "react";
import { useTorneoExpress } from "../../hooks/useTorneoExpress";
import { useTorneoPublicEventoNav } from "../../hooks/useTorneoPublicDisplayNombre";
import {
  copyToClipboard,
  fetchPairsByIdsPublic,
  publicJugadoresUrl,
} from "../../services/torneoExpressService";
import { TE_PUBLIC_POLL_INTERVAL_MS } from "../../lib/torneoExpress/publicPoll";
import { PublicEventNeutralLoading } from "../../club-experience";
import { PublicTorneoExpressShell } from "./public/PublicTorneoExpressShell";
import { PublicTorneoExpressSyncFooter } from "./public/PublicTorneoExpressSyncFooter";
import {
  buildTEPublicInicioProps,
  TEPublicInicio,
  type TEPublicInicioPairItem,
} from "./public/TEPublicInicio";
import { pairSideFromRoster } from "./public/TEPublicPairIdentity";
import { fetchPairsForTournament } from "../../services/torneoExpressService";

export const VistaPublicaInicio: React.FC<{ torneoId: string }> = ({
  torneoId,
}) => {
  const {
    bundle,
    loading,
    error,
    lastRefreshedAt,
    realtimeConnected,
  } = useTorneoExpress(torneoId, {
    publicMode: true,
    realtime: true,
    pollIntervalMs: TE_PUBLIC_POLL_INTERVAL_MS,
  });
  const { displayNombre, eventoHref } = useTorneoPublicEventoNav(bundle?.torneo);
  const [copyMsg, setCopyMsg] = useState("");
  const [unassignedParejas, setUnassignedParejas] = useState<
    TEPublicInicioPairItem[]
  >([]);

  const sourceId = bundle?.torneo.source_tournament_id?.trim() || null;
  const hasGrupos = Boolean(bundle && bundle.grupos.length > 0);

  useEffect(() => {
    if (!bundle || hasGrupos || !sourceId) {
      setUnassignedParejas([]);
      return;
    }
    let cancelled = false;
    void fetchPairsForTournament(sourceId)
      .then(async (rows) => {
        if (cancelled) return;
        const enriched = await fetchPairsByIdsPublic(rows.map((r) => r.id));
        if (cancelled) return;
        const sourceRows = enriched.length > 0 ? enriched : rows;
        setUnassignedParejas(
          sourceRows.map((p, idx) => {
            const label = p.is_virtual
              ? p.virtual_label?.trim() || `Pareja ${idx + 1}`
              : [p.player1_name, p.player2_name]
                  .filter(Boolean)
                  .join(" / ") || `Pareja ${idx + 1}`;
            return {
              parejaId: p.id,
              display: label,
              side: pairSideFromRoster({
                isVirtual: p.is_virtual,
                display: label,
                player1Id: p.player1_id,
                player2Id: p.player2_id,
              }),
              indexInGroup: idx + 1,
            };
          })
        );
      })
      .catch(() => {
        if (!cancelled) setUnassignedParejas([]);
      });
    return () => {
      cancelled = true;
    };
  }, [bundle, hasGrupos, sourceId]);

  const props = useMemo(
    () => (bundle ? buildTEPublicInicioProps(bundle) : null),
    [bundle]
  );

  const copyLink = async () => {
    const ok = await copyToClipboard(publicJugadoresUrl(torneoId));
    setCopyMsg(ok ? "Enlace copiado" : "No se pudo copiar");
    window.setTimeout(() => setCopyMsg(""), 2500);
  };

  const notFound = !loading && !bundle;

  return (
    <PublicTorneoExpressShell organizadorId={bundle?.torneo.organizador_id ?? null}>
      {loading && !bundle ? (
        <PublicEventNeutralLoading message="Cargando vista para jugadores…" />
      ) : null}
      {notFound ? (
        <p className="te-public-error">{error ?? "Torneo no encontrado"}</p>
      ) : null}
      {props ? (
        <>
          <TEPublicInicio
            {...props}
            torneoNombre={displayNombre || props.torneoNombre}
            unassignedParejas={unassignedParejas}
            eventoHref={eventoHref}
            onCopyLink={copyLink}
            copyMsg={copyMsg || undefined}
          />
          <PublicTorneoExpressSyncFooter
            lastRefreshedAt={lastRefreshedAt}
            realtimeConnected={realtimeConnected}
          />
        </>
      ) : null}
    </PublicTorneoExpressShell>
  );
};
