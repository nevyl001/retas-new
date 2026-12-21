// Generar el adaptador CommonJS sin depender del soporte TS del servidor.
const fs = require("node:fs");
const ts = require("typescript");
const source = fs.readFileSync(
  "src/lib/rivieraJugadores/profileStats.ts",
  "utf8",
);
const output =
  "// Generado por node api/_wallet/compile-stats.cjs. No editar.\n" +
  ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      removeComments: true,
    },
  }).outputText;
if (require.main === module) fs.writeFileSync("api/_wallet/stats.cjs", output);
module.exports = output;
