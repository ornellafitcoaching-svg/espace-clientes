// Génère calc.js (extrait de js/calc.js) pour les fonctions Edge qui en ont besoin :
//   • assistant-quotidien (récap du matin : alertes bilans / programmes / séances) ;
//   • notif-clientes (notifications des clientes : date du bilan).
// La logique reste écrite UNE seule fois dans js/calc.js → relancer ce script avant
// chaque déploiement de ces fonctions :  node tools/build-calc-suivi.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
await import(path.join(root, "js/calc.js"));
const C = globalThis.Calc;
const KEYS = ["ymd", "today", "parse", "fmt", "daysBetween", "daysFromToday", "seancesStats",
  "dateEffective", "bilanStats", "BILAN_SOURCES", "sansSuivi", "bilanEtat", "dateFin", "suiviStats",
  "programmeStatus", "alertes", "espaceLink", "bilanMsg", "bilanFinMsg", "renouvellementMsg"];
// notif-clientes n'a besoin que de la date du prochain bilan.
const KEYS_NOTIF = ["ymd", "today", "parse", "daysBetween", "daysFromToday", "dateEffective", "bilanStats", "sansSuivi", "bilanEtat"];
const build = (keys) => "// FICHIER GÉNÉRÉ par tools/build-calc-suivi.mjs depuis js/calc.js — ne pas modifier à la main.\n"
  + "window.Calc = {\n" + keys.map((k) => {
    const v = C[k];
    if (v === undefined) throw new Error("Calc." + k + " introuvable");
    return typeof v === "function" ? "  " + v.toString() : `  ${k}: ${JSON.stringify(v)}`;
  }).join(",\n") + "\n};\n";
for (const [fn, keys] of [["assistant-quotidien", KEYS], ["notif-clientes", KEYS_NOTIF]]) {
  const out = build(keys);
  const dest = path.join(root, "supabase/functions", fn, "calc.js");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, out);
  console.log("écrit", dest, out.length, "octets");
}
