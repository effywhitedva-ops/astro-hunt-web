// Verifica que la capa de decisión portada a JavaScript reproduce la caja publicada
// (triage_box) de cada objetivo de los tres conjuntos v3.6. No modifica nada.
const fs = require("fs"), path = require("path");
const D = require(path.join(__dirname, "../js/decision.js"));
const data = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/astro_hunt_v36.json"), "utf8"));
let tot = 0, ok = 0;
const report = {};
for (const [set, rows] of Object.entries(data.sets)) {
  let m = 0; const mism = [];
  for (const r of rows) {
    const res = D.replay(r, data.config);
    if (res.box === r.triage_box) m++; else mism.push({ toi: r.toi, published: r.triage_box, js: res.box, decided_by: r.decided_by });
  }
  report[set] = { match: m, n: rows.length, mismatches: mism };
  tot += rows.length; ok += m;
}
report.total = { match: ok, n: tot };
console.log(JSON.stringify(report, null, 1));
