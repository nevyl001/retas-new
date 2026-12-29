// Shared by the Vercel renderer and the SPA. Only public display fields go into previews.
const { classifyMode, modes } = require("./ogMode.cjs");

const home = {
  title: "Riviera Open · Pádel",
  description: "Tu historial oficial, rankings por club y nacional, ligas y retas sin que se pierda nada.",
  image: "/og-home.png?v=2",
};

function clean(value) {
  return String(value ?? "")
    .replace(/ecosistema|circuito|tu\s+riviera\s+id|#(?:dfc07a|d4ff00)/gi, "")
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u200d\ufe0f\u20e3]/gu, "")
    .replace(/\s+/g, " ").trim();
}

function model(row) {
  switch (row.mode_type || row.modalidad) {
    case "flex_league": return ["Liga Flex", "flex"];
    case "liga": return ["Liga", "liga"];
    case "torneo_express": return ["Torneo Express", "express"];
    default: break;
  }
  const mode = classifyMode(row);
  if ((!mode || mode === "round_robin") && (row.team_config?.championshipEnabled || row.championship_enabled)) {
    return ["Remontada", "remontada"];
  }
  if (mode) return [modes[mode].label, modes[mode].asset];
  switch (row.tournament_format || row.format) {
    case "teams": return ["Reta por equipos", "equipos"];
    case "parejas":
      return ["Parejas fijas", "parejas"];
    case "remontada": return ["Remontada", "remontada"];
    default: return ["Reta", "reta"];
  }
}

function schedule(row, invitation) {
  const raw = row.scheduled_at || row.programado_en || row.fecha || row.fecha_inicio;
  const time = invitation && row.hora_inicio?.slice(0, 5);
  if (!raw) return time;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return time;
  const timeZone = dateOnly ? "UTC" : "America/Mexico_City";
  const day = date.toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone });
  const hour = time || (invitation && !dateOnly && date.toLocaleTimeString("es-MX", {
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone,
  }));
  return [day, hour].filter(Boolean).join(" ");
}

function availability(row) {
  if (["closed", "cancelled", "draft"].includes(row.status) || row.enabled === false) return "";
  const confirmed = Math.max(Number(row.confirmed_count) || 0,
    row.entries?.filter(e => e?.status === "confirmed").length || 0);
  const left = row.capacity > 0 ? row.capacity - confirmed : row.spots_left;
  if (left != null && left <= 0) return "Cupo completo";
  return left > 0 || row.status === "open" ? "Lugar abierto" : "";
}

function buildPublicOg(row, invitation = false) {
  const [label, key] = model(row);
  const name = clean(row.name || row.nombre);
  if (key === "flex" && row.leagueOverview && !invitation) {
    return {
      title: (name || label) + " | Riviera Open",
      description: "Jornadas y ranking de la temporada · Resultados por fecha",
      image: "/og-liga-flex.png?v=1",
    };
  }
  const category = clean(row.category_label || row.nivel || (key === "duelo" ? row.descripcion || row.categoria : row.categoria));
  const venue = row.mostrar_lugar === false ? "" : clean(row.location_label || row.lugar || row.sede);
  const date = schedule(row, invitation);
  const banner = String(row.banner_url || "").trim();
  const specific = Object.values(modes).some(mode => mode.asset === key);
  const image = specific ? "/og-" + (invitation ? "inv-" : "") + key + ".png?v=3"
    : invitation ? "/og-inv-" + key + ".png?v=2" : "/og-reta.png?v=2";
  const title = invitation ? "Convocatoria · " + label
    : [name !== label && name, label].filter(Boolean).join(" · ");
  const fields = invitation ? [availability(row), category, date, venue]
    : ["Marcadores, parejas y tabla", date, venue, category];
  return {
    title: title + " | Riviera Open",
    description: fields.filter(Boolean).join(" · ") || "Convocatoria de " + label,
    image: !invitation && /^https:\/\/[^\s/]+\//i.test(banner) ? banner : image,
  };
}

module.exports = { home, buildPublicOg, cleanPreviewText: clean };
