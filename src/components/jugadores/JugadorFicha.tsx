import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useClubExperience } from "../../club-experience";
import { useUser } from "../../contexts/UserContext";
import { supabase } from "../../lib/supabaseClient";
import {
  EN_CANCHA_LABELS,
  EN_CANCHA_ORDER,
  JUGADOR_CATEGORIA_LABELS,
  JUGADOR_CATEGORIAS_ORDER,
  MANO_DOMINANTE_LABELS,
} from "../../lib/rivieraJugadores/constants";
import { JugadorPerfilMeta } from "./JugadorPerfilMeta";
import { computePublicProfileStats } from "../../lib/rivieraJugadores/historialDisplay";
import { getAdminPlayerProfileData } from "../../lib/rivieraJugadores/getAdminPlayerProfileData";
import {
  canDeleteGlobalPlayer,
  canRemovePlayerFromCurrentClub,
  mapPlayerMembershipUiError,
  removePlayerFromCurrentClub,
} from "../../lib/rivieraJugadores/playerMembership";
import { syncLegacyPlayersFromRivieraRegistry } from "../../lib/rivieraJugadores/playerPoolSync";
import {
  deleteParticipacionJugador,
  deleteRivieraJugador,
  getRivieraJugadorBySlug,
  updateRivieraJugador,
} from "../../lib/rivieraJugadores/rivieraJugadoresService";
import { uploadJugadorAvatarCroppedFile } from "../../lib/rivieraJugadores/uploadAvatar";
import { JugadorAvatarCropModal } from "./JugadorAvatarCropModal";
import { JugadorAvatarPhotoWelcomeModal } from "./JugadorAvatarPhotoWelcomeModal";
import {
  EliminarJugadorModal,
  type EliminarJugadorModalMode,
} from "./EliminarJugadorModal";
import "./jugador-avatar-crop.css";
import type {
  EnCancha,
  JugadorParticipacion,
  ManoDominante,
  RatingHistorialEntry,
  RivieraJugadorCategoria,
  RivieraJugadorWithStats,
} from "../../lib/rivieraJugadores/types";
import { PAISES_RIVIERA, paisSelectLabel } from "../../lib/rivieraJugadores/paises";
import {
  RIVIERA_GENERO_LABELS,
  RIVIERA_GENERO_ORDER,
  normalizeRivieraGenero,
  type RivieraJugadorGenero,
} from "../../lib/rivieraJugadores/genero";
import { navigateToAppHome } from "../../lib/appRouting";
import { buildPublicJugadorPath, buildPublicRankingUrl } from "./jugadoresPublicNav";
import { JugadorAvatar } from "./JugadorAvatar";
import { JugadorPaisBadge } from "./JugadorPaisBadge";
import { JugadorCategoriaBadge } from "./JugadorCategoriaBadge";
import { RivieraIdShareBlock } from "./RivieraIdShareBlock";
import { JugadorHistorialList } from "./JugadorHistorialList";
import { RatingNivel } from "./RatingNivel";
import { JugadorRewardsPanel } from "./JugadorRewardsPanel";
import { navigateJugadorFicha, navigateJugadores } from "./jugadoresNav";
import { Button, Input } from "../ui";
import "./riviera-jugadores.css";

interface JugadorFichaProps {
  slug: string;
}

export const JugadorFicha: React.FC<JugadorFichaProps> = ({ slug }) => {
  const { user } = useUser();
  const { organizadorId } = useClubExperience();
  const activeOrgId = organizadorId ?? user?.id ?? null;
  const [jugador, setJugador] = useState<RivieraJugadorWithStats | null>(null);
  const [tab, setTab] = useState<"historial" | "stats">("historial");
  const [historial, setHistorial] = useState<JugadorParticipacion[]>([]);
  const [historialRating, setHistorialRating] = useState<RatingHistorialEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editOpen, setEditOpen] = useState(
    () => new URLSearchParams(window.location.search).get("edit") === "1"
  );
  const [nombre, setNombre] = useState("");
  const [categoria, setCategoria] = useState<RivieraJugadorCategoria>("open");
  const [genero, setGenero] = useState<RivieraJugadorGenero>("M");
  const [edad, setEdad] = useState("");
  const [mano, setMano] = useState<ManoDominante | "">("");
  const [enCancha, setEnCancha] = useState<EnCancha | "">("");
  const [paisCodigo, setPaisCodigo] = useState("");
  const [telefono, setTelefono] = useState("");
  const [email, setEmail] = useState("");
  const [instagram, setInstagram] = useState("");
  const [facebook, setFacebook] = useState("");
  const [tiktok, setTiktok] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [deleteModalMode, setDeleteModalMode] =
    useState<EliminarJugadorModalMode | null>(null);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);
  const confirmingDeleteRef = useRef(false);
  const [deletingHistId, setDeletingHistId] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [welcomePhotoOpen, setWelcomePhotoOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!activeOrgId) return;
    setLoading(true);
    try {
      const j = await getRivieraJugadorBySlug(activeOrgId, slug);
      setJugador(j);
      if (j) {
        setNombre(j.nombre);
        setCategoria(j.categoria);
        setGenero(normalizeRivieraGenero(j.genero) ?? "M");
        setEdad(j.edad != null ? String(j.edad) : "");
        setMano(j.mano_dominante ?? "");
        setEnCancha(j.en_cancha ?? "");
        setPaisCodigo(j.pais_codigo ?? "");
        setTelefono(j.telefono ?? j.whatsapp ?? "");
        setEmail(j.email ?? "");
        setInstagram(j.instagram_url ?? "");
        setFacebook(j.facebook_url ?? "");
        setTiktok(j.tiktok_url ?? "");

        const profile = await getAdminPlayerProfileData({
          organizadorId: activeOrgId,
          slug,
          localJugador: j,
        });
        if (profile) {
          setHistorial(profile.historialGlobal);
          setHistorialRating(profile.historialRating);
          setJugador(profile.jugador);
          setGenero(normalizeRivieraGenero(profile.jugador.genero) ?? "M");
        }
      }
    } catch (e) {
      console.warn("[JugadorFicha] load:", e);
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, slug]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveProfile = async () => {
    if (!jugador) return;
    const nombreTrim = nombre.trim();
    if (!nombreTrim) {
      alert("Escribe el nombre del jugador.");
      return;
    }
    setSaving(true);
    try {
      const edadNum = edad.trim() ? Number(edad) : null;
      const updated = await updateRivieraJugador(jugador.id, {
        nombre: nombreTrim,
        categoria,
        genero,
        edad:
          edadNum != null && !Number.isNaN(edadNum) && edadNum >= 5 && edadNum <= 99
            ? edadNum
            : null,
        mano_dominante: mano || null,
        en_cancha: enCancha || null,
        pais_codigo: paisCodigo || null,
        telefono: telefono.trim() || null,
        email: email.trim() || null,
        instagram_url: instagram.trim() || null,
        facebook_url: facebook.trim() || null,
        tiktok_url: tiktok.trim() || null,
      });
      setJugador({ ...jugador, ...updated, stats: jugador.stats });
      setNombre(updated.nombre);
      setCategoria(updated.categoria);
      setGenero(normalizeRivieraGenero(updated.genero) ?? genero);
      setEditOpen(false);
      if (updated.slug !== jugador.slug) {
        navigateJugadorFicha(updated.slug);
      } else {
        await load();
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteParticipacion = async (
    participacionId: string,
    eventoNombre: string
  ) => {
    if (!user?.id || !jugador) return;
    const ok = window.confirm(
      `¿Eliminar «${eventoNombre}» del historial?\n\nSe borrará de la base de datos, se restarán sus puntos de ranking y se recalcularán victorias y efectividad.`
    );
    if (!ok) return;
    setDeletingHistId(participacionId);
    try {
      await deleteParticipacionJugador(
        user.id,
        jugador.id,
        participacionId
      );
      const profile = await getAdminPlayerProfileData({
        organizadorId: user.id,
        slug: jugador.slug,
        localJugador: jugador,
      });
      if (profile) {
        setHistorial(profile.historialGlobal);
        setHistorialRating(profile.historialRating);
        setJugador(profile.jugador);
      }
    } catch (e) {
      alert(
        e instanceof Error ? e.message : "No se pudo eliminar el registro"
      );
    } finally {
      setDeletingHistId(null);
    }
  };

  const openDeleteModal = () => {
    setDeleteModalError(null);
    setDeleteModalMode("delete");
  };

  const openLeaveModal = () => {
    setDeleteModalError(null);
    setDeleteModalMode("remove");
  };

  const handleConfirmDeleteOrLeave = async () => {
    if (!jugador || !deleteModalMode || confirmingDeleteRef.current) return;
    confirmingDeleteRef.current = true;
    setDeleteModalError(null);

    if (deleteModalMode === "remove") {
      if (!activeOrgId || !canRemovePlayerFromCurrentClub(jugador, activeOrgId)) {
        confirmingDeleteRef.current = false;
        setDeleteModalError(
          "No tienes permiso para quitar este jugador de este club."
        );
        return;
      }
      setLeaving(true);
      try {
        await removePlayerFromCurrentClub(jugador.id);
        await syncLegacyPlayersFromRivieraRegistry(activeOrgId);
        setDeleteModalMode(null);
        navigateJugadores();
      } catch (e) {
        console.error("[jugador-ficha] removePlayerFromCurrentClub failed:", e);
        setDeleteModalError(mapPlayerMembershipUiError(e));
      } finally {
        confirmingDeleteRef.current = false;
        setLeaving(false);
      }
      return;
    }

    const { data: authData } = await supabase.auth.getUser();
    const sessionAuthUid = authData.user?.id ?? null;
    const orgId = sessionAuthUid ?? activeOrgId;
    if (!orgId || !canDeleteGlobalPlayer(jugador, orgId)) {
      confirmingDeleteRef.current = false;
      setDeleteModalError(
        "No tienes permiso para eliminar este jugador desde esta sesión."
      );
      return;
    }
    setDeleting(true);
    try {
      await deleteRivieraJugador(orgId, jugador.id);
      setDeleteModalMode(null);
      navigateJugadores();
    } catch (e) {
      const msg =
        e instanceof Error ? e.message : "No se pudo eliminar el jugador.";
      console.error("[jugador-ficha] deleteRivieraJugador failed:", e);
      setDeleteModalError(msg);
    } finally {
      confirmingDeleteRef.current = false;
      setDeleting(false);
    }
  };

  const clearWelcomePhotoParam = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("welcomePhoto")) return;
    params.delete("welcomePhoto");
    const qs = params.toString();
    const next = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
    window.history.replaceState(null, "", next);
  }, []);

  const openCropForFile = useCallback((file: File) => {
    setCropFile(file);
    setCropOpen(true);
  }, []);

  const handleCroppedPhoto = async (file: File) => {
    if (!user?.id || !jugador) return;
    setUploading(true);
    try {
      const url = await uploadJugadorAvatarCroppedFile(
        user.id,
        jugador.id,
        file
      );
      const updated = await updateRivieraJugador(jugador.id, { foto_url: url });
      setJugador({ ...jugador, ...updated, stats: jugador.stats });
      setWelcomePhotoOpen(false);
      clearWelcomePhotoParam();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Error al subir foto");
    } finally {
      setUploading(false);
      setCropFile(null);
      setCropOpen(false);
    }
  };

  useEffect(() => {
    if (loading || !jugador || !activeOrgId) return;
    const readOnly = canRemovePlayerFromCurrentClub(jugador, activeOrgId);
    const wantsWelcome =
      new URLSearchParams(window.location.search).get("welcomePhoto") === "1";
    if (wantsWelcome && !jugador.foto_url?.trim() && !readOnly) {
      setWelcomePhotoOpen(true);
    }
  }, [loading, jugador, activeOrgId]);

  const histStats = useMemo(
    () => computePublicProfileStats(historial),
    [historial]
  );
  const partidosDecididos =
    histStats.partidosGanados + histStats.partidosPerdidos;

  if (loading) {
    return (
      <div className="rj-page">
        <div className="rj-page__inner">
          <p className="rj-empty">Cargando ficha…</p>
        </div>
      </div>
    );
  }

  if (!jugador) {
    return (
      <div className="rj-page">
        <div className="rj-page__inner">
          <Button type="button" variant="ghost" size="sm" onClick={() => navigateJugadores()}>
            ← Jugadores
          </Button>
          <p className="rj-empty">Jugador no encontrado.</p>
        </div>
      </div>
    );
  }

  const s = jugador.stats;
  const canRemove = canRemovePlayerFromCurrentClub(jugador, activeOrgId);
  const canDelete = canDeleteGlobalPlayer(jugador, activeOrgId);
  const isGrantedReadOnly = canRemove;
  const retasCount = histStats.retasClasicas;
  const torneosCount = histStats.torneosExpress;
  const ligasCount = histStats.ligas;
  const americanosCount = histStats.americanos;
  const maxModalidad = Math.max(
    1,
    retasCount,
    torneosCount,
    ligasCount,
    americanosCount
  );

  return (
    <div className="rj-page">
      <div className="rj-page__inner">
        <nav className="rj-ficha-nav" aria-label="Navegación">
          <Button type="button" variant="ghost" size="sm" onClick={() => navigateJugadores()}>
            ← Jugadores
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => navigateToAppHome()}>
            Inicio
          </Button>
        </nav>

        {!isGrantedReadOnly && !jugador.foto_url?.trim() ? (
          <div className="rj-ficha-photo-cta" role="status">
            <p className="rj-ficha-photo-cta__text">
              Agrega tu foto para verte en los resultados publicados.
            </p>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
            >
              Subir foto
            </Button>
          </div>
        ) : null}

        <header className="rj-ficha-header">
          <div className="rj-ficha-header__avatar-wrap">
            <JugadorAvatar fotoUrl={jugador.foto_url} nombre={jugador.nombre} size="lg" />
            {!isGrantedReadOnly ? (
              <>
                <button
                  type="button"
                  className="rj-ficha-header__upload"
                  title="Cambiar foto"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                >
                  {uploading ? "…" : "📷"}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) openCropForFile(f);
                    e.target.value = "";
                  }}
                />
              </>
            ) : null}
          </div>
          <div className="rj-ficha-header__identity">
            <div className="rj-ficha-header__name-row">
              <h1 className="rj-ficha-header__name">{jugador.nombre}</h1>
              <JugadorPaisBadge codigo={jugador.pais_codigo} size="md" />
              {isGrantedReadOnly ? (
                <span
                  className="rj-ficha-cedido-badge"
                  title="Jugador vinculado desde otro club — solo puedes quitarlo de tu lista local. Su carrera global no se modifica."
                >
                  Cedido
                </span>
              ) : null}
            </div>
            <div className="rj-ficha-header__meta-row">
              <JugadorCategoriaBadge categoria={jugador.categoria} />
              <RivieraIdShareBlock jugador={jugador} variant="private" />
              <JugadorPerfilMeta jugador={jugador} variant="inline" />
            </div>
            {jugador.club && <p className="rj-ficha-header__club">{jugador.club}</p>}
            {isGrantedReadOnly ? (
              <p className="rj-ficha-header__cedido-hint" role="status">
                Vinculado desde otro club · su carrera global no se modifica.
              </p>
            ) : null}
            {(jugador.telefono || jugador.email) && (
              <div className="rj-ficha-contacto-privado">
                <span className="rj-ficha-contacto-privado__lbl">Solo organizador</span>
                {jugador.telefono && (
                  <p className="rj-page__sub">
                    Tel: <a href={`tel:${jugador.telefono}`}>{jugador.telefono}</a>
                  </p>
                )}
                {jugador.email && !jugador.email.endsWith("@padel.local") && (
                  <p className="rj-page__sub">
                    Email: <a href={`mailto:${jugador.email}`}>{jugador.email}</a>
                  </p>
                )}
              </div>
            )}
          </div>
        </header>

        <div className="rj-ficha-actions">
          {!isGrantedReadOnly && canDelete ? (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditOpen((v) => !v)}>
                {editOpen ? "Cerrar edición" : "Editar perfil"}
              </Button>
              {activeOrgId ? (
                <Button
                  as="a"
                  variant="ghost"
                  size="sm"
                  href={buildPublicJugadorPath(jugador.slug, activeOrgId)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Ver perfil público
                </Button>
              ) : null}
            </>
          ) : null}
          {canRemove ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={leaving}
              onClick={openLeaveModal}
            >
              {leaving ? "Quitando…" : "Quitar de este club"}
            </Button>
          ) : null}
          {!isGrantedReadOnly && canDelete ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={deleting}
              onClick={openDeleteModal}
            >
              {deleting ? "Eliminando…" : "Eliminar jugador"}
            </Button>
          ) : null}
        </div>

        {!isGrantedReadOnly && canDelete && editOpen && (
          <section className="rj-edit-panel">
            <h2 className="rj-edit-panel__title">Datos del jugador</h2>
            <Input
              id="rj-nombre"
              label="Nombre"
              type="text"
              autoComplete="name"
              placeholder="Nombre del jugador"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
            />
            <div className="riviera-field">
              <label className="riviera-label" htmlFor="rj-cat">Categoría</label>
              <select
                id="rj-cat"
                className="riviera-input"
                value={categoria}
                onChange={(e) =>
                  setCategoria(e.target.value as RivieraJugadorCategoria)
                }
              >
                {JUGADOR_CATEGORIAS_ORDER.map((c) => (
                  <option key={c} value={c}>
                    {JUGADOR_CATEGORIA_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
            <div className="riviera-field">
              <label className="riviera-label" htmlFor="rj-rama">Rama</label>
              <select
                id="rj-rama"
                className="riviera-input"
                value={genero}
                onChange={(e) =>
                  setGenero(e.target.value === "F" ? "F" : "M")
                }
              >
                {RIVIERA_GENERO_ORDER.map((g) => (
                  <option key={g} value={g}>
                    {RIVIERA_GENERO_LABELS[g]}
                  </option>
                ))}
              </select>
            </div>
            <div className="riviera-field">
              <label className="riviera-label" htmlFor="rj-pais">País / bandera</label>
              <select
                id="rj-pais"
                className="riviera-input"
                value={paisCodigo}
                onChange={(e) => setPaisCodigo(e.target.value)}
              >
                <option value="">— Sin especificar —</option>
                {PAISES_RIVIERA.map((p) => (
                  <option key={p.codigo} value={p.codigo}>
                    {paisSelectLabel(p)}
                  </option>
                ))}
              </select>
            </div>
            <div className="rj-edit-grid">
              <Input
                id="rj-edad"
                label="Edad"
                type="number"
                min={5}
                max={99}
                placeholder="Ej. 28"
                value={edad}
                onChange={(e) => setEdad(e.target.value)}
              />
              <div className="riviera-field">
                <label className="riviera-label" htmlFor="rj-mano">Mano dominante</label>
                <select
                  id="rj-mano"
                  className="riviera-input"
                  value={mano}
                  onChange={(e) => setMano(e.target.value as ManoDominante | "")}
                >
                  <option value="">—</option>
                  {(Object.keys(MANO_DOMINANTE_LABELS) as ManoDominante[]).map(
                    (m) => (
                      <option key={m} value={m}>
                        {MANO_DOMINANTE_LABELS[m]}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div className="riviera-field">
                <label className="riviera-label" htmlFor="rj-cancha">En la cancha</label>
                <select
                  id="rj-cancha"
                  className="riviera-input"
                  value={enCancha}
                  onChange={(e) => setEnCancha(e.target.value as EnCancha | "")}
                >
                  <option value="">—</option>
                  {EN_CANCHA_ORDER.map((c) => (
                    <option key={c} value={c}>
                      {EN_CANCHA_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="rj-edit-section-label">Contacto (privado — no aparece al público)</p>
            <div className="rj-edit-grid">
              <Input
                id="rj-tel"
                label="Teléfono"
                type="tel"
                placeholder="+52 …"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
              />
              <Input
                id="rj-email"
                label="Email"
                type="email"
                placeholder="correo@ejemplo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <p className="rj-edit-section-label">Redes sociales (públicas en el perfil)</p>
            <Input
              id="rj-ig"
              label="Instagram (URL)"
              type="url"
              placeholder="https://instagram.com/..."
              value={instagram}
              onChange={(e) => setInstagram(e.target.value)}
            />
            <Input
              id="rj-fb"
              label="Facebook (URL)"
              type="url"
              placeholder="https://facebook.com/..."
              value={facebook}
              onChange={(e) => setFacebook(e.target.value)}
            />
            <Input
              id="rj-tt"
              label="TikTok (URL)"
              type="url"
              placeholder="https://tiktok.com/@..."
              value={tiktok}
              onChange={(e) => setTiktok(e.target.value)}
            />
            <div className="rj-edit-panel__actions">
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={saving}
                onClick={() => void handleSaveProfile()}
              >
                {saving ? "Guardando…" : "Guardar cambios"}
              </Button>
              {user?.id && (
                <p className="rj-page__sub">
                  Ranking:{" "}
                  <a
                    href={buildPublicRankingUrl(
                      user.id,
                      jugador.genero ?? "M"
                    )}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {buildPublicRankingUrl(user.id, jugador.genero ?? "M")}
                  </a>
                </p>
              )}
            </div>
          </section>
        )}

        <div className="rj-stats-row">
          <div className="rj-stat-card">
            <span className="rj-stat-card__val">{partidosDecididos}</span>
            <span className="rj-stat-card__lbl">Partidos</span>
          </div>
          <div className="rj-stat-card">
            <span className="rj-stat-card__val">{histStats.partidosGanados}</span>
            <span className="rj-stat-card__lbl">Victorias</span>
          </div>
          <div className="rj-stat-card">
            <span className="rj-stat-card__val">
              {histStats.winRate != null ? `${histStats.winRate}%` : "—"}
            </span>
            <span className="rj-stat-card__lbl">Efectividad</span>
          </div>
          <div className="rj-stat-card">
            <span className="rj-stat-card__val">{retasCount}</span>
            <span className="rj-stat-card__lbl">Retas</span>
          </div>
          <div className="rj-stat-card">
            <span className="rj-stat-card__val">{torneosCount}</span>
            <span className="rj-stat-card__lbl">Torneos</span>
          </div>
          <div className="rj-stat-card">
            <span className="rj-stat-card__val">{ligasCount}</span>
            <span className="rj-stat-card__lbl">Ligas</span>
          </div>
          <div className="rj-stat-card">
            <span className="rj-stat-card__val">{americanosCount}</span>
            <span className="rj-stat-card__lbl">Americanos</span>
          </div>
        </div>

        <RatingNivel
          rating={jugador.rating ?? 3}
          fiabilidad={jugador.rating_fiabilidad ?? 0.2}
          partidosJugados={jugador.rating_partidos ?? 0}
          historial={historialRating}
          density="compact"
        />

        {s?.racha_actual && (
          <p className="rj-page__sub" style={{ marginBottom: "1rem" }}>
            Racha: <strong style={{ color: "var(--ro-text-primary)" }}>{s.racha_actual}</strong>
          </p>
        )}

        <div className="rj-tabs">
          <button
            type="button"
            className={`rj-tab${tab === "historial" ? " rj-tab--active" : ""}`}
            onClick={() => setTab("historial")}
          >
            Historial
          </button>
          <button
            type="button"
            className={`rj-tab${tab === "stats" ? " rj-tab--active" : ""}`}
            onClick={() => setTab("stats")}
          >
            Estadísticas
          </button>
        </div>

        {tab === "historial" && (
          <JugadorHistorialList
            participaciones={historial}
            categoriaFallback={jugador?.categoria}
            variant="admin"
            onDelete={canDelete ? handleDeleteParticipacion : undefined}
            deletingId={deletingHistId}
          />
        )}

        {tab === "stats" && (
          <div className="rj-progress-list">
            {(
              [
                ["Retas", retasCount],
                ["Torneos Express", torneosCount],
                ["Ligas", ligasCount],
                ["Pádel Americano", americanosCount],
              ] as const
            ).map(([label, count]) => (
              <div key={label} className="rj-progress-item">
                <div className="rj-progress-item__head">
                  <span>{label}</span>
                  <span>{count}</span>
                </div>
                <div className="rj-progress-bar">
                  <div
                    className="rj-progress-bar__fill"
                    style={{ width: `${(count / maxModalidad) * 100}%` }}
                  />
                </div>
              </div>
            ))}
            <p className="rj-page__sub">
              Sets: {s?.sets_favor_total ?? 0} a favor · {s?.sets_contra_total ?? 0} en contra
            </p>
          </div>
        )}

        {activeOrgId && jugador ? (
          <JugadorRewardsPanel
            mode="admin"
            organizadorId={activeOrgId}
            jugadorId={jugador.id}
            isGrantedReadOnly={isGrantedReadOnly}
          />
        ) : null}

        <JugadorAvatarPhotoWelcomeModal
          open={welcomePhotoOpen}
          playerName={jugador.nombre}
          onSkip={() => {
            setWelcomePhotoOpen(false);
            clearWelcomePhotoParam();
          }}
          onPickFile={(file) => {
            setWelcomePhotoOpen(false);
            openCropForFile(file);
          }}
        />
        <JugadorAvatarCropModal
          open={cropOpen}
          file={cropFile}
          playerName={jugador.nombre}
          onClose={() => {
            setCropOpen(false);
            setCropFile(null);
          }}
          onConfirm={(file) => void handleCroppedPhoto(file)}
        />
        <EliminarJugadorModal
          open={deleteModalMode !== null}
          mode={deleteModalMode ?? "delete"}
          jugadorNombre={jugador.nombre}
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
          submitting={deleting || leaving}
          error={deleteModalError}
          onCancel={() => {
            if (!confirmingDeleteRef.current) {
              setDeleteModalMode(null);
              setDeleteModalError(null);
            }
          }}
          onConfirm={() => void handleConfirmDeleteOrLeave()}
        />
      </div>
    </div>
  );
};
