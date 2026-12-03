#!/usr/bin/env node
"use strict";
const path = require("path");
const fs = require("fs");

const distCli = path.join(__dirname, "..", "dist", "cli.js");
if (!fs.existsSync(distCli)) {
  console.error(
    "rivieracam-connector: falta dist/. Ejecuta: cd tools/rivieracam-connector && npm i && npm run build"
  );
  process.exit(1);
}
require(distCli)
  .main(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
