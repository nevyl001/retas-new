import React, { useEffect, useId, useRef, useState } from "react";
import {
  bannerPositionYLabel,
  clampBannerPositionY,
  normalizeBannerFit,
  validateTorneoBannerFile,
} from "../../lib/torneoExpress/bannerConfig";
import {
  inspectTorneoBannerFile,
  removeTorneoBannerStorageObject,
  uploadTorneoExpressBanner,
} from "../../lib/torneoExpress/uploadTorneoBanner";
import type { TorneoExpressBannerFit } from "../../lib/torneoExpress/types";
import { updateTorneoExpressBanner } from "../../services/torneoExpressService";
import { Button } from "../ui";
import { TablerIcon } from "../ui/TablerIcon";
import { TeBannerStage } from "./TeBannerStage";
import "./torneo-express-banner.css";

export interface DraftBannerState {
  file: File | null;
  previewUrl: string | null;
  fit: TorneoExpressBannerFit;
  positionY: number;
}

export interface TorneoExpressBannerManagerProps {
  /** Presente en GestionGrupos; ausente en CrearTorneoExpress (modo borrador). */
  torneoId?: string;
  torneoNombre: string;
  initialBannerUrl?: string | null;
  initialBannerFit?: TorneoExpressBannerFit | null;
  initialBannerPositionY?: number | null;
  /** Solo modo borrador (CrearTorneoExpress). */
  draftValue?: DraftBannerState;
  onDraftChange?: (next: DraftBannerState) => void;
  /** Solo modo guardado (GestionGrupos). */
  onSaved?: (saved: {
    banner_url: string | null;
    banner_fit: TorneoExpressBannerFit | null;
    banner_position_y: number | null;
    removed: boolean;
  }) => void;
  onClose?: () => void;
}

export const TorneoExpressBannerManager: React.FC<
  TorneoExpressBannerManagerProps
> = ({
  torneoId,
  torneoNombre,
  initialBannerUrl = null,
  initialBannerFit = null,
  initialBannerPositionY = 50,
  draftValue,
  onDraftChange,
  onSaved,
  onClose,
}) => {
  const isDraftMode = !torneoId;
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [pendingFile, setPendingFile] = useState<File | null>(
    draftValue?.file ?? null
  );
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [fit, setFit] = useState<TorneoExpressBannerFit>(
    draftValue
      ? draftValue.fit
      : normalizeBannerFit(initialBannerFit)
  );
  const [positionY, setPositionY] = useState<number>(
    draftValue
      ? draftValue.positionY
      : clampBannerPositionY(initialBannerPositionY)
  );
  const [markedRemoved, setMarkedRemoved] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const persistedUrl = (initialBannerUrl ?? "").trim() || null;

  useEffect(() => {
    if (isDraftMode) return;
    setFit(normalizeBannerFit(initialBannerFit));
    setPositionY(clampBannerPositionY(initialBannerPositionY));
    setPendingFile(null);
    setMarkedRemoved(false);
    setError(null);
    setObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [initialBannerFit, initialBannerPositionY, initialBannerUrl, isDraftMode]);

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  const activePreviewUrl = isDraftMode
    ? draftValue?.previewUrl ?? objectUrl
    : markedRemoved
      ? null
      : objectUrl ?? persistedUrl;

  const activeFit = isDraftMode && draftValue ? draftValue.fit : fit;
  const activePosY =
    isDraftMode && draftValue ? draftValue.positionY : positionY;

  const syncDraft = (next: DraftBannerState) => {
    setFit(next.fit);
    setPositionY(next.positionY);
    setPendingFile(next.file);
    onDraftChange?.(next);
  };

  const handleSelectFile = async (file: File | null) => {
    if (!file) return;
    setError(null);
    try {
      validateTorneoBannerFile(file);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Archivo no válido.");
      return;
    }

    const metrics = await inspectTorneoBannerFile(file);
    const nextUrl = URL.createObjectURL(file);
    setObjectUrl((prev) => {
      if (prev && !isDraftMode) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    setMarkedRemoved(false);
    setPendingFile(file);
    setFit(metrics.recommendedFit);
    setPositionY(50);

    if (isDraftMode) {
      syncDraft({
        file,
        previewUrl: nextUrl,
        fit: metrics.recommendedFit,
        positionY: 50,
      });
    }
  };

  const handleFitChange = (nextFit: TorneoExpressBannerFit) => {
    setFit(nextFit);
    if (isDraftMode) {
      syncDraft({
        file: pendingFile,
        previewUrl: activePreviewUrl ?? null,
        fit: nextFit,
        positionY: activePosY,
      });
    }
  };

  const handlePosChange = (nextPos: number) => {
    const clamped = clampBannerPositionY(nextPos);
    setPositionY(clamped);
    if (isDraftMode) {
      syncDraft({
        file: pendingFile,
        previewUrl: activePreviewUrl ?? null,
        fit: activeFit,
        positionY: clamped,
      });
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0] ?? null;
    void handleSelectFile(file);
  };

  const handleRemove = async () => {
    setError(null);
    if (isDraftMode) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setObjectUrl(null);
      syncDraft({
        file: null,
        previewUrl: null,
        fit: "cover",
        positionY: 50,
      });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    if (!torneoId) return;
    if (!persistedUrl) {
      setPendingFile(null);
      setMarkedRemoved(true);
      setObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }

    setSaving(true);
    try {
      await updateTorneoExpressBanner(torneoId, {
        banner_url: null,
        banner_fit: null,
        banner_position_y: null,
      });
      await removeTorneoBannerStorageObject(persistedUrl);
      setPendingFile(null);
      setMarkedRemoved(false);
      onSaved?.({
        banner_url: null,
        banner_fit: null,
        banner_position_y: null,
        removed: true,
      });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo quitar el banner."
      );
    } finally {
      setSaving(false);
    }
  };

  const hasChanges = Boolean(
    pendingFile ||
      (persistedUrl &&
        (activeFit !== normalizeBannerFit(initialBannerFit) ||
          activePosY !== clampBannerPositionY(initialBannerPositionY)))
  );

  const handleSave = async () => {
    if (!torneoId) return;
    setError(null);
    setSaving(true);
    try {
      let nextUrl = persistedUrl;
      if (pendingFile) {
        const uploaded = await uploadTorneoExpressBanner(torneoId, pendingFile);
        nextUrl = uploaded.url;
      }
      if (!nextUrl) {
        setError("Selecciona primero una imagen JPG, PNG o WEBP.");
        setSaving(false);
        return;
      }
      await updateTorneoExpressBanner(torneoId, {
        banner_url: nextUrl,
        banner_fit: activeFit,
        banner_position_y: activePosY,
      });
      if (pendingFile && persistedUrl && persistedUrl !== nextUrl) {
        await removeTorneoBannerStorageObject(persistedUrl);
      }
      setPendingFile(null);
      onSaved?.({
        banner_url: nextUrl,
        banner_fit: activeFit,
        banner_position_y: activePosY,
        removed: false,
      });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo guardar el banner."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="te-banner-mgr">
      <div
        className={`te-banner-mgr__dropzone${
          dragging ? " te-banner-mgr__dropzone--dragging" : ""
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="te-banner-mgr__file-input"
          aria-label="Subir banner o flyer del evento"
          onChange={(e) => {
            void handleSelectFile(e.target.files?.[0] ?? null);
          }}
        />
        <TablerIcon name="photo-up" size={24} />
        <p className="te-banner-mgr__drop-title">
          {activePreviewUrl
            ? "Arrastra o elige una nueva imagen"
            : "Arrastra tu flyer aquí o toca para subir"}
        </p>
        <p className="te-banner-mgr__drop-hint">
          Recomendado: horizontal 1920 × 640 px (3:1) o 1920 × 820 px (21:9),
          JPG/PNG/WEBP (máx. 5 MB). Si es vertical o cuadrado, usa «Mostrar flyer
          completo».
        </p>
      </div>

      <div>
        <div className="te-banner-mgr__preview-head">
          <p className="te-banner-mgr__label">Vista previa pública</p>
          {activePreviewUrl ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={saving}
              onClick={() => fileInputRef.current?.click()}
            >
              Cambiar imagen
            </Button>
          ) : null}
        </div>
        {activePreviewUrl ? (
          <TeBannerStage
            bannerUrl={activePreviewUrl}
            bannerFit={activeFit}
            bannerPositionY={activePosY}
            alt={`Banner de ${torneoNombre || "Torneo Express"}`}
            variant="preview"
          />
        ) : (
          <div className="te-banner-mgr__preview-empty">
            <TablerIcon name="photo" size={22} />
            <span>Sin banner cargado. En público no ocupa espacio vacío.</span>
          </div>
        )}
      </div>

      {activePreviewUrl ? (
        <div className="te-banner-mgr__controls">
          <div className="te-banner-mgr__control-group">
            <p className="te-banner-mgr__label">Modo de ajuste</p>
            <div className="te-banner-mgr__segmented" role="group" aria-label="Modo de ajuste del banner">
              <button
                type="button"
                className={`te-banner-mgr__option${
                  activeFit === "cover" ? " te-banner-mgr__option--active" : ""
                }`}
                onClick={() => handleFitChange("cover")}
              >
                Cubrir banner
              </button>
              <button
                type="button"
                className={`te-banner-mgr__option${
                  activeFit === "contain" ? " te-banner-mgr__option--active" : ""
                }`}
                onClick={() => handleFitChange("contain")}
              >
                Mostrar flyer completo
              </button>
            </div>
          </div>

          {activeFit === "cover" ? (
            <div className="te-banner-mgr__control-group">
              <p className="te-banner-mgr__label">
                Encuadre vertical · {bannerPositionYLabel(activePosY)}
              </p>
              <div className="te-banner-mgr__pos-row">
                {[
                  { label: "Arriba", val: 0 },
                  { label: "Centro", val: 50 },
                  { label: "Abajo", val: 100 },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    className={`te-banner-mgr__option${
                      activePosY === preset.val
                        ? " te-banner-mgr__option--active"
                        : ""
                    }`}
                    onClick={() => handlePosChange(preset.val)}
                  >
                    {preset.label}
                  </button>
                ))}
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={activePosY}
                  aria-label="Foco vertical del banner"
                  className="te-banner-mgr__slider"
                  onChange={(e) => handlePosChange(Number(e.target.value))}
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="te-banner-mgr__error" role="alert">
          {error}
        </p>
      ) : null}

      {!isDraftMode || activePreviewUrl ? (
        <div className="te-banner-mgr__footer">
          {activePreviewUrl || persistedUrl ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => void handleRemove()}
            >
              Quitar banner
            </Button>
          ) : (
            <span />
          )}
          {!isDraftMode ? (
            <div className="te-banner-mgr__footer-actions">
              {onClose ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={saving}
                  onClick={onClose}
                >
                  Cerrar
                </Button>
              ) : null}
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={saving}
                disabled={saving || !hasChanges || !activePreviewUrl}
                onClick={() => void handleSave()}
              >
                Guardar banner
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
