// Génère supabase/functions/assistant-quotidien/calc.js : extrait de js/calc.js
// (seulement ce dont le récap du matin a besoin : alertes bilans / programmes / séances).
// La logique reste écrite UNE seule fois dans js/calc.js → relancer ce script avant
// chaque déploiement de assistant-quotidien :  node tools/build-calc-suivi.mjs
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
const parts = KEYS.map((k) => {
  const v = C[k];
  if (v === undefined) throw new Error("Calc." + k + " introuvable");
  return typeof v === "function" ? "  " + v.toString() : `  ${k}: ${JSON.stringify(v)}`;
});
const out = "// FICHIER GÉNÉRÉ par tools/build-calc-suivi.mjs depuis js/calc.js — ne pas modifier à la main.\n"
  + "window.Calc = {\n" + parts.join(",\n") + "\n};\n";
const dest = path.join(root, "supabase/functions/assistant-quotidien/calc.js");
fs.writeFileSync(dest, out);
console.log("écrit", dest, out.length, "octets");
