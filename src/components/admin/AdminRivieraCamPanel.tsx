import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TablerIcon } from "../ui/TablerIcon";
import {
  adminConfirmAndPublish,
  adminDeactivateAssignment,
  adminGetPreview,
  adminLinkCamera,
  adminListCamClubs,
  adminListCourtRows,
  adminReassignCamera,
  adminSetClubLogo,
  adminSetSignalState,
  adminUpdateCameraSource,
  adminUpsertCourt,
  type RivieraCamAdminCameraRow,
  type RivieraCamAdminClub,
  type RivieraCamAdminCourtRow,
} from "../../lib/rivieracam/adminCamerasApi";
import { resolveOfficialClubLogoUrl } from "../../lib/rivieracam/clubVisuals";
import { formatCourtCount } from "../../lib/rivieracam/playerCatalogNormalize";
import {
  removeRivieraCamClubLogoFiles,
  uploadRivieraCamClubLogo,
  validateRivieraCamLogoFile,
} from "../../lib/rivieracam/uploadClubLogo";
import { RivieraCamClubLogoFrame } from "../rivieracam/RivieraCamClubLogoFrame";
import "./AdminRivieraCamPanel.css";

type WizardStep = "ubicacion" | "fuente" | "prueba";

function signalLabel(state: string): string {
  if (state === "ok") return "Se recibió video";
  if (state === "no_signal") return "Sin señal";
  if (state === "needs_config") return "Falta configurar";
  return "Sin comprobar";
}

function recordingLabel(state: string, offersLive: boolean, offersDvr: boolean): string {
  if (state === "available") return "Historial disponible";
  if (state === "pending_dvr") return "Grabaciones pendientes de configurar";
  if (offersLive && !offersDvr) return "Solo señal en vivo";
  if (state === "none") return "Sin historial";
  return "Desconocido";
}

function pubLabel(published: boolean): string {
  return published ? "Publicada" : "No publicada";
}

function formatChecked(iso: string | null): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  return new Date(t).toLocaleString("es-MX", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const AdminRivieraCamPanel: React.FC = () => {
  const [clubs, setClubs] = useState<RivieraCamAdminClub[]>([]);
  const [clubId, setClubId] = useState("");
  const [courts, setCourts] = useState<RivieraCamAdminCourtRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [addCourtOpen, setAddCourtOpen] = useState(false);
  const [newCourtName, setNewCourtName] = useState("");

  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<WizardStep>("ubicacion");
  const [wizardCourtId, setWizardCourtId] = useState("");
  const [wizardAssignmentId, setWizardAssignmentId] = useState<string | null>(
    null
  );
  const [camName, setCamName] = useState("Cámara 1");
  const [angleLabel, setAngleLabel] = useState("");
  const [isPrimary, setIsPrimary] = useState(true);
  const [sourceKind, setSourceKind] = useState<
    "https_playback" | "pending_connector"
  >("https_playback");
  const [sourceRef, setSourceRef] = useState("");
  const [playbackUrl, setPlaybackUrl] = useState("");
  const [offersLive, setOffersLive] = useState(false);
  const [offersDvr, setOffersDvr] = useState(true);
  const [confirmVisual, setConfirmVisual] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{
    clubName: string;
    courtName: string;
    cameraName: string;
    angleLabel: string | null;
  } | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editCam, setEditCam] = useState<RivieraCamAdminCameraRow | null>(null);
  const [editCourtId, setEditCourtId] = useState("");

  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [logoDraftFile, setLogoDraftFile] = useState<File | null>(null);
  const [logoSaving, setLogoSaving] = useState(false);
  const [logoError, setLogoError] = useState("");
  const [logoNotice, setLogoNotice] = useState("");
  const logoFileRef = useRef<HTMLInputElement>(null);

  const selectedClub = useMemo(
    () => clubs.find((c) => c.id === clubId) || null,
    [clubs, clubId]
  );

  const savedLogoUrl = selectedClub?.logoUrl || null;
  const officialLogoUrl = useMemo(
    () => (clubId ? resolveOfficialClubLogoUrl(clubId) : null),
    [clubId]
  );
  const displayLogoUrl = logoPreviewUrl || savedLogoUrl || officialLogoUrl;
  const hasConfiguredLogo = Boolean(savedLogoUrl);
  const logoDirty = Boolean(logoDraftFile && logoPreviewUrl);

  const loadClubs = useCallback(async () => {
    const rows = await adminListCamClubs();
    setClubs(rows);
    setClubId((prev) => {
      if (prev && rows.some((r) => r.id === prev)) return prev;
      return rows[0]?.id || "";
    });
  }, []);

  const loadCourts = useCallback(async (id: string) => {
    if (!id) {
      setCourts([]);
      return;
    }
    const rows = await adminListCourtRows(id);
    setCourts(rows);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      await loadClubs();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al cargar clubes");
    } finally {
      setLoading(false);
    }
  }, [loadClubs]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!clubId) return;
    setBusy(true);
    void loadCourts(clubId)
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Error al cargar canchas")
      )
      .finally(() => setBusy(false));
  }, [clubId, loadCourts]);

  useEffect(() => {
    // Al cambiar de club se descarta la vista previa local y el estado de guardado del logo.
    setLogoDraftFile(null);
    setLogoError("");
    setLogoNotice("");
    setLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (logoFileRef.current) logoFileRef.current.value = "";
  }, [clubId]);

  useEffect(() => {
    return () => {
      if (logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
    };
  }, [logoPreviewUrl]);

  const onPickLogo = (file: File | null) => {
    if (!file) return;
    setLogoError("");
    setLogoNotice("");
    try {
      validateRivieraCamLogoFile(file);
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : "Archivo no válido");
      if (logoFileRef.current) logoFileRef.current.value = "";
      return;
    }
    setLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setLogoDraftFile(file);
  };

  const cancelLogoDraft = () => {
    setLogoDraftFile(null);
    setLogoError("");
    setLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (logoFileRef.current) logoFileRef.current.value = "";
  };

  const saveLogo = async () => {
    if (!clubId || !logoDraftFile) return;
    setLogoSaving(true);
    setLogoError("");
    setLogoNotice("");
    try {
      const uploadedUrl = await uploadRivieraCamClubLogo(clubId, logoDraftFile);
      const res = await adminSetClubLogo({ clubId, logoUrl: uploadedUrl });
      if (!res.ok) {
        setLogoError(res.error || "No se pudo guardar el logo");
        return;
      }
      // Conserva el logo anterior hasta confirmar asociación; luego refresca.
      cancelLogoDraft();
      await loadClubs();
      setLogoNotice("Logo de Riviera Cam guardado");
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : "No se pudo subir el logo");
    } finally {
      setLogoSaving(false);
    }
  };

  const clearConfiguredLogo = async () => {
    if (!clubId || !hasConfiguredLogo) return;
    setLogoSaving(true);
    setLogoError("");
    setLogoNotice("");
    try {
      const res = await adminSetClubLogo({ clubId, logoUrl: null });
      if (!res.ok) {
        setLogoError(res.error || "No se pudo quitar el logo");
        return;
      }
      await removeRivieraCamClubLogoFiles(clubId);
      cancelLogoDraft();
      await loadClubs();
      setLogoNotice("Se restauró el logo oficial del club");
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : "No se pudo quitar el logo");
    } finally {
      setLogoSaving(false);
    }
  };

  const openLinkWizard = (courtId: string) => {
    setWizardCourtId(courtId);
    setWizardAssignmentId(null);
    setWizardStep("ubicacion");
    setCamName("Cámara 1");
    setAngleLabel("");
    setIsPrimary(true);
    setSourceKind("https_playback");
    setSourceRef("");
    setPlaybackUrl("");
    setOffersLive(false);
    setOffersDvr(true);
    setConfirmVisual(false);
    setPreviewUrl(null);
    setPreviewMeta(null);
    setWizardOpen(true);
    setNotice("");
    setError("");
  };

  const openEdit = (courtId: string, cam: RivieraCamAdminCameraRow) => {
    setEditCourtId(courtId || "");
    setEditCam(cam);
    setSourceKind(
      cam.sourceKind === "https_playback" ? "https_playback" : "pending_connector"
    );
    setSourceRef(cam.sourceRef || "");
    setPlaybackUrl("");
    setOffersLive(cam.offersLive);
    setOffersDvr(cam.offersDvr);
    setEditOpen(true);
    setError("");
    setNotice("");
  };

  const onAddCourt = async () => {
    if (!clubId || !newCourtName.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await adminUpsertCourt({
        clubId,
        name: newCourtName.trim(),
      });
      if (!res.ok) {
        setError(res.error || "No se pudo agregar la cancha");
        return;
      }
      setNewCourtName("");
      setAddCourtOpen(false);
      setNotice("Cancha agregada");
      await loadCourts(clubId);
      await loadClubs();
    } finally {
      setBusy(false);
    }
  };

  const onWizardSaveLocation = async () => {
    if (!clubId || !wizardCourtId) return;
    setBusy(true);
    setError("");
    try {
      if (!wizardAssignmentId) {
        const res = await adminLinkCamera({
          clubId,
          courtId: wizardCourtId,
          name: camName,
          angleLabel: angleLabel || undefined,
          isPrimary,
          sourceKind: "pending_connector",
          offersLive: false,
          offersDvr: false,
        });
        if (!res.ok || !res.assignmentId) {
          setError(res.error || "No se pudo vincular la cámara");
          return;
        }
        setWizardAssignmentId(res.assignmentId);
      }
      setWizardStep("fuente");
      await loadCourts(clubId);
    } finally {
      setBusy(false);
    }
  };

  const onWizardSaveSource = async () => {
    if (!wizardAssignmentId) return;
    setBusy(true);
    setError("");
    try {
      const res = await adminUpdateCameraSource({
        assignmentId: wizardAssignmentId,
        sourceKind,
        sourceRef: sourceRef || undefined,
        playbackUrl:
          sourceKind === "https_playback" ? playbackUrl : undefined,
        offersLive,
        offersDvr,
      });
      if (!res.ok) {
        setError(res.error || "No se pudo guardar la fuente");
        return;
      }
      setConfirmVisual(false);
      setWizardStep("prueba");
      const preview = await adminGetPreview(wizardAssignmentId);
      if (preview.ok) {
        setPreviewUrl(preview.playbackUrl || null);
        setPreviewMeta({
          clubName: preview.clubName || "",
          courtName: preview.courtName || "",
          cameraName: preview.cameraName || "",
          angleLabel: preview.angleLabel || null,
        });
      }
      await loadCourts(clubId);
    } finally {
      setBusy(false);
    }
  };

  const onMarkSignal = async (state: "ok" | "no_signal" | "needs_config") => {
    if (!wizardAssignmentId) return;
    setBusy(true);
    try {
      const res = await adminSetSignalState(wizardAssignmentId, state);
      if (!res.ok) {
        setError(res.error || "No se pudo registrar la prueba");
        return;
      }
      setNotice(signalLabel(state));
      await loadCourts(clubId);
    } finally {
      setBusy(false);
    }
  };

  const onPublish = async () => {
    if (!wizardAssignmentId) return;
    setBusy(true);
    setError("");
    try {
      const res = await adminConfirmAndPublish(
        wizardAssignmentId,
        confirmVisual
      );
      if (!res.ok) {
        setError(res.error || "No se pudo publicar");
        return;
      }
      setNotice("Publicada en Riviera Cam");
      setWizardOpen(false);
      await loadCourts(clubId);
      await loadClubs();
    } finally {
      setBusy(false);
    }
  };

  const onDeactivate = async (assignmentId: string) => {
    if (!window.confirm("¿Desactivar esta cámara?")) return;
    setBusy(true);
    try {
      const res = await adminDeactivateAssignment(assignmentId);
      if (!res.ok) {
        setError(res.error || "No se pudo desactivar");
        return;
      }
      setNotice("Cámara desactivada");
      await loadCourts(clubId);
      await loadClubs();
    } finally {
      setBusy(false);
    }
  };

  const onSaveEdit = async () => {
    if (!editCam) return;
    setBusy(true);
    setError("");
    try {
      if (editCourtId && editCourtId !== courts.find((c) =>
        c.cameras.some((x) => x.assignmentId === editCam.assignmentId)
      )?.id) {
        const re = await adminReassignCamera({
          assignmentId: editCam.assignmentId,
          newCourtId: editCourtId,
          isPrimary: editCam.isPrimary,
        });
        if (!re.ok || !re.assignmentId) {
          setError(re.error || "No se pudo reasignar");
          return;
        }
        const up = await adminUpdateCameraSource({
          assignmentId: re.assignmentId,
          sourceKind,
          sourceRef: sourceRef || undefined,
          playbackUrl:
            sourceKind === "https_playback" && playbackUrl
              ? playbackUrl
              : undefined,
          offersLive,
          offersDvr,
        });
        if (!up.ok) {
          setError(up.error || "Fuente no actualizada tras reasignar");
          return;
        }
      } else {
        const up = await adminUpdateCameraSource({
          assignmentId: editCam.assignmentId,
          sourceKind,
          sourceRef: sourceRef || undefined,
          playbackUrl:
            sourceKind === "https_playback" && playbackUrl
              ? playbackUrl
              : undefined,
          offersLive,
          offersDvr,
        });
        if (!up.ok) {
          setError(up.error || "No se pudo actualizar");
          return;
        }
      }
      setEditOpen(false);
      setNotice("Asignación actualizada — requiere nueva verificación para publicar");
      await loadCourts(clubId);
    } finally {
      setBusy(false);
    }
  };

  const openTestExisting = async (cam: RivieraCamAdminCameraRow) => {
    setWizardAssignmentId(cam.assignmentId);
    setWizardStep("prueba");
    setWizardOpen(true);
    setConfirmVisual(false);
    const preview = await adminGetPreview(cam.assignmentId);
    if (preview.ok) {
      setPreviewUrl(preview.playbackUrl || null);
      setPreviewMeta({
        clubName: preview.clubName || "",
        courtName: preview.courtName || "",
        cameraName: preview.cameraName || "",
        angleLabel: preview.angleLabel || null,
      });
    } else {
      setPreviewUrl(null);
      setError(preview.error || "Sin vista previa");
    }
  };

  return (
    <div className="admin-dash__section-stack admin-rcam">
      <section className="admin-dash__panel">
        <div className="admin-rcam__toolbar">
          <label className="admin-rcam__club-select">
            <span>Club</span>
            <select
              value={clubId}
              onChange={(e) => setClubId(e.target.value)}
              disabled={loading || clubs.length === 0 || logoSaving}
            >
              {clubs.length === 0 ? (
                <option value="">Sin clubes</option>
              ) : (
                clubs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {formatCourtCount(c.courtCount)}
                  </option>
                ))
              )}
            </select>
          </label>

          {clubId && selectedClub ? (
            <div className="admin-rcam__logo-block">
              <span className="admin-rcam__logo-label">
                Vista previa en Riviera Cam
              </span>
              <div className="admin-rcam__logo-row">
                <div
                  className="admin-rcam__club-preview"
                  aria-label={`Vista previa de tarjeta pública de ${selectedClub.name}`}
                >
                  <RivieraCamClubLogoFrame
                    logoUrl={displayLogoUrl}
                    clubName={selectedClub.name}
                    size="card"
                  />
                  <div className="admin-rcam__club-preview-copy">
                    <span className="admin-rcam__club-preview-name">
                      {selectedClub.name}
                    </span>
                    <span className="admin-rcam__club-preview-meta">
                      {formatCourtCount(selectedClub.courtCount)}
                    </span>
                  </div>
                  <span
                    className="admin-rcam__club-preview-arrow"
                    aria-hidden="true"
                  >
                    →
                  </span>
                </div>

                <div className="admin-rcam__logo-controls">
                  <div className="admin-rcam__logo-actions">
                    <input
                      ref={logoFileRef}
                      type="file"
                      accept="image/png,image/webp,image/jpeg"
                      className="admin-rcam__logo-file"
                      onChange={(e) =>
                        onPickLogo(e.target.files?.[0] || null)
                      }
                      disabled={logoSaving || !clubId}
                    />
                    {!logoDirty ? (
                      <button
                        type="button"
                        className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                        onClick={() => logoFileRef.current?.click()}
                        disabled={logoSaving || !clubId}
                      >
                        {hasConfiguredLogo || officialLogoUrl
                          ? "Cambiar logo"
                          : "Subir logo"}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                          onClick={() => void saveLogo()}
                          disabled={logoSaving}
                        >
                          {logoSaving ? "Guardando…" : "Guardar"}
                        </button>
                        <button
                          type="button"
                          className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                          onClick={cancelLogoDraft}
                          disabled={logoSaving}
                        >
                          Cancelar
                        </button>
                      </>
                    )}
                    {hasConfiguredLogo && !logoDirty ? (
                      <button
                        type="button"
                        className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                        onClick={() => void clearConfiguredLogo()}
                        disabled={logoSaving}
                      >
                        Usar logo oficial
                      </button>
                    ) : null}
                  </div>
                  <p className="admin-rcam__logo-hint">
                    PNG transparente, WebP o JPG · máx. 5 MB
                  </p>
                  <div className="admin-rcam__logo-status" aria-live="polite">
                    {logoError ? (
                      <p className="admin-rcam__logo-error" role="alert">
                        {logoError}{" "}
                        {logoDraftFile ? (
                          <button
                            type="button"
                            className="admin-rcam__inline-retry"
                            onClick={() => void saveLogo()}
                            disabled={logoSaving}
                          >
                            Reintentar
                          </button>
                        ) : null}
                      </p>
                    ) : logoNotice ? (
                      <p className="admin-rcam__logo-notice" role="status">
                        {logoNotice}
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          <div className="admin-rcam__toolbar-actions">
            <button
              type="button"
              className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
              onClick={() => void refresh()}
              disabled={loading || busy || logoSaving}
            >
              <TablerIcon name="refresh" size={15} />
              Actualizar
            </button>
            <button
              type="button"
              className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
              onClick={() => setAddCourtOpen(true)}
              disabled={!clubId || busy || logoSaving}
            >
              <TablerIcon name="plus" size={15} />
              Agregar cancha
            </button>
          </div>
        </div>

        {error ? (
          <p className="admin-rcam__error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="admin-rcam__notice" role="status">
            {notice}
          </p>
        ) : null}

        {loading ? (
          <p className="admin-rcam__muted">Cargando Riviera Cam…</p>
        ) : null}

        {!loading && selectedClub && courts.length === 0 ? (
          <div className="admin-rcam__empty">
            <p>Este club aún no tiene canchas en Riviera Cam.</p>
            <button
              type="button"
              className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
              onClick={() => setAddCourtOpen(true)}
            >
              Agregar cancha
            </button>
          </div>
        ) : null}

        {courts.length > 0 ? (
          <div className="admin-rcam__table-wrap">
            <table className="admin-rcam__table">
              <thead>
                <tr>
                  <th>Cancha</th>
                  <th>Cámaras</th>
                  <th>Señal</th>
                  <th>Grabaciones</th>
                  <th>Publicación</th>
                  <th>Última prueba</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {courts.map((court) =>
                  court.cameras.length === 0 ? (
                    <tr key={court.id}>
                      <td>
                        <strong>{court.name}</strong>
                      </td>
                      <td className="admin-rcam__muted">Sin cámara</td>
                      <td>—</td>
                      <td>—</td>
                      <td>—</td>
                      <td>—</td>
                      <td>
                        <button
                          type="button"
                          className="admin-cc__btn admin-cc__btn--sm"
                          onClick={() => openLinkWizard(court.id)}
                          disabled={busy}
                        >
                          Vincular cámara
                        </button>
                      </td>
                    </tr>
                  ) : (
                    court.cameras.map((cam, idx) => (
                      <tr key={cam.assignmentId}>
                        <td>
                          {idx === 0 ? <strong>{court.name}</strong> : null}
                        </td>
                        <td>
                          <div className="admin-rcam__cam-cell">
                            <span>
                              {cam.name}
                              {cam.angleLabel ? ` · ${cam.angleLabel}` : ""}
                            </span>
                            {cam.isPrimary ? (
                              <span className="admin-rcam__pill">Principal</span>
                            ) : null}
                          </div>
                        </td>
                        <td>{signalLabel(cam.signalState)}</td>
                        <td>
                          {recordingLabel(
                            cam.recordingState,
                            cam.offersLive,
                            cam.offersDvr
                          )}
                        </td>
                        <td>{pubLabel(cam.published)}</td>
                        <td>{formatChecked(cam.lastCheckedAt)}</td>
                        <td>
                          <div className="admin-rcam__actions">
                            <button
                              type="button"
                              className="admin-cc__btn admin-cc__btn--sm"
                              onClick={() => openLinkWizard(court.id)}
                              disabled={busy}
                            >
                              Vincular
                            </button>
                            <button
                              type="button"
                              className="admin-cc__btn admin-cc__btn--sm"
                              onClick={() => void openTestExisting(cam)}
                              disabled={busy}
                            >
                              Probar señal
                            </button>
                            <button
                              type="button"
                              className="admin-cc__btn admin-cc__btn--sm"
                              onClick={() => openEdit(court.id, cam)}
                              disabled={busy}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                              onClick={() => void onDeactivate(cam.assignmentId)}
                              disabled={busy}
                            >
                              Desactivar
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )
                )}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {addCourtOpen ? (
        <div className="admin-rcam__modal" role="dialog" aria-modal="true">
          <div className="admin-rcam__modal-card">
            <h3>Agregar cancha</h3>
            <p className="admin-rcam__muted">
              {selectedClub?.name || "Club"} — catálogo Riviera Cam
            </p>
            <label className="admin-rcam__field">
              <span>Nombre de la cancha</span>
              <input
                value={newCourtName}
                onChange={(e) => setNewCourtName(e.target.value)}
                placeholder="Cancha Central"
              />
            </label>
            <div className="admin-rcam__modal-actions">
              <button
                type="button"
                className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                onClick={() => setAddCourtOpen(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                onClick={() => void onAddCourt()}
                disabled={busy || !newCourtName.trim()}
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {wizardOpen ? (
        <div className="admin-rcam__modal" role="dialog" aria-modal="true">
          <div className="admin-rcam__modal-card admin-rcam__modal-card--wide">
            <h3>Vincular cámara</h3>
            <p className="admin-rcam__steps">
              <span className={wizardStep === "ubicacion" ? "is-active" : ""}>
                1. Ubicación
              </span>
              <span className={wizardStep === "fuente" ? "is-active" : ""}>
                2. Fuente
              </span>
              <span className={wizardStep === "prueba" ? "is-active" : ""}>
                3. Prueba y publicación
              </span>
            </p>

            {wizardStep === "ubicacion" ? (
              <div className="admin-rcam__form">
                <label className="admin-rcam__field">
                  <span>Cancha</span>
                  <select
                    value={wizardCourtId}
                    onChange={(e) => setWizardCourtId(e.target.value)}
                  >
                    {courts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="admin-rcam__field">
                  <span>Nombre de cámara</span>
                  <input
                    value={camName}
                    onChange={(e) => setCamName(e.target.value)}
                    placeholder="Cámara 1"
                  />
                </label>
                <label className="admin-rcam__field">
                  <span>Ángulo (opcional)</span>
                  <input
                    value={angleLabel}
                    onChange={(e) => setAngleLabel(e.target.value)}
                    placeholder="Fondo norte"
                  />
                </label>
                <label className="admin-rcam__check">
                  <input
                    type="checkbox"
                    checked={isPrimary}
                    onChange={(e) => setIsPrimary(e.target.checked)}
                  />
                  Cámara principal de la cancha
                </label>
                <div className="admin-rcam__modal-actions">
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                    onClick={() => setWizardOpen(false)}
                  >
                    Cerrar
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                    onClick={() => void onWizardSaveLocation()}
                    disabled={busy || !camName.trim()}
                  >
                    Continuar
                  </button>
                </div>
              </div>
            ) : null}

            {wizardStep === "fuente" ? (
              <div className="admin-rcam__form">
                <p className="admin-rcam__muted">
                  No hay NVR/proveedor cloud conectado en la plataforma. Usa una
                  URL HTTPS de reproducción de prueba, o guarda como pendiente
                  para el técnico. Una IP privada o RTSP sola no habilita la web.
                </p>
                <label className="admin-rcam__field">
                  <span>Tipo de fuente</span>
                  <select
                    value={sourceKind}
                    onChange={(e) =>
                      setSourceKind(
                        e.target.value === "https_playback"
                          ? "https_playback"
                          : "pending_connector"
                      )
                    }
                  >
                    <option value="https_playback">
                      URL HTTPS de reproducción
                    </option>
                    <option value="pending_connector">
                      Guardar como pendiente (falta conector)
                    </option>
                  </select>
                </label>
                {sourceKind === "https_playback" ? (
                  <label className="admin-rcam__field">
                    <span>URL HTTPS</span>
                    <input
                      value={playbackUrl}
                      onChange={(e) => setPlaybackUrl(e.target.value)}
                      placeholder="https://…"
                    />
                  </label>
                ) : (
                  <p className="admin-rcam__muted">
                    El técnico debe entregar un stream HTTPS o instalar el
                    conector del grabador. Hasta entonces la cámara no se
                    publica al jugador.
                  </p>
                )}
                <label className="admin-rcam__field">
                  <span>Identificador de canal (opcional)</span>
                  <input
                    value={sourceRef}
                    onChange={(e) => setSourceRef(e.target.value)}
                    placeholder="canal-1"
                  />
                </label>
                <label className="admin-rcam__check">
                  <input
                    type="checkbox"
                    checked={offersLive}
                    onChange={(e) => setOffersLive(e.target.checked)}
                  />
                  Ofrece señal en vivo
                </label>
                <label className="admin-rcam__check">
                  <input
                    type="checkbox"
                    checked={offersDvr}
                    onChange={(e) => setOffersDvr(e.target.checked)}
                  />
                  Ofrece historial / DVR
                </label>
                <div className="admin-rcam__modal-actions">
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                    onClick={() => setWizardStep("ubicacion")}
                  >
                    Atrás
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                    onClick={() => void onWizardSaveSource()}
                    disabled={
                      busy ||
                      (sourceKind === "https_playback" && !playbackUrl.trim())
                    }
                  >
                    Continuar a prueba
                  </button>
                </div>
              </div>
            ) : null}

            {wizardStep === "prueba" ? (
              <div className="admin-rcam__form">
                <div className="admin-rcam__preview">
                  <div className="admin-rcam__preview-meta">
                    <strong>{previewMeta?.clubName}</strong>
                    <span>
                      {previewMeta?.courtName}
                      {previewMeta?.cameraName
                        ? ` · ${previewMeta.cameraName}`
                        : ""}
                      {previewMeta?.angleLabel
                        ? ` · ${previewMeta.angleLabel}`
                        : ""}
                    </span>
                  </div>
                  {previewUrl ? (
                    <video
                      className="admin-rcam__preview-video"
                      src={previewUrl}
                      controls
                      playsInline
                      preload="metadata"
                    />
                  ) : (
                    <div className="admin-rcam__preview-empty">
                      Falta configurar — sin URL HTTPS reproducible
                    </div>
                  )}
                </div>
                <div className="admin-rcam__signal-actions">
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--sm"
                    onClick={() => void onMarkSignal("ok")}
                    disabled={busy || !previewUrl}
                  >
                    Se recibió video
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--sm"
                    onClick={() => void onMarkSignal("no_signal")}
                    disabled={busy}
                  >
                    Sin señal
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                    onClick={() => void onMarkSignal("needs_config")}
                    disabled={busy}
                  >
                    Falta configurar
                  </button>
                </div>
                <label className="admin-rcam__check">
                  <input
                    type="checkbox"
                    checked={confirmVisual}
                    onChange={(e) => setConfirmVisual(e.target.checked)}
                    disabled={!previewUrl}
                  />
                  Confirmo que la imagen corresponde a esta cancha
                </label>
                <div className="admin-rcam__modal-actions">
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                    onClick={() => setWizardStep("fuente")}
                  >
                    Atrás
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                    onClick={() => void onPublish()}
                    disabled={busy || !confirmVisual}
                  >
                    Publicar en Riviera Cam
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {editOpen && editCam ? (
        <div className="admin-rcam__modal" role="dialog" aria-modal="true">
          <div className="admin-rcam__modal-card">
            <h3>Editar asignación</h3>
            <p className="admin-rcam__muted">{editCam.name}</p>
            <label className="admin-rcam__field">
              <span>Cancha</span>
              <select
                value={editCourtId}
                onChange={(e) => setEditCourtId(e.target.value)}
              >
                {courts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-rcam__field">
              <span>Fuente</span>
              <select
                value={sourceKind}
                onChange={(e) =>
                  setSourceKind(
                    e.target.value === "https_playback"
                      ? "https_playback"
                      : "pending_connector"
                  )
                }
              >
                <option value="https_playback">URL HTTPS</option>
                <option value="pending_connector">Pendiente</option>
              </select>
            </label>
            {sourceKind === "https_playback" ? (
              <label className="admin-rcam__field">
                <span>Nueva URL HTTPS (dejar vacío para no cambiar)</span>
                <input
                  value={playbackUrl}
                  onChange={(e) => setPlaybackUrl(e.target.value)}
                  placeholder={
                    editCam.hasPlaybackUrl
                      ? "URL ya configurada — pega una nueva para reemplazar"
                      : "https://…"
                  }
                />
              </label>
            ) : null}
            <label className="admin-rcam__check">
              <input
                type="checkbox"
                checked={offersLive}
                onChange={(e) => setOffersLive(e.target.checked)}
              />
              Vivo
            </label>
            <label className="admin-rcam__check">
              <input
                type="checkbox"
                checked={offersDvr}
                onChange={(e) => setOffersDvr(e.target.checked)}
              />
              Historial
            </label>
            <div className="admin-rcam__modal-actions">
              <button
                type="button"
                className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                onClick={() => setEditOpen(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                onClick={() => void onSaveEdit()}
                disabled={busy}
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default AdminRivieraCamPanel;
