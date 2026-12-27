// El historial visible está limitado a 5 filas en ESSENTIAL y 25 en BLACK.
// Los sellos corresponden al saldo mensual, aunque se hayan leído los avisos.
async function readCycleCheckins(db, session, credential, state) {
  const { used, reset } = state || {};
  const { riviera_id: rid, official_player_key: player } = credential || {};
  if (!session || !rid || !Number.isSafeInteger(used) || used <= 0 ||
      !/^\d{4}-(0[1-9]|1[012])-01$/.test(reset)) return [];

  const limit = Math.min(used, 30);
  const month = new Date(reset + "T00:00:00Z");
  month.setUTCMonth(month.getUTCMonth() - 1);
  const start = month.toISOString().slice(0, 10);
  // Los ciclos usan hora del centro de México (UTC−06 en los meses de operación).
  const from = start + "T00:00:00-06:00";
  const until = reset + "T00:00:00-06:00";
  const stamps = [];
  try {
    const history = await db.rpc("wallet_activity", {
      p_actor: null, p_scope: "player", p_session: session,
      p_filter: { rid, start, offset: 0 },
    });
    if (history.error || !history.data) return [];
    for (const row of history.data.rows || []) {
      const time = Date.parse(row.visited_at);
      if (!row.id || row.voided_at || !row.name?.trim() ||
          !(time >= Date.parse(from) && time < Date.parse(until))) continue;
      stamps.push({ id: row.id, at: row.visited_at, name: row.name.trim(), method: row.method });
      if (stamps.length === limit) return stamps;
    }
    if (!player) return stamps;

    // Solo la identidad de la credencial verificada por el servidor.
    const visits = await db.from("wallet_visits")
      .select("id,club,visited_at,method,via_wallet")
      .eq("player_key", player).is("voided_at", null)
      .gte("visited_at", from).lt("visited_at", until)
      .order("visited_at", { ascending: false }).order("id")
      .limit(limit);
    if (visits.error || !visits.data) return stamps;
    const names = new Map(stamps.map(s => [s.id, s.name]));
    for (const notice of state.validations || []) {
      if (notice.name?.trim() && !names.has(notice.id)) names.set(notice.id, notice.name.trim());
    }
    const clubs = new Map();
    for (const visit of visits.data) {
      const name = names.get(visit.id);
      if (name) clubs.set(visit.club, name);
    }
    const missing = new Set(visits.data.map(v => v.club).filter(id => id && !clubs.has(id)));
    await Promise.all([...missing].map(async id => {
      const result = await db.rpc("get_organizador_display_name", { p_organizador_id: id });
      if (!result.error && result.data?.trim()) clubs.set(id, result.data.trim());
    }));
    return visits.data.map(v => ({
      id: v.id, at: v.visited_at, name: names.get(v.id) || clubs.get(v.club) || "",
      method: v.via_wallet ? "wallet" : v.method,
    }));
  } catch {
    return stamps;
  }
}

module.exports = { readCycleCheckins };
