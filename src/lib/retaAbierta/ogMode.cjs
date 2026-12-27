// Shared by the SPA, Vercel and the Edge resolver. Never infer a mode from a title or opaque slug.
const modes = {
  round_robin: { label: "Round Robin", asset: "round-robin" },
  americano: { label: "Americano", asset: "americano" },
  duelo_2v2: { label: "Duelo 2 vs 2", asset: "duelo" },
};

function normalizeMode(value) {
  const token = String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[\s_-]+/g, "");
  if (/^(?:duelo)?2vs?2$/.test(token)) return "duelo_2v2";
  if (/^(?:padel)?americano(?:dinamico)?$/.test(token)) return "americano";
  if (/^(?:roundrobin|parejas?fijas?)$/.test(token)) return "round_robin";
  return null;
}

function modePath(path) {
  const match = /^\/public\/(?:vista-publica\/)?([^/]+)\/([\w-]+)\/?$/i.exec(path);
  if (!match) return null;
  try {
    const mode = normalizeMode(decodeURIComponent(match[1]));
    return mode ? { mode, id: match[2] } : null;
  } catch {
    return null;
  }
}

function classifyMode(row) {
  // An explicit product wins over a generic tournament format (often round_robin).
  const product = normalizeMode(row.mode_type) || normalizeMode(row.modalidad) || normalizeMode(row.mode);
  if (product) return product;
  return normalizeMode(row.tournament_format) || normalizeMode(row.format) || normalizeMode(row.formato);
}

module.exports = { normalizeMode, classifyMode, modePath, modes };
