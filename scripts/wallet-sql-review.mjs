// Inventario local. No necesita acceso al catálogo remoto.
import { readFileSync } from "node:fs";
import { scanSql, stripCommentsAndStrings } from "./scan-unsafe-sql.mjs";
const sql = stripCommentsAndStrings(
  readFileSync("supabase/baseline/public-schema.sql", "utf8"),
);
const dependencies = new Set([
  "admin_users",
  "riviera_jugadores",
  "riviera_official_player_identity",
  "riviera_official_player_profile_link",
  "coach_student_account_links",
  "check_rate_limit",
  "riviera_ranking_posicion_sitio_oficial_global",
  "_edge_rate_limits",
  "is_master_admin",
]);
const functions = [
  ...sql.matchAll(
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION[\s\S]*?\$(?:[a-zA-Z_]*)\$[\s\S]*?\$(?:[a-zA-Z_]*)\$/gi,
  ),
];
const rows = [];
function record(rule, kind, name, block, body) {
  const used = [...dependencies].filter((d) =>
    new RegExp("\\b" + d + "\\b", "i").test(body),
  );
  const status = dependencies.has(name)
    ? "directo"
    : used.length
      ? "referencia"
      : "sin coincidencia directa";
  const path = /SET\s+"?search_path"?\s+(TO|=)/i.test(block);
  rows.push([
    rule,
    kind,
    name,
    status,
    used.join(" "),
    rule === "SEC004" ? (path ? "declarada" : "revisar") : "-",
  ]);
}
for (const m of sql.matchAll(
  /GRANT\s+((?:INSERT|UPDATE|DELETE|ALL)(?:\s*,\s*(?:INSERT|UPDATE|DELETE|ALL))*)\s+ON\s+([^;]*?)\bTO\s+([^;]*)/gi,
)) {
  if (!/\banon\b/i.test(m[3])) continue;
  const [, kind, name] = m[2].match(/^(\w+)\s+"public"\."([^"]+)"/i) || [];
  if (!name) {
    record("SEC003", m[2].trim(), "DEFAULT PRIVILEGES", m[0], "");
    continue;
  }
  const body =
    kind === "FUNCTION"
      ? functions
          .filter((f) =>
            f[0].startsWith(
              'CREATE OR REPLACE FUNCTION "public"."' + name + '"(',
            ),
          )
          .map((f) => f[0])
          .join(" ")
      : "";
  record("SEC003", kind, name, m[0], body);
}
for (const [block] of functions) {
  if (!/SECURITY\s+DEFINER/i.test(block) || /SET\s+search_path/i.test(block))
    continue;
  const name = block.match(/FUNCTION\s+"public"\."([^"]+)"/i)?.[1];
  if (!name) throw Error("Revisar formato de función");
  record("SEC004", "FUNCTION", name, block, block);
}
if (
  rows.length !==
  scanSql(readFileSync("supabase/baseline/public-schema.sql", "utf8")).filter(
    (f) => ["SEC-003", "SEC-004"].includes(f.rule),
  ).length
)
  throw Error("El inventario difiere del analizador");
process.stdout.write(
  [["regla", "tipo", "objeto", "alcance", "dependencias", "ruta"], ...rows]
    .map((row) => row.join("\t"))
    .join("\n") + "\n",
);
