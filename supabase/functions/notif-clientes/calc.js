// FICHIER GÉNÉRÉ par tools/build-calc-suivi.mjs depuis js/calc.js — ne pas modifier à la main.
window.Calc = {
  ymd(dt) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  },
  today() {
    return this.ymd(new Date()); // date locale, pas UTC
  },
  parse(d) {
    return d ? new Date(d + (d.length === 10 ? "T00:00:00" : "")) : null;
  },
  daysBetween(a, b) {
    const da = this.parse(a), db = this.parse(b);
    if (!da || !db) return null;
    return Math.round((db - da) / 86400000);
  },
  daysFromToday(d) {
    return this.daysBetween(this.today(), d);
  },
  dateEffective(x) {
    if (!x) return null;
    let d = x.date || null;
    if (x.created_at && (x.saisi_par === "cliente" || !x.saisi_par)) {
      const c = String(x.created_at).slice(0, 10);
      if (!d || c > d) d = c;
    }
    return d;
  },
  bilanStats(bilans, dateDebut, dateDemarrage) {
    const dates = (bilans || []).map(x => this.dateEffective(x)).filter(Boolean).sort();
    const dernierPeriodique = dates.length ? dates[dates.length - 1] : null;
    // Dernier bilan = le plus RÉCENT entre bilan mensuel et questionnaire / bilan de démarrage
    // (avant : le questionnaire était ignoré dès qu'un ancien bilan existait → faux retard).
    const dernier = [dernierPeriodique, dateDemarrage].filter(Boolean).sort().pop() || null;
    const ancre = dernier || dateDebut || null;
    if (!ancre) return { dernier, prochain: null, joursAvant: null };
    const dt = this.parse(ancre);
    dt.setDate(dt.getDate() + 28);
    const prochain = this.ymd(dt); // heure locale (pas d'UTC → pas de décalage)
    return { dernier, prochain, joursAvant: this.daysFromToday(prochain) };
  },
  sansSuivi(ac) { return /sans\s+suivi/i.test(String((ac && ac.formule) || "")); },
  bilanEtat(c) {
    if (!c) return { dernier: null, prochain: null, joursAvant: null, source: null, parElle: false, statut: null };
    // Sans suivi → aucun bilan périodique attendu (ni rappel cliente, ni « bilan en retard » coach).
    if (this.sansSuivi(c.accompagnement)) return { dernier: null, prochain: null, joursAvant: null, source: null, parElle: false, statut: null, sansSuivi: true };
    const lists = {
      bilan: c.bilans || [],
      questionnaire: c.questionnaireInitial || c.questionnaire_initial || [],
      demarrage: c.bilansDemarrage || c.bilans_demarrage || [],
      // Mensurations : seules celles saisies par la CLIENTE valent check-in (pas celles
      // relevées par la coach en présentiel).
      mensurations: (c.mensurations || []).filter(m => m && m.saisi_par === "cliente"),
    };
    let best = null;
    Object.keys(lists).forEach(src => lists[src].forEach(x => {
      const d = this.dateEffective(x);
      // À date égale, on préfère afficher « bilan » (ordre des clés).
      if (d && (!best || d > best.d)) best = { d, src, parElle: x.saisi_par === "cliente" };
    }));
    const ac = c.accompagnement;
    const b = this.bilanStats([], ac && ac.date_debut, best ? best.d : null);
    const j = b.joursAvant;
    const statut = j === null ? null : j < 0 ? "retard" : j <= 7 ? "bientot" : "ajour";
    return { ...b, source: best ? best.src : null, parElle: !!(best && best.parElle), statut };
  }
};
