import {
  GAME_MODES,
  type GameModeConfig,
  type GameModeId,
} from "../../components/home/gameModesConfig";
import { isGameModeEnabled } from "./organizadorGameModes";

export type AccountPlanTier = "ESSENTIAL" | "PRO" | "BLACK";

export interface UpgradeModuleDetail {
  id: GameModeId;
  title: string;
  tagline: string;
  highlights: readonly string[];
}

export const UPGRADE_MODULE_DETAILS: Record<GameModeId, UpgradeModuleDetail> = {
  "reta-equipos": {
    id: "reta-equipos",
    title: "Reta por Equipos",
    tagline: "Organiza retas competitivas con parejas agrupadas por equipos.",
    highlights: [
      "Armado ágil de equipos y rotación de cruces por cancha",
      "Marcadores en vivo y vista pública para jugadores",
      "Resultados sincronizados con el historial del club",
    ],
  },
  "round-robin": {
    id: "round-robin",
    title: "Round Robin",
    tagline: "Formato todos contra todos con tabla en tiempo real.",
    highlights: [
      "Rol automático de partidos y asignación de canchas",
      "Clasificación inmediata por puntos y diferencia de games",
      "Convocatoria y enlaces públicos listos para WhatsApp",
    ],
  },
  americano: {
    id: "americano",
    title: "Reta Pádel Americano",
    tagline: "Rotación dinámica de parejas ronda a ronda.",
    highlights: [
      "Emparejamiento inteligente en cada ronda",
      "Ranking individual en vivo y pantalla para canchas",
      "Integración directa con el registro de jugadores",
    ],
  },
  "duelo-2v2": {
    id: "duelo-2v2",
    title: "Duelo 2 vs 2",
    tagline: "Partidos directos entre dos parejas del registro oficial.",
    highlights: [
      "Registro rápido de parejas y captura de marcador",
      "Suma directa al ranking y evolución de nivel del club",
      "Historial verificado en la ficha pública de cada jugador",
    ],
  },
  "mini-torneo": {
    id: "mini-torneo",
    title: "Torneos",
    tagline: "Torneos completos con fase de grupos, eliminatoria y vista pública.",
    highlights: [
      "Grupos automáticos, horarios, canchas y llaves de eliminatoria",
      "Vista para jugadores con flyer, parejas y tablas en vivo",
      "Resultados y puntos conectados al ranking de tu club",
    ],
  },
  liga: {
    id: "liga",
    title: "Liga",
    tagline: "Temporadas por jornadas con Riviera League Flex y tabla general.",
    highlights: [
      "Convocatorias inteligentes por jornada con lista de espera",
      "Tabla acumulada, podio Top 3 y calendario de temporada",
      "Pantalla en vivo para canchas y ficha histórica por jugador",
    ],
  },
};

export interface AccountPlanSummary {
  tier: AccountPlanTier;
  tierLabel: string;
  activeCount: number;
  totalCount: number;
  activeModes: GameModeConfig[];
  lockedModes: GameModeConfig[];
  hasCustomBranding: boolean;
  resolved: boolean;
}

export function deriveAccountPlanSummary(input: {
  enabledModes?: Record<GameModeId, boolean> | null;
  loading?: boolean;
  isClubBranded?: boolean;
  premiumBrandingEnabled?: boolean;
}): AccountPlanSummary {
  const {
    enabledModes = null,
    loading = false,
    isClubBranded = false,
    premiumBrandingEnabled = false,
  } = input;

  const hasCustomBranding = Boolean(isClubBranded || premiumBrandingEnabled);
  const totalCount = GAME_MODES.length;

  const activeModes: GameModeConfig[] = [];
  const lockedModes: GameModeConfig[] = [];

  for (const mode of GAME_MODES) {
    if (isGameModeEnabled(enabledModes, mode.id)) {
      activeModes.push(mode);
    } else {
      lockedModes.push(mode);
    }
  }

  const activeCount = activeModes.length;
  const resolved = !loading || enabledModes !== null;

  let tier: AccountPlanTier = "ESSENTIAL";
  if (lockedModes.length === 0 && hasCustomBranding) {
    tier = "BLACK";
  } else if (hasCustomBranding || activeCount >= 4) {
    tier = "PRO";
  }

  return {
    tier,
    tierLabel: tier,
    activeCount,
    totalCount,
    activeModes,
    lockedModes,
    hasCustomBranding,
    resolved,
  };
}
