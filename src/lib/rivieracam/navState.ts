/**
 * Dirección recuperable de Riviera Cam.
 *
 * Toda pantalla del jugador vive bajo `/rivieracam` y se describe con parámetros de
 * consulta que SOLO contienen datos de navegación (IDs del catálogo autorizado, vista,
 * fecha y hora civil). Nunca credenciales, correo, tokens ni URLs privadas de video.
 *
 *   /rivieracam                                   → selector de club
 *   /rivieracam?club=<id>                         → canchas del club
 *   /rivieracam?club=<id>&cancha=<id>&camara=<id>&vista=directo[&fecha=&hora=]
 *   (grabaciones/reproductor se resuelven al reproductor único de cancha)
 *
 * `camara` es el `assignmentId` de la cámara publicada para esa cancha.
 */
import type { RivieraCamClub } from "./types";
import { RIVIERACAM_TIMELINE_START_MIN, RIVIERACAM_TIMELINE_END_MIN } from "./types";
import { civilDateInTimeZone, shiftCivilDate } from "./coverageUtils";

export const RIVIERACAM_BASE_PATH = "/rivieracam";

export type RivieraCamView = "clubs" | "courts" | "find" | "live" | "player";

/** Pantalla ya validada contra el catálogo autorizado. */
export type RivieraCamNav = {
  view: RivieraCamView;
  clubId: string | null;
  courtId: string | null;
  /** assignmentId de la cámara (o null en canchas sin cámara). */
  cameraId: string | null;
  /** Fecha civil AAAA-MM-DD (solo grabaciones / reproductor). */
  date: string | null;
  /** Minutos desde 00:00 (solo grabaciones / reproductor). */
  minutes: number | null;
  /** Duración del partido en minutos (60 / 90 / 120). */
  duration?: 60 | 90 | 120 | null;
};

/** Lo pedido por la URL, aún sin validar contra el catálogo. */
export type RivieraCamRequest = {
  /** `court` = hay cancha pero ninguna vista explícita (se decide al validar). */
  view: "clubs" | "courts" | "court" | "find" | "live" | "player";
  clubId: string | null;
  courtId: string | null;
  cameraId: string | null;
  date: string | null;
  minutes: number | null;
  duration?: 60 | 90 | 120 | null;
};

/** Parámetros que administra este módulo (el resto de la query se conserva). */
export const RIVIERACAM_NAV_PARAMS = [
  "club",
  "cancha",
  "camara",
  "vista",
  "fecha",
  "hora",
  "duracion",
] as const;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})$/;

const VISTA_TO_VIEW: Record<string, "live" | "find" | "player"> = {
  directo: "live",
  grabaciones: "find",
  reproductor: "player",
};

const VIEW_TO_VISTA: Partial<Record<RivieraCamView, string>> = {
  live: "directo",
  find: "grabaciones",
  player: "reproductor",
};

function cleanId(raw: string | null): string | null {
  if (!raw) return null;
  const v = raw.trim();
  return ID_RE.test(v) ? v : null;
}

function cleanDate(raw: string | null): string | null {
  if (!raw) return null;
  const m = DATE_RE.exec(raw.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function cleanMinutes(raw: string | null): number | null {
  if (!raw) return null;
  const m = TIME_RE.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  const total = h * 60 + min;
  return Math.min(
    RIVIERACAM_TIMELINE_END_MIN - 1,
    Math.max(RIVIERACAM_TIMELINE_START_MIN, total)
  );
}

function cleanDuration(raw: string | null): 60 | 90 | 120 | null {
  if (!raw) return null;
  const n = Number(raw.trim());
  if (n === 60 || n === 90 || n === 120) return n;
  return null;
}

function minutesLabel(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** ¿La query trae alguna selección de navegación? */
export function hasRivieraCamNavParams(search: string): boolean {
  const sp = new URLSearchParams(search);
  return RIVIERACAM_NAV_PARAMS.some((k) => sp.has(k));
}

/** Lee la dirección actual sin validar contra el catálogo. */
export function parseRivieraCamSearch(search: string): RivieraCamRequest {
  const sp = new URLSearchParams(search);
  const clubId = cleanId(sp.get("club"));
  const courtId = clubId ? cleanId(sp.get("cancha")) : null;
  const cameraId = courtId ? cleanId(sp.get("camara")) : null;
  const vistaRaw = (sp.get("vista") || "").trim().toLowerCase();
  const vista = VISTA_TO_VIEW[vistaRaw] || null;

  const base = {
    clubId,
    courtId,
    cameraId,
    date: null as string | null,
    minutes: null as number | null,
    duration: null as 60 | 90 | 120 | null,
  };

  if (!clubId) return { ...base, view: "clubs" };
  if (!courtId) return { ...base, view: "courts" };
  if (!vista) return { ...base, view: "court" };
  return {
    ...base,
    view: vista,
    date: cleanDate(sp.get("fecha")),
    minutes: cleanMinutes(sp.get("hora")),
    duration: cleanDuration(sp.get("duracion")),
  };
}

export type ResolvedRivieraCamNav = {
  nav: RivieraCamNav;
  /** `true` si hubo que bajar a un nivel autorizado más cercano. */
  degraded: boolean;
};

const CLUBS_NAV: RivieraCamNav = {
  view: "clubs",
  clubId: null,
  courtId: null,
  cameraId: null,
  date: null,
  minutes: null,
  duration: null,
};

/**
 * Valida lo pedido contra el catálogo autorizado y devuelve la pantalla a mostrar.
 * - Club inexistente / sin acceso → selector de club.
 * - Cancha o cámara retirada → canchas del club.
 * - Cancha sin cámara → sigue siendo seleccionable (pantalla de grabaciones).
 */
export function resolveRivieraCamNav(
  request: RivieraCamRequest,
  clubs: readonly RivieraCamClub[]
): ResolvedRivieraCamNav {
  if (request.view === "clubs" || !request.clubId) {
    return { nav: CLUBS_NAV, degraded: false };
  }

  const club = clubs.find((c) => c.id === request.clubId);
  if (!club) return { nav: CLUBS_NAV, degraded: true };

  const courtsNav: RivieraCamNav = {
    ...CLUBS_NAV,
    view: "courts",
    clubId: club.id,
  };
  if (request.view === "courts" || !request.courtId) {
    return { nav: courtsNav, degraded: false };
  }

  const court = club.courts.find((c) => c.id === request.courtId);
  if (!court) return { nav: courtsNav, degraded: true };

  const cams = court.cameras || [];
  const primary = cams.find((c) => c.isPrimary) || cams[0] || null;
  let camera = null as (typeof cams)[number] | null;
  if (request.cameraId) {
    camera =
      cams.find(
        (c) => c.assignmentId === request.cameraId || c.id === request.cameraId
      ) || null;
    if (!camera) return { nav: courtsNav, degraded: true };
  }

  let degraded = false;
  camera = camera || primary;
  const today = civilDateInTimeZone(club.timeZone || "America/Mexico_City");
  const oldestDate = shiftCivilDate(today, -2);
  const dateWithinWindow =
    request.date != null &&
    request.date >= oldestDate &&
    request.date <= today;

  // Regla del flujo:
  // - URL con solo club+cancha (`court`) o `vista=grabaciones` (`find`) -> selector («¿A qué hora jugaste?»).
  // - `vista=reproductor` (`player`) -> solo restaura el reproductor si trae replay confirmado y vigente (48 h).
  // - `vista=directo` (`live`) -> directo explícito cuando la cámara lo soporta.
  let view: RivieraCamView = "find";
  let keepDate = request.date;
  let keepMinutes = request.minutes;
  let keepDuration = request.duration ?? null;

  if (request.view === "court") {
    view = "find";
    keepDate = null;
    keepMinutes = null;
    keepDuration = null;
  } else if (request.view === "find") {
    view = "find";
    if (request.date != null && !dateWithinWindow) {
      keepDate = null;
      degraded = true;
    }
  } else if (request.view === "player") {
    const validConfirmed =
      Boolean(camera?.assignmentId) &&
      dateWithinWindow &&
      request.minutes != null &&
      request.minutes >= RIVIERACAM_TIMELINE_START_MIN &&
      request.minutes < RIVIERACAM_TIMELINE_END_MIN;
    if (validConfirmed) {
      view = "player";
    } else {
      view = "find";
      if (request.date != null && !dateWithinWindow) {
        keepDate = null;
      }
      degraded = true;
    }
  } else if (request.view === "live") {
    view = camera?.assignmentId ? "live" : "find";
  } else {
    view = "find";
  }

  const keepTimeline =
    view === "live" || view === "find" || view === "player";
  return {
    nav: {
      view,
      clubId: club.id,
      courtId: court.id,
      cameraId: camera?.assignmentId || null,
      date: keepTimeline ? keepDate : null,
      minutes: keepTimeline ? keepMinutes : null,
      duration: keepTimeline ? keepDuration : null,
    },
    degraded,
  };
}

/**
 * Dirección canónica para una pantalla. `currentSearch` aporta los parámetros ajenos
 * a la navegación (p. ej. banderas de revisión local) para no perderlos.
 */
export function buildRivieraCamUrl(
  nav: RivieraCamNav,
  currentSearch = ""
): string {
  const out = new URLSearchParams();
  if (nav.clubId && nav.view !== "clubs") {
    out.set("club", nav.clubId);
    if (nav.courtId && nav.view !== "courts") {
      out.set("cancha", nav.courtId);
      if (nav.cameraId) out.set("camara", nav.cameraId);
      const vista = VIEW_TO_VISTA[nav.view];
      if (vista) out.set("vista", vista);
      if (nav.view === "live" || nav.view === "find" || nav.view === "player") {
        if (nav.date) out.set("fecha", nav.date);
        if (nav.minutes != null) out.set("hora", minutesLabel(nav.minutes));
        if (nav.duration === 60 || nav.duration === 90 || nav.duration === 120) {
          out.set("duracion", String(nav.duration));
        }
      }
    }
  }
  const keep = new URLSearchParams(currentSearch);
  RIVIERACAM_NAV_PARAMS.forEach((k) => keep.delete(k));
  keep.forEach((value, key) => out.append(key, value));
  const qs = out.toString();
  return qs ? `${RIVIERACAM_BASE_PATH}?${qs}` : RIVIERACAM_BASE_PATH;
}
