const { data, uuid } = require("./core");

function enabled() {
  return process.env.RIVIERA_ENROLLMENTS === "true";
}

// Only public event paths. Never forward registration records or arbitrary metadata.
function payload(row) {
  const { id, cta_url: path } = row;
  if (!uuid.test(id) || typeof path !== "string" ||
    (/^\/jugar\//.test(path) && /\d{7}|token|secret|bearer|eyJ[\w-]+\./i.test(path)) || !(
    /^\/jugar\/[\w-]+(?:\.[\w-]+)*$/.test(path) ||
    /^\/public\/(?:(?:duelo-2v2|americano)\/)?[a-f0-9-]{36}$/.test(path) ||
    /^\/public\/liga\/[a-f0-9-]{36}\/jornada\/[1-9]\d*$/.test(path)
  )) return null;
  // Keep free-form event names out of lock screens and push providers.
  return { id, type: "enrollment", cta_url: path,
    title: "Has sido inscrito en una convocatoria" };
}

async function dispatch(db, send) {
  const rows = await data(db.rpc("card_enrollment_batch"));
  return Promise.all(rows.map(row => {
    const notice = payload(row);
    return notice ? send(db, row.subscription, row.id, notice) : "invalid";
  }));
}
module.exports = { enabled, dispatch, payload };
