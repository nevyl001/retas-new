import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  flexConvocatoriaFileName,
  renderFlexConvocatoriaPng,
  selectFlexCardLeaders,
} from "../../lib/ligaFlex/flexConvocatoriaCard";
import type { FlexCardFormat } from "../../lib/ligaFlex/flexConvocatoriaCard";
import {
  buildFlexConvocatoriaMessage,
  flexConvocatoriaStorageKey,
  normalizeFlexClock,
  validateFlexConvocatoria,
} from "../../lib/ligaFlex/flexConvocatoriaMessage";
import type { FlexConvocatoriaTemplate } from "../../lib/ligaFlex/flexConvocatoriaMessage";
import { costoMensajeJornada } from "../../lib/liga/flex/costoJornada";

export type FlexConvocatoriaOption = {
  id: string;
  numero: number;
  estado: string;
};

export type FlexConvocatoriaPlayer = {
  id: string;
  nombre: string;
  fotoUrl?: string | null;
};

export type FlexConvocatoriaStanding = {
  jugadorId: string;
  nombre: string;
  puntos: number;
  jornadasJugadas: number;
  fotoUrl?: string | null;
};

type Props = {
  costoMxn?: number | null;
  ligaId: string;
  ligaNombre?: string;
  jornadaId: string;
  jornadaNumero: number;
  totalJornadas: number;
  fecha: string | null;
  horaInicio: string | null;
  horaFin: string | null;
  sedeDefault: string;
  categoriaDefault: string;
  maxDefault: number;
  confirmados: readonly FlexConvocatoriaPlayer[];
  reservas?: readonly FlexConvocatoriaPlayer[];
  standings: readonly FlexConvocatoriaStanding[];
  publicUrl: string | null;
  jornadas: readonly FlexConvocatoriaOption[];
  nextJornadaId: string | null;
  onSelectJornada: (jornadaId: string) => void;
  scheduleLocked?: boolean;
  onPersistSchedule?: (schedule: {
    fecha: string;
    horaInicio: string;
    horaFin: string;
  }) => Promise<void>;
};

type Draft = {
  minText: string;
  maxText: string;
  fecha: string;
  horaInicio: string;
  horaFin: string;
  sede: string;
  categoria: string;
  categoriaPersonalizada?: boolean;
  includeNumberedList: boolean;
  preloadConfirmed: boolean;
  includeTop3: boolean;
  includeLink: boolean;
  template: FlexConvocatoriaTemplate;
  variations?: Partial<Record<FlexConvocatoriaTemplate, number>>;
};

const TEMPLATES: Array<{ id: FlexConvocatoriaTemplate; label: string }> = [
  { id: "editorial", label: "Motivante" },
  { id: "competitiva", label: "Competitiva" },
  { id: "corta", label: "Corta" },
];

async function copyConvocatoriaText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // El navegador puede bloquear el portapapeles; se intenta el respaldo.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

function wholeNumber(value: string): number {
  if (!/^\d+$/.test(value.trim())) return Number.NaN;
  return Number(value.trim());
}

function readDraft(
  ligaId: string,
  jornadaId: string,
  defaults: Draft
): Draft {
  try {
    const raw = window.localStorage.getItem(
      flexConvocatoriaStorageKey(ligaId, jornadaId)
    );
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Draft>;
    return {
      ...defaults,
      ...parsed,
      // Los borradores antiguos copiaban incluso la categoría predeterminada.
      categoria: parsed.categoriaPersonalizada && typeof parsed.categoria === "string"
        ? parsed.categoria
        : defaults.categoria,
      // El cupo se guarda por jornada en BD; un borrador local nunca lo reemplaza.
      maxText: defaults.maxText,
      // Un borrador antiguo nunca es fuente de la programación oficial.
      fecha: defaults.fecha,
      horaInicio: defaults.horaInicio,
      horaFin: defaults.horaFin,
      template:
        parsed.template === "competitiva" || parsed.template === "corta"
          ? parsed.template
          : defaults.template,
    };
  } catch {
    return defaults;
  }
}

// Una jornada nueva debe arrancar con sus propios datos antes de ejecutar
// los efectos de guardado, incluso si el panel permanece montado.
export function FlexConvocatoriaWhatsAppPanel(props: Props) {
  const storageKey = flexConvocatoriaStorageKey(props.ligaId, props.jornadaId);
  return <JornadaPanel key={storageKey} {...props} messageKey={storageKey + ":mensaje"} />;
}

const JornadaPanel: React.FC<Props & { messageKey: string }> = ({
  messageKey,
  costoMxn,
  ligaId,
  ligaNombre,
  jornadaId,
  jornadaNumero,
  totalJornadas,
  fecha,
  horaInicio,
  horaFin,
  sedeDefault,
  categoriaDefault,
  maxDefault,
  confirmados,
  reservas = [],
  standings,
  publicUrl,
  jornadas,
  nextJornadaId,
  onSelectJornada,
  scheduleLocked = false,
  onPersistSchedule,
}) => {
  const defaults = useMemo<Draft>(
    () => ({
      minText: "8",
      maxText: String(Math.max(1, maxDefault)),
      fecha: fecha ?? "",
      horaInicio: normalizeFlexClock(horaInicio || "19:00", "19:00"),
      horaFin: normalizeFlexClock(horaFin || "21:00", "21:00"),
      sede: sedeDefault,
      categoria: categoriaDefault,
      includeNumberedList: true,
      preloadConfirmed: true,
      includeTop3: true,
      includeLink: true,
      template: "editorial",
    }),
    [categoriaDefault, fecha, horaFin, horaInicio, maxDefault, sedeDefault]
  );
  const [draft, setDraft] = useState<Draft>(() =>
    readDraft(ligaId, jornadaId, defaults)
  );
  const [savedMessage, setSavedMessage] = useState<string | null>(() => {
    try {
      const stored = window.localStorage.getItem(messageKey);
      if (!stored) return stored;
      // Al reabrir un borrador, actualizar solo la línea de costo de la plantilla.
      // No sobrescribir el texto libre del organizador ni el original guardado.
      const costo = costoMensajeJornada(costoMxn);
      return stored.replace(
        /^Costo: (?:Gratis|\$[\d,]+(?:\.\d{2})? MXN por jugador)(\r?\n|$)/gm,
        (_, lineBreak) => costo ? `Costo: ${costo}${lineBreak}` : ""
      );
    } catch {
      return null;
    }
  });
  const [customMessage, setCustomMessage] = useState(savedMessage);
  const [previousText, setPreviousText] = useState<string | null>(null);
  const [messageError, setMessageError] = useState("");
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [imageNote, setImageNote] = useState<string | null>(null);
  const [format, setFormat] = useState<FlexCardFormat>("convocatoria");
  const persistRef = useRef(onPersistSchedule);
  persistRef.current = onPersistSchedule;
  const scheduleEdited = useRef(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleError, setScheduleError] = useState("");

  useEffect(() => {
    scheduleEdited.current = false;
    setScheduleError("");
    setDraft(readDraft(ligaId, jornadaId, defaults));
  }, [defaults, jornadaId, ligaId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        flexConvocatoriaStorageKey(ligaId, jornadaId),
        JSON.stringify({ ...draft, fecha: undefined, horaInicio: undefined, horaFin: undefined })
      );
    } catch {
      // Si el navegador bloquea el almacenamiento, aún se puede editar y copiar.
    }
  }, [draft, jornadaId, ligaId]);

  const minJugadores = wholeNumber(draft.minText);
  const maxJugadores = wholeNumber(draft.maxText);
  const validation = validateFlexConvocatoria({
    minJugadores,
    maxJugadores,
    horaInicio: draft.horaInicio,
    horaFin: draft.horaFin,
    confirmados: confirmados.map((player) => player.nombre),
  });

  useEffect(() => {
    if (scheduleLocked) scheduleEdited.current = false;
    if (!scheduleEdited.current || !validation.ok || !/^\d{4}-\d{2}-\d{2}$/.test(draft.fecha)) return;
    if (draft.fecha === defaults.fecha && draft.horaInicio === defaults.horaInicio &&
        draft.horaFin === defaults.horaFin) {
      scheduleEdited.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      const persist = persistRef.current;
      if (!persist || !scheduleEdited.current) return;
      scheduleEdited.current = false;
      setSavingSchedule(true);
      void persist({
        fecha: draft.fecha,
        horaInicio: draft.horaInicio,
        horaFin: draft.horaFin,
      }).catch(() => {
        setScheduleError("No se pudo guardar el horario. Verifica la configuración antes de compartir.");
      }).finally(() => setSavingSchedule(false));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [defaults, draft.fecha, draft.horaFin, draft.horaInicio, scheduleLocked, validation.ok]);

  const leaders = selectFlexCardLeaders(
    standings.map((row) => ({
      nombre: row.nombre,
      puntos: row.puntos,
      jornadasJugadas: row.jornadasJugadas,
      fotoUrl: row.fotoUrl,
    }))
  );
  const generated = buildFlexConvocatoriaMessage({
    costoMxn,
    ligaNombre,
    jornadaNumero,
    totalJornadas,
    categoria: draft.categoria,
    sede: draft.sede,
    fecha: draft.fecha,
    horaInicio: draft.horaInicio,
    horaFin: draft.horaFin,
    minJugadores: Number.isInteger(minJugadores) ? minJugadores : 0,
    maxJugadores: Math.max(1, maxDefault),
    confirmados: confirmados.map((player) => player.nombre),
    reservas: reservas.map((player) => player.nombre),
    standings: standings.map((row) => ({
      nombre: row.nombre,
      puntos: row.puntos,
    })),
    includeNumberedList: draft.includeNumberedList,
    preloadConfirmed: draft.preloadConfirmed,
    includeTop3: draft.includeTop3 && leaders.leaders.length > 0,
    includeLink: draft.includeLink,
    publicUrl,
    template: draft.template,
    variation: draft.variations?.[draft.template],
  });
  const message = customMessage ?? generated;
  const dirty = message !== savedMessage &&
    (customMessage !== null || draft.variations?.[draft.template] != null);
  const canCopy = validation.ok && Boolean(message.trim());

  function nextMessage(template: FlexConvocatoriaTemplate) {
    if (customMessage !== null) setPreviousText(customMessage);
    setCustomMessage(null);
    setDraft((current) => {
      const last = current.variations?.[template] ?? (template === current.template ? 0 : -1);
      return {
        ...current,
        template,
        variations: {
          ...current.variations,
          [template]: Number.isSafeInteger(last) && last >= -1 ? last + 1 : 0,
        },
      };
    });
    setMessageError("");
    setCopied(false);
    if (messageRef.current) messageRef.current.scrollTop = 0;
  }

  function restoreText() {
    setCustomMessage(previousText);
    setPreviousText(null);
    setMessageError("");
    setCopied(false);
  }

  function saveMessage() {
    if (!dirty || !message.trim()) return;
    try {
      window.localStorage.setItem(messageKey, message);
      setSavedMessage(message);
      setCustomMessage(message);
      setPreviousText(null);
      setMessageError("");
    } catch {
      setMessageError("No se pudo guardar en este navegador. Copia el texto antes de salir.");
    }
  }

  function resetMessage() {
    if (!window.confirm("¿Descartar el texto personalizado de esta jornada y volver a la plantilla automática?")) return;
    try {
      if (savedMessage !== null) window.localStorage.removeItem(messageKey);
      setSavedMessage(null);
      setCustomMessage(null);
      setMessageError("");
      setCopied(false);
    } catch {
      setMessageError("No se pudo restablecer la plantilla en este navegador.");
    }
  }
  const fileName = flexConvocatoriaFileName(jornadaNumero, format);

  // No compartir la versión anterior mientras se regeneran los datos de la liga.
  useEffect(() => {
    setPreviewBlob(null);
    setPreviewUrl(null);
  }, [ligaNombre, draft.categoria]);

  useEffect(() => {
    if (!validation.ok) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const blob = await renderFlexConvocatoriaPng({
            format,
            ligaNombre,
            jornadaNumero,
            categoria: draft.categoria,
            sede: draft.sede,
            fecha: draft.fecha,
            horaInicio: draft.horaInicio,
            horaFin: draft.horaFin,
            minJugadores,
            maxJugadores,
            domain: window.location.host || "rivieraopen.com",
            standings: standings.map((row) => ({
              nombre: row.nombre,
              puntos: row.puntos,
              jornadasJugadas: row.jornadasJugadas,
              fotoUrl: row.fotoUrl,
              detalle: `${row.jornadasJugadas} JJ`,
            })),
          });
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          setPreviewUrl((current) => {
            if (current) URL.revokeObjectURL(current);
            return url;
          });
          setPreviewBlob(blob);
          setImageNote(leaders.notice);
        } catch {
          if (!cancelled) {
            setImageNote("No se pudo preparar la imagen. Intenta de nuevo.");
          }
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    draft.categoria,
    draft.fecha,
    draft.horaFin,
    draft.horaInicio,
    draft.sede,
    format,
    jornadaNumero,
    ligaNombre,
    leaders.notice,
    maxJugadores,
    minJugadores,
    standings,
    validation.ok,
  ]);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl]
  );

  const patch = (partial: Partial<Draft>) => {
    if ("fecha" in partial || "horaInicio" in partial || "horaFin" in partial) {
      scheduleEdited.current = true;
      setScheduleError("");
    }
    setDraft((current) => ({ ...current, ...partial }));
  };

  const copyMessage = async () => {
    if (!canCopy) return;
    const area = messageRef.current;
    const text = (area?.value ?? message).replace(/\r\n/g, "\n");
    const copiedOk = await copyConvocatoriaText(text);
    if (copiedOk) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      setImageNote(null);
      return;
    }
    area?.focus();
    area?.select();
    setImageNote("No se pudo copiar solo. El mensaje ya está seleccionado: cópialo y pégalo en WhatsApp.");
  };

  const download = () => {
    if (!previewUrl) return;
    const link = document.createElement("a");
    link.href = previewUrl;
    link.download = fileName;
    link.click();
  };

  const copyImage = async () => {
    if (!previewBlob) return;
    const clipboard = navigator.clipboard as
      | (Clipboard & {
          write?: (items: ClipboardItem[]) => Promise<void>;
        })
      | undefined;
    if (!clipboard?.write || typeof ClipboardItem === "undefined") {
      setImageNote("Tu navegador no permite copiar la imagen. Usa Descargar PNG.");
      return;
    }
    try {
      await clipboard.write([
        new ClipboardItem({ "image/png": previewBlob }),
      ]);
      setImageNote("Imagen copiada.");
    } catch {
      setImageNote("Tu navegador no permite copiar la imagen. Usa Descargar PNG.");
    }
  };

  const shareImage = async () => {
    if (!validation.ok || !previewBlob) return;
    const file = new File([previewBlob], fileName, { type: "image/png" });
    const canShare = navigator.canShare?.({ files: [file] }) ?? false;
    if (canShare && navigator.share) {
      try {
        await navigator.share({ files: [file], text: message });
        return;
      } catch {
        return;
      }
    }
    setImageNote(
      "En escritorio, descarga o copia la imagen y pégala directamente en el chat de WhatsApp."
    );
  };

  const copyButton = (
    <button
      type="button"
      className="liga-flex-wa__copy"
      disabled={!canCopy}
      onClick={() => void copyMessage()}
    >
      {copied ? "✓ Copiado" : "Copiar mensaje"}
    </button>
  );

  return (
    <details className="liga-flex-wa" data-testid="flex-convocatoria-whatsapp" open>
      <summary>
        <span>Convocatoria WhatsApp</span>
        <span className="liga-flex-wa__summary-hint">Mensaje listo para pegar</span>
      </summary>
      <div className="liga-flex-wa__body">
        <div className="liga-flex-wa__actions liga-flex-wa__actions--send">
          {copyButton}
          <p
            className={`liga-flex-wa__status${validation.ok ? "" : " is-invalid"}`}
            aria-live="polite"
          >
            {validation.ok ? validation.status : validation.errors[0]}
          </p>
        </div>

        <div className="liga-flex-wa__layout">
        <div className="liga-flex-wa__settings">
        <p className="liga-flex-wa__group-title">Datos de la jornada</p>
        <div className="liga-flex-wa__jornada">
          <label htmlFor="flex-wa-jornada">Jornada</label>
          <select
            id="flex-wa-jornada"
            value={jornadaId}
            onChange={(event) => onSelectJornada(event.target.value)}
          >
            {jornadas.map((option) => (
              <option key={option.id} value={option.id}>
                Jornada {option.numero}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!nextJornadaId || nextJornadaId === jornadaId}
            onClick={() => {
              if (nextJornadaId) onSelectJornada(nextJornadaId);
            }}
          >
            Siguiente jornada
          </button>
        </div>

        <div className="liga-flex-wa__grid">
          <label>
            Fecha
            <input
              type="date"
              disabled={scheduleLocked || savingSchedule}
              value={draft.fecha}
              onChange={(event) => patch({ fecha: event.target.value })}
            />
          </label>
          <label>
            Inicio
            <input
              type="time"
              disabled={scheduleLocked || savingSchedule}
              value={draft.horaInicio}
              onChange={(event) =>
                patch({
                  horaInicio: normalizeFlexClock(event.target.value, draft.horaInicio),
                })
              }
            />
          </label>
          <label>
            Cierre
            <input
              type="time"
              disabled={scheduleLocked || savingSchedule}
              value={draft.horaFin}
              onChange={(event) =>
                patch({
                  horaFin: normalizeFlexClock(event.target.value, draft.horaFin),
                })
              }
            />
          </label>
          <label>
            Sede
            <input
              value={draft.sede}
              onChange={(event) => patch({ sede: event.target.value })}
            />
          </label>
          <label className="liga-flex-wa__wide">
            Categoría
            <input
              value={draft.categoria}
              onChange={(event) => patch({
                categoria: event.target.value,
                categoriaPersonalizada: event.target.value.trim() !== categoriaDefault.trim(),
              })}
            />
          </label>
        </div>

        {scheduleError && <p className="liga-flex-wa__note" role="alert">{scheduleError}</p>}
        <p className="liga-flex-wa__group-title">Qué incluye el mensaje</p>
        <div className="liga-flex-wa__toggles">
          <label>
            <input
              type="checkbox"
              checked={draft.includeNumberedList}
              onChange={(event) =>
                patch({ includeNumberedList: event.target.checked })
              }
            />
            Incluir lista numerada
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.preloadConfirmed}
              disabled={!draft.includeNumberedList}
              onChange={(event) =>
                patch({ preloadConfirmed: event.target.checked })
              }
            />
            Precargar confirmados
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.includeTop3}
              disabled={leaders.leaders.length === 0}
              onChange={(event) => patch({ includeTop3: event.target.checked })}
            />
            Incluir Top 3
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.includeLink}
              disabled={!publicUrl}
              onChange={(event) => patch({ includeLink: event.target.checked })}
            />
            Incluir enlace público
          </label>
        </div>

        <p className="liga-flex-wa__group-title">Tono del mensaje</p>
        <div className="liga-flex-wa__templates" role="group" aria-label="Plantilla">
          {TEMPLATES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={draft.template === item.id}
              className={draft.template === item.id ? "is-active" : ""}
              onClick={() => nextMessage(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        </div>

        <div className="liga-flex-wa__preview-col">
          <div className="liga-flex-wa__preview-heading">
            <p className="liga-flex-wa__group-title">Vista previa para WhatsApp</p>
            <button type="button" onClick={() => nextMessage(draft.template)}>
              Otra versión
            </button>
          </div>
          <div className="liga-flex-wa__bubble">
            <textarea
              ref={messageRef}
              aria-label="Mensaje de convocatoria"
              value={message}
              onChange={(event) => {
                setCustomMessage(event.target.value);
                setMessageError("");
                setCopied(false);
              }}
            />
          </div>
          <p className="liga-flex-wa__note" role="status">
            {messageError || (
              customMessage === null ? "Toca el mismo tono para generar otra versión."
              : !message.trim() ? "Escribe un mensaje para guardarlo."
              : dirty ? "Cambios sin guardar · Solo en este navegador"
              : "Mensaje guardado en este navegador · No se actualiza automáticamente"
            )}
          </p>
          <div className="liga-flex-wa__preview-actions">
            <button type="button" className="liga-flex-wa__reset"
              disabled={customMessage === null && previousText === null}
              onClick={previousText === null ? resetMessage : restoreText}>
              {previousText === null ? "Restablecer plantilla" : "Volver a mi texto"}
            </button>
            <button type="button" className="liga-flex-wa__save"
              disabled={!dirty || !message.trim()} onClick={saveMessage}>
              Guardar mensaje
            </button>
            {copyButton}
          </div>
        </div>
        </div>

        <details className="liga-flex-wa__image">
          <summary>Imagen PNG del Top 3</summary>
          <div className="liga-flex-wa__formats" role="group" aria-label="Formato de imagen">
            <button
              type="button"
              aria-pressed={format === "convocatoria"}
              className={format === "convocatoria" ? "is-active" : ""}
              onClick={() => setFormat("convocatoria")}
            >
              Convocatoria + Top 3
            </button>
            <button
              type="button"
              aria-pressed={format === "top3"}
              className={format === "top3" ? "is-active" : ""}
              onClick={() => setFormat("top3")}
            >
              Solo Top 3
            </button>
          </div>
          {leaders.notice ? <p className="liga-flex-wa__note">{leaders.notice}</p> : null}
          {previewUrl ? (
            <img className="liga-flex-wa__preview" src={previewUrl} alt="Vista previa de la convocatoria" />
          ) : null}
          <div className="liga-flex-wa__actions">
            <button type="button" disabled={!previewUrl} onClick={download}>
              Descargar PNG
            </button>
            <button type="button" disabled={!previewBlob} onClick={() => void copyImage()}>
              Copiar imagen
            </button>
            <button type="button" disabled={!validation.ok || !previewBlob} onClick={() => void shareImage()}>
              Compartir
            </button>
          </div>
        </details>
        {imageNote ? (
          <p className="liga-flex-wa__note" aria-live="polite">
            {imageNote}
          </p>
        ) : null}
      </div>
    </details>
  );
};
