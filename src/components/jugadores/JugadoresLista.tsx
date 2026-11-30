import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useClubExperience } from "../../club-experience";
import { navigateToAppHome } from "../../lib/appRouting";
import { useUser } from "../../contexts/UserContext";
import { supabase } from "../../lib/supabaseClient";
import { useAccountFeatures } from "../../contexts/AccountFeaturesContext";
import {
  JUGADOR_CATEGORIA_LABELS,
  JUGADOR_CATEGORIAS_ORDER,
} from "../../lib/rivieraJugadores/constants";
import {
  backfillHistorialJugadores,
} from "../../lib/rivieraJugadores/syncParticipaciones";
import {
  ensureLegacyPlayerForRivieraJugador,
  ensureLigaJugadorForRivieraJugador,
  syncLegacyPlayersFromRivieraRegistry,
} from "../../lib/rivieraJugadores/playerPoolSync";
import {
  createRivieraJugador,
  deleteRivieraJugador,
  getRivieraJugadorPrivateById,
  listRivieraJugadores,
  promoteImportedRivieraJugadores,
} from "../../lib/rivieraJugadores/rivieraJugadoresService";
import type { RivieraJugadorWithStats } from "../../lib/rivieraJugadores/types";
import type { RivieraJugadorGenero } from "../../lib/rivieraJugadores/genero";
import {
  RIVIERA_GENERO_NEW_LABEL,
  RIVIERA_GENERO_REGISTRY_TITLE,
} from "../../lib/rivieraJugadores/genero";
import { rankingPuntosJugadorLista, jugadorListaPartidosDisplay, jugadorListaPctVictoriasDisplay, prefetchOrganizerDisplayNames, resolveOrigenConcedidoOrganizadorId } from "../../lib/rivieraJugadores/grantedRankingDisplay";
import { buildPublicRankingUrl } from "./jugadoresPublicNav";
import { JugadoresGeneroTabs } from "./JugadoresGeneroTabs";
import { navigateJugadoresLista } from "./jugadoresGeneroNav";
import { JugadorAjustePuntosModal } from "./JugadorAjustePuntosModal";
import { LoadingProgressHint } from "../ui/LoadingProgressHint";
import { Button } from "../ui";
import { JugadorCard } from "./JugadorCard";
import {
  EliminarJugadorModal,
  type EliminarJugadorModalMode,
} from "./EliminarJugadorModal";
import { NuevoJugadorModal } from "./NuevoJugadorModal";
import { navigateJugadorFicha } from "./jugadoresNav";
import { AgregarJugadorExistenteModal } from "./AgregarJugadorExistenteModal";
import {
  canDeleteGlobalPlayer,
  canRemovePlayerFromCurrentClub,
  mapPlayerMembershipUiError,
  removePlayerFromCurrentClub,
} from "../../lib/rivieraJugadores/playerMembership";
import "./riviera-jugadores.css";

const JUGADORES_PAGE_SIZE = 24;

export const JugadoresLista: React.FC<{ genero?: RivieraJugadorGenero }> = ({
  genero: generoProp = "M",
}) => {
  const genero = generoProp;
  const { user } = useUser();
  const { organizadorId } = useClubExperience();
  const { permiteAjustePuntosManuales } = useAccountFeatures();
  const [jugadores, setJugadores] = useState<RivieraJugadorWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [nivelFilter, setNivelFilter] = useState("");
  const [recientes, setRecientes] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [existingModalOpen, setExistingModalOpen] = useState(false);
  const [ajusteJugador, setAjusteJugador] =
    useState<RivieraJugadorWithStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [backfilling, setBackfilling] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDeleteAction, setPendingDeleteAction] = useState<{
    jugador: RivieraJugadorWithStats;
    mode: EliminarJugadorModalMode;
  } | null>(null);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);
  const confirmingDeleteRef = useRef(false);
  const [visibleCount, setVisibleCount] = useState(JUGADORES_PAGE_SIZE);

  const load = useCallback(async () => {
    const orgId = organizadorId ?? user?.id;
    if (!orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      // Misma fuente que ranking/ficha: carrera por club (no stats locales del clon).
      // La lista solo necesita puntos/partidos/% de este club (ya vienen en el
      // join de stats de la query base) — se salta la resolución de carrera
      // global multi-club (identidad + hasta 500 participaciones por jugador)
      // que sí hace falta en la ficha individual, pero no aquí.
      const data = await listRivieraJugadores(orgId, {
        search,
        nivel: nivelFilter || undefined,
        activosRecientes: recientes,
        genero,
        skipCareerEnrich: true,
      });
      void prefetchOrganizerDisplayNames([
        orgId,
        ...data.map((j) => resolveOrigenConcedidoOrganizadorId(j)),
      ]);
      setJugadores(data);
      void syncLegacyPlayersFromRivieraRegistry(orgId).catch((e) => {
        console.warn("[jugadores-lista] sync legacy en segundo plano:", e);
      });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "No se pudo cargar el registro de jugadores."
      );
    } finally {
      setLoading(false);
    }
  }, [organizadorId, user?.id, search, nivelFilter, recientes, genero]);

  useEffect(() => {
    const t = setTimeout(load, search ? 280 : 0);
    return () => clearTimeout(t);
  }, [load, search]);

  // Reinicia la paginación solo cuando cambia lo que el usuario busca/filtra
  // (no en cada recarga incidental tras editar/eliminar un jugador).
  useEffect(() => {
    setVisibleCount(JUGADORES_PAGE_SIZE);
  }, [search, nivelFilter, recientes, genero]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    void promoteImportedRivieraJugadores(organizadorId ?? user.id).then((n) => {
      if (!cancelled && n > 0) void load();
    });
    return () => {
      cancelled = true;
    };
  }, [organizadorId, user?.id, load]);

  const pct = (j: RivieraJugadorWithStats) => jugadorListaPctVictoriasDisplay(j);

  const openDeleteJugadorModal = (j: RivieraJugadorWithStats) => {
    setDeleteModalError(null);
    setPendingDeleteAction({ jugador: j, mode: "delete" });
  };

  const openLeaveFromClubModal = (j: RivieraJugadorWithStats) => {
    const orgId = organizadorId ?? user?.id;
    if (!orgId || !canRemovePlayerFromCurrentClub(j, orgId)) return;
    setDeleteModalError(null);
    setPendingDeleteAction({ jugador: j, mode: "remove" });
  };

  const handleCloseDeleteModal = () => {
    if (confirmingDeleteRef.current) return;
    setPendingDeleteAction(null);
    setDeleteModalError(null);
  };

  const handleConfirmDeleteAction = async () => {
    if (!pendingDeleteAction || confirmingDeleteRef.current) return;
    const { jugador: j, mode } = pendingDeleteAction;

    confirmingDeleteRef.current = true;
    setDeletingId(j.id);
    setDeleteModalError(null);
    setError(null);
    try {
      if (mode === "remove") {
        const orgId = organizadorId ?? user?.id;
        if (!orgId || !canRemovePlayerFromCurrentClub(j, orgId)) {
          throw new Error("No tienes permiso para quitar este jugador de este club.");
        }
        await removePlayerFromCurrentClub(j.id);
        await syncLegacyPlayersFromRivieraRegistry(orgId);
        await load();
        setPendingDeleteAction(null);
        return;
      }

      const contextUserId = user?.id ?? null;
      const { data: authData } = await supabase.auth.getUser();
      const sessionAuthUid = authData.user?.id ?? null;
      const orgId = sessionAuthUid ?? contextUserId;
      if (!orgId || !canDeleteGlobalPlayer(j, orgId)) {
        throw new Error(
          "No tienes permiso para eliminar este jugador desde esta sesión."
        );
      }

      await deleteRivieraJugador(orgId, j.id);
      await load();
      setPendingDeleteAction(null);
    } catch (e) {
      const msg =
        mode === "remove"
          ? mapPlayerMembershipUiError(e)
          : e instanceof Error
            ? e.message
            : "No se pudo eliminar el jugador.";
      console.error("[jugadores-lista] baja/retiro failed:", e);
      setDeleteModalError(msg);
    } finally {
      confirmingDeleteRef.current = false;
      setDeletingId(null);
    }
  };

  const orgIdForPoints = organizadorId ?? user?.id ?? null;

  // Lista del registro: orden alfabético (más fácil de encontrar jugadores).
  const jugadoresOrdenados = useMemo(
    () =>
      [...jugadores].sort((a, b) =>
        a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" })
      ),
    [jugadores]
  );

  // Resumen: solo datos ya disponibles en la lista cargada, sin queries nuevas.
  const summary = useMemo(() => {
    const ACTIVITY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
    const cutoff = Date.now() - ACTIVITY_WINDOW_MS;
    const activos = jugadores.filter((j) => {
      const ultima = j.stats?.ultima_actividad;
      if (!ultima) return false;
      const t = new Date(ultima).getTime();
      return Number.isFinite(t) && t >= cutoff;
    }).length;
    return { total: jugadores.length, activos };
  }, [jugadores]);

  const handleImportHistorial = useCallback(async () => {
    if (!user?.id) return;
    setBackfilling(true);
    try {
      const [resumen, nPromoted] = await Promise.all([
        backfillHistorialJugadores(user.id),
        promoteImportedRivieraJugadores(user.id),
      ]);
      const {
        retas: nRetas,
        americanos: nAmericanos,
        ligas: nLigas,
        duelos: nDuelos,
      } = resumen;
      await load();
      const total = nRetas + nAmericanos + nLigas + nDuelos;
      const promoNote =
        nPromoted > 0
          ? ` ${nPromoted} jugador(es) activados en ranking público.`
          : "";
      alert(
        total > 0
          ? `Historial actualizado: ${nRetas} reta(s), ${nAmericanos} americano(s), ${nLigas} jornada(s) de liga, ${nDuelos} duelo(s). Se recalculó el rating de partidos ya cerrados.${promoNote}`
          : nPromoted > 0
            ? `${nPromoted} jugador(es) activados en ranking público.`
            : "No hay eventos cerrados para importar."
      );
    } catch (e) {
      alert(
        e instanceof Error ? e.message : "No se pudo actualizar el historial"
      );
    } finally {
      setBackfilling(false);
    }
  }, [user?.id, load]);

  const renderSecondaryActions = () => (
    <div className="rj-page__secondary-actions" aria-label="Acciones del registro">
      {user?.id ? (
        <Button
          as="a"
          variant="ghost"
          size="sm"
          href={buildPublicRankingUrl(user.id, genero)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Ranking {genero === "F" ? "femenil" : "varonil"}
        </Button>
      ) : null}
      {user?.id ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          loading={backfilling}
          title="Importa historial y recalcula rating de retas, americanos, ligas y duelos finalizados"
          onClick={() => void handleImportHistorial()}
        >
          {backfilling ? "Importando…" : "Importar historial"}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setExistingModalOpen(true)}
      >
        Agregar jugador existente
      </Button>
    </div>
  );

  return (
    <div className="rj-page">
      <div className="rj-page__inner">
        <Button type="button" variant="ghost" size="sm" onClick={() => navigateToAppHome()}>
          ← Volver al inicio
        </Button>
        <div className="rj-page__top">
          <div>
            <h1 className="rj-page__title">Registro de jugadores</h1>
            <p className="rj-page__sub">
              Administra perfiles, categorías y actividad de tus jugadores.
            </p>
          </div>
          <div className="rj-page__top-actions">
            {renderSecondaryActions()}
            <Button type="button" variant="primary" size="sm" onClick={() => setModalOpen(true)}>
              + {RIVIERA_GENERO_NEW_LABEL[genero]}
            </Button>
          </div>
        </div>

        <div className="rj-page__subbar">
          <JugadoresGeneroTabs
            genero={genero}
            onChange={(g) => navigateJugadoresLista(g)}
          />
          {!loading && !error && summary.total > 0 && (
            <p className="rj-summary">
              {summary.total} jugador{summary.total === 1 ? "" : "es"} ·{" "}
              {summary.activos} activo{summary.activos === 1 ? "" : "s"}{" "}
              recientemente
            </p>
          )}
        </div>

        <div className="rj-filters">
          <input
            className="rj-search"
            type="search"
            placeholder="Buscar por nombre o Riviera ID"
            aria-label="Buscar por nombre o Riviera ID"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="riviera-input rj-cat-select"
            value={nivelFilter}
            onChange={(e) => setNivelFilter(e.target.value)}
            aria-label="Filtrar por categoría"
          >
            <option value="">Todas las categorías</option>
            {JUGADOR_CATEGORIAS_ORDER.map((n) => (
              <option key={n} value={n}>
                {JUGADOR_CATEGORIA_LABELS[n]}
              </option>
            ))}
          </select>
          <label className="rj-checkbox-pill">
            <input
              type="checkbox"
              checked={recientes}
              onChange={(e) => setRecientes(e.target.checked)}
            />
            Actividad reciente
          </label>
        </div>

        {error && (
          <p className="rj-error" role="alert">
            {error}
          </p>
        )}
        {loading && !error && (
          <LoadingProgressHint
            active
            label="Cargando jugadores"
            className="rj-loading-hint"
          />
        )}
        {!loading && !error && jugadores.length === 0 && (
          <p className="rj-empty">
            {search.trim()
              ? `No encontramos jugadores para «${search.trim()}».`
              : `Aún no hay ${RIVIERA_GENERO_REGISTRY_TITLE[genero]} en el registro. Crea el primero o ejecuta la migración desde players/liga.`}
          </p>
        )}

        {jugadoresOrdenados.length > 0 && (
          <div className="rj-directory">
            <div className="rj-dir__head" aria-hidden="true">
              <span>Jugador</span>
              <span>Categoría</span>
              <span className="rj-dir__col-num">Puntos</span>
              <span className="rj-dir__col-num">Partidos</span>
              <span className="rj-dir__col-num">Victorias</span>
              <span className="rj-dir__col-actions">Acciones</span>
            </div>

            <div className="rj-dir__rows" role="list">
              {jugadoresOrdenados.slice(0, visibleCount).map((j) => {
                const puntos = rankingPuntosJugadorLista(j, orgIdForPoints);
                const orgId = organizadorId ?? user?.id;
                const canRemove = canRemovePlayerFromCurrentClub(j, orgId);
                const canDelete = canDeleteGlobalPlayer(j, orgId);
                return (
                  <div key={j.id} role="listitem" className="rj-dir__item">
                    <JugadorCard
                      jugador={j}
                      puntos={puntos}
                      partidosCount={jugadorListaPartidosDisplay(j)}
                      pctLabel={pct(j)}
                      showEditar={Boolean(canDelete && !canRemove)}
                      showAjustePuntos={Boolean(
                        canDelete && !canRemove && permiteAjustePuntosManuales
                      )}
                      canRemove={canRemove}
                      canDelete={canDelete}
                      deleting={deletingId === j.id}
                      onAjustePuntos={() => setAjusteJugador(j)}
                      onRemoveFromClub={() => openLeaveFromClubModal(j)}
                      onDelete={() => openDeleteJugadorModal(j)}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {!loading && !error && jugadoresOrdenados.length > visibleCount && (
          <div className="rj-load-more">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setVisibleCount((v) => v + JUGADORES_PAGE_SIZE)}
            >
              Cargar más ({jugadoresOrdenados.length - visibleCount} restantes)
            </Button>
          </div>
        )}
      </div>

      <AgregarJugadorExistenteModal
        open={existingModalOpen}
        onClose={() => setExistingModalOpen(false)}
        onAdded={async (membership) => {
          if (!user?.id) return;
          const localRow = await getRivieraJugadorPrivateById(
            membership.localJugadorId
          );
          if (localRow) {
            const local = localRow as RivieraJugadorWithStats;
            try {
              await Promise.all([
                ensureLegacyPlayerForRivieraJugador(user.id, local),
                ensureLigaJugadorForRivieraJugador(user.id, local),
              ]);
            } catch (e) {
              console.warn("[jugadores] ensure legacy fail-closed:", e);
            }
          }
          await syncLegacyPlayersFromRivieraRegistry(user.id);
          await load();
        }}
      />

      <NuevoJugadorModal
        open={modalOpen}
        genero={genero}
        onClose={() => setModalOpen(false)}
        onSubmit={async (data) => {
          if (!user?.id) return;
          const created = await createRivieraJugador(user.id, data);
          try {
            await Promise.all([
              ensureLegacyPlayerForRivieraJugador(user.id, created),
              ensureLigaJugadorForRivieraJugador(user.id, created),
            ]);
          } catch (e) {
            console.warn("[jugadores] ensure legacy fail-closed:", e);
          }
          setModalOpen(false);
          await load();
          navigateJugadorFicha(created.slug, { welcomePhoto: true });
        }}
      />

      {user?.id && (
        <JugadorAjustePuntosModal
          open={ajusteJugador !== null}
          jugador={ajusteJugador}
          organizadorId={user.id}
          onClose={() => setAjusteJugador(null)}
          onSaved={load}
        />
      )}

      <EliminarJugadorModal
        open={pendingDeleteAction !== null}
        mode={pendingDeleteAction?.mode ?? "delete"}
        jugadorNombre={pendingDeleteAction?.jugador.nombre ?? ""}
        clubNombre={
          (
            user?.user_metadata as
              | { name?: string; full_name?: string }
              | undefined
          )?.name?.trim() ||
          (
            user?.user_metadata as
              | { name?: string; full_name?: string }
              | undefined
          )?.full_name?.trim() ||
          "este club"
        }
        submitting={
          pendingDeleteAction !== null &&
          deletingId === pendingDeleteAction.jugador.id
        }
        error={deleteModalError}
        onCancel={handleCloseDeleteModal}
        onConfirm={() => void handleConfirmDeleteAction()}
      />
    </div>
  );
};
