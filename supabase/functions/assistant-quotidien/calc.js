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
  fmt(d) {
    if (!d) return "—";
    const dt = this.parse(d);
    return dt ? dt.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";
  },
  daysBetween(a, b) {
    const da = this.parse(a), db = this.parse(b);
    if (!da || !db) return null;
    return Math.round((db - da) / 86400000);
  },
  daysFromToday(d) {
    return this.daysBetween(this.today(), d);
  },
  seancesStats(accompagnement, seances) {
    const prevues = (accompagnement && accompagnement.seances_prevues) || 0;
    // Report initial (séances déjà faites au CRM, dates inconnues) + séances réelles cochées.
    const init = (accompagnement && accompagnement.seances_faites_init) || 0;
    // Seulement les séances du forfait EN COURS (date ≥ date de début) : après un
    // renouvellement, celles de l'ancien forfait ne comptent plus (ex. Anne : 1/12, pas 10/12).
    // Même règle que la numérotation « n/total » de l'agenda Google (agenda-sync).
    const debut = accompagnement && accompagnement.date_debut;
    const realisees = init + (seances || []).filter((s) =>
      s.statut === "realisee" && (!debut || !s.date || s.date >= debut)).length;
    const restantes = Math.max(0, prevues - realisees);
    const pct = prevues > 0 ? Math.round((realisees / prevues) * 100) : 0;
    return { prevues, realisees, restantes, pct };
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
  BILAN_SOURCES: {"bilan":"bilan","questionnaire":"questionnaire de démarrage","demarrage":"bilan de démarrage","mensurations":"mensurations"},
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
  },
  dateFin(dateDebut, nbMois) {
    if (!dateDebut || !nbMois) return null;
    const d = this.parse(dateDebut);
    if (!d) return null;
    d.setMonth(d.getMonth() + Number(nbMois));
    return this.ymd(d);
  },
  suiviStats(accompagnement) {
    if (!accompagnement) return { joursRestants: null, pctTemps: null };
    const { date_debut, date_fin } = accompagnement;
    const joursRestants = date_fin ? this.daysFromToday(date_fin) : null;
    let pctTemps = null;
    if (date_debut && date_fin) {
      const total = this.daysBetween(date_debut, date_fin) || 1;
      const ecoule = this.daysBetween(date_debut, this.today());
      pctTemps = Math.min(100, Math.max(0, Math.round((ecoule / total) * 100)));
    }
    return { joursRestants, pctTemps };
  },
  programmeStatus(c, kind) {
    const cl = c.cliente, ac = c.accompagnement;
    // Cas particulier : une cliente PRÉSENTIEL peut suivre un vrai programme salle
    // structuré (ex. Sophie) qu'on renouvelle tous les mois. On ne l'inclut QUE si elle
    // a déjà un programme sportif envoyé AVEC une date de fin (= programme daté, voulu) —
    // sinon les présentiel « coachés en direct » restent exclus comme avant.
    const presentielSportif = kind === "sportif" && cl && cl.type === "presentiel"
      && (c.programmes || []).some(p => p.kind === "sportif" && p.envoye && p.date_fin);
    const concerne = kind === "sportif"
      ? !!(cl && (cl.type === "distanciel" || cl.type === "hybride")) || presentielSportif
      : !!(ac && ac.nutrition_active);
    if (!concerne) return null;
    const progs = (c.programmes || []).filter((p) => p.kind === kind && p.envoye);
    if (!progs.length) {
      return { kind, jamais: true, dernier: null, prochain: null, joursAvant: null, statut: "jamais" };
    }
    const d = progs.slice().sort((a, b) =>
      ((a.date_envoi || a.created_at || "") < (b.date_envoi || b.created_at || "") ? 1 : -1))[0];
    const dernier = d.date_envoi || (d.created_at ? String(d.created_at).slice(0, 10) : null);
    const prochain = d.date_fin || this.dateFin(dernier, 1);
    const joursAvant = prochain ? this.daysFromToday(prochain) : null;
    let statut = "ajour";
    if (joursAvant !== null && joursAvant < 0) statut = "retard";
    // Alerte « bientôt » 7 jours avant l'échéance (au lieu de 3) : Ornella veut ne jamais
    // être en retard sur un programme → elle a une semaine pour le préparer.
    else if (joursAvant !== null && joursAvant <= 7) statut = "bientot";
    return { kind, jamais: false, dernier, prochain, joursAvant, statut };
  },
  alertes(c) {
    const out = [];
    // Bilan rempli par la cliente récemment (≤ 10 j) → à consulter.
    // Bilans remplis par la cliente récemment (≤ 10 j) → notif qui reste affichée avec la DATE.
    const bilansCliente = (c.bilans || []).filter((x) =>
      x.saisi_par === "cliente" && x.created_at &&
      this.daysFromToday(String(x.created_at).slice(0, 10)) >= -10);
    if (bilansCliente.length) {
      const dernier = bilansCliente.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
      const jour = String(dernier.created_at).slice(0, 10);
      out.push({ type: "nouveau_bilan", label: "Nouveau bilan rempli", icon: "🆕", date: jour });
    }
    // Questionnaire de démarrage (le « 1er bilan complet ») rempli par la cliente récemment
    // (≤ 14 j) → notif importante qui reste affichée avec la DATE.
    const qiCliente = (c.questionnaireInitial || []).filter((x) =>
      (x.saisi_par === "cliente" || !x.saisi_par) && x.created_at &&
      this.daysFromToday(String(x.created_at).slice(0, 10)) >= -14);
    if (qiCliente.length) {
      const dernier = qiCliente.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
      out.push({ type: "nouveau_questionnaire", label: "Questionnaire de démarrage rempli", icon: "🆕", date: String(dernier.created_at).slice(0, 10) });
    }
    // Bilan de DÉMARRAGE (ressenti des 1res séances) rempli par la cliente récemment (≤ 14 j).
    // Avant, aucune notif : Ornella ne voyait pas qu'il avait été rempli.
    const bdCliente = (c.bilansDemarrage || []).filter((x) =>
      (x.saisi_par === "cliente" || !x.saisi_par) && x.created_at &&
      this.daysFromToday(String(x.created_at).slice(0, 10)) >= -14);
    if (bdCliente.length) {
      const dernier = bdCliente.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
      out.push({ type: "nouveau_bilan_demarrage", label: "Bilan de démarrage rempli", icon: "🆕", date: String(dernier.created_at).slice(0, 10) });
    }
    // Questionnaire ALIMENTAIRE (bilan nutrition) rempli par la cliente récemment (≤ 14 j).
    const qnCliente = (c.questionnaireNutrition || []).filter((x) =>
      (x.saisi_par === "cliente" || !x.saisi_par) && x.created_at &&
      this.daysFromToday(String(x.created_at).slice(0, 10)) >= -14);
    if (qnCliente.length) {
      const dernier = qnCliente.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
      out.push({ type: "nouveau_questionnaire_nutrition", label: "Questionnaire alimentaire rempli", icon: "🥗", date: String(dernier.created_at).slice(0, 10) });
    }
    // Mensurations saisies par la CLIENTE récemment (≤ 10 j) → à consulter côté coach.
    // On n'affiche PAS ce badge si un « nouveau bilan » OU un questionnaire est déjà signalé :
    // ils contiennent déjà ces mensurations, inutile de notifier deux fois le même moment.
    if (!bilansCliente.length && !qiCliente.length) {
      const mensuCliente = (c.mensurations || []).filter((x) =>
        x.saisi_par === "cliente" && x.created_at &&
        this.daysFromToday(String(x.created_at).slice(0, 10)) >= -10);
      if (mensuCliente.length) {
        const dernier = mensuCliente.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
        const jour = String(dernier.created_at).slice(0, 10);
        out.push({ type: "nouvelle_mensuration", label: "Nouvelles mensurations", icon: "🆕", date: jour });
      }
    }
    // Cliente EN PAUSE (ex. blessée) : on ne la harcèle pas. On garde les notifs de
    // CONSULTATION ci-dessus (elle a rempli un bilan / des mensurations) mais on coupe
    // TOUTES les relances « à faire » (bilan, séances, fin de suivi, programmes…).
    const enPause = c.cliente && c.cliente.statut === "en_pause";
    if (enPause) return out;
    // Cliente au statut « Terminé » : suivi clôturé (en attente d'un éventuel
    // renouvellement) → plus AUCUNE relance « à faire » (bilan, séances, programmes…).
    // On garde uniquement les notifs de CONSULTATION collectées plus haut.
    const estTermine = c.cliente && c.cliente.statut === "termine";
    if (estTermine) return out;
    const ac = c.accompagnement || null;
    const suivi = this.suiviStats(ac);
    const dateFin = ac && ac.date_fin ? ac.date_fin : null;
    const statut = c.cliente ? c.cliente.statut : null;
    const active = statut === "active";
    // FIN DE PARCOURS : soit la date de fin est dépassée (cliente encore active), soit elle
    // est explicitement marquée « à renouveler ». On bascule en logique « fin » et on coupe
    // les rappels récurrents qui n'ont plus de sens (bilan des 4 sem, renvoi de programme,
    // séances). Une cliente finie appelle UN bilan de fin + une décision renouveler/clôturer,
    // chacun avec son message WhatsApp dédié.
    const dateFinPassee = suivi.joursRestants !== null && suivi.joursRestants < 0;
    const termine = (active && dateFinPassee) || statut === "a_renouveler";
    if (termine) {
      // Bilan de FIN : une seule fois, tant qu'aucun bilan n'est enregistré depuis la date
      // de fin (uniquement si la date de fin est connue).
      const dernierPoint = this.bilanEtat(c).dernier;
      const bilanDeFinFait = !!(dernierPoint && dateFin && dernierPoint >= dateFin);
      if (dateFin && !bilanDeFinFait) out.push({ type: "bilan_fin", label: "Bilan de fin à faire", icon: "🏁" });
      out.push({ type: "fin_termine", label: dateFin ? ("Suivi terminé le " + this.fmt(dateFin) + " → à renouveler") : "Suivi à renouveler", icon: "⏳" });
      return out;
    }
    // Suivi sur le point de finir (moins d'une semaine) : on ne réclame plus de NOUVEAU
    // programme (il dépasserait la fin du suivi) — la bonne action c'est renouveler/clôturer.
    const finProche = suivi.joursRestants !== null && suivi.joursRestants < 7;
    const b = this.bilanEtat(c);
    // Même seuil que la liste « Bilan à faire » du dashboard (retard ou ≤ 7 j) → compteurs cohérents.
    if (b.statut === "retard" || b.statut === "bientot") {
      out.push({ type: "bilan", label: b.joursAvant < 0 ? "Bilan en retard" : "Bilan à faire", icon: "🔔" });
    }
    const s = this.seancesStats(ac, c.seances);
    // Séances réellement programmées à venir (RDV pas encore passés).
    const today = this.today();
    const programmees = (c.seances || []).filter(x => x.statut === "prevue" && x.date && x.date >= today).length;
    // « Presque finies » = il reste peu de séances au forfait ET il en reste à
    // PROGRAMMER (le CTA est « Programmer »). On l'affiche donc seulement s'il reste
    // des séances non encore calées. Si tout ce qui reste est déjà programmé (ex. un
    // hybride 2 séances dont la dernière est déjà prévue), aucune action → pas d'alerte.
    // Restriction restantes < prevues : évite l'alerte absurde d'un forfait à 0 séance faite (ex. 0/2).
    if (s.prevues > 0 && s.restantes <= 2 && s.restantes < s.prevues && programmees < s.restantes) {
      out.push({ type: "seances", label: "Séances presque finies", icon: "🏋️" });
    }
    // Point 7 — « prévoir des séances » : il reste beaucoup de séances au forfait
    // (> 2) mais très peu sont réellement programmées à venir (≤ 2). Uniquement pour
    // les accompagnements avec RDV en personne (présentiel / hybride) ; les distancielles
    // n'ont pas de séances programmées (cf. bloc « Sans séance programmée »).
    if (active) {
      const avecRdv = c.cliente.type === "presentiel" || c.cliente.type === "hybride";
      if (avecRdv && s.restantes > 2 && programmees <= 2) {
        out.push({ type: "prevoir_seances", label: "Prévoir des séances", icon: "🗓️" });
      }
      // Adresse manquante pour une cliente vue en personne : sans elle, l'événement
      // agenda Apple (fichier .ics) n'a pas de lieu → on invite à la renseigner.
      if (avecRdv && !(c.cliente.adresse && String(c.cliente.adresse).trim())) {
        out.push({ type: "adresse", label: "Adresse à renseigner (pour l'agenda)", icon: "📍" });
      }
    }
    // NB : le bilan de démarrage n'est PAS une alerte automatique — c'est Ornella
    // qui choisit de l'envoyer via le bouton sur la fiche (pas de notif imposée).
    if (suivi.joursRestants !== null && suivi.joursRestants <= 14 && suivi.joursRestants >= 0) {
      out.push({ type: "fin", label: "Suivi bientôt terminé", icon: "⏳" });
    }
    // (Le statut « à renouveler » est traité plus haut en fin de parcours.)
    // Programmes à envoyer / renouveler — UNIQUEMENT pour les clientes concernées :
    //   • distanciel / hybride  → programme de SÉANCE (celles à faire entre les présentiels
    //                              pour les hybrides, ou à distance pour les distancielles) ;
    //   • nutrition active       → programme NUTRITION.
    // Désormais RÉCURRENT (pas seulement le 1er) : dès qu'un programme arrive à échéance
    // (date_fin saisie, sinon dernier envoi + 1 mois), on rappelle de renvoyer le suivant.
    // Une cliente présentiel sans nutrition est coachée en personne : rien à envoyer.
    // Et si le suivi finit dans moins d'une semaine, on ne réclame plus de programme.
    if (active && !finProche) {
      const ps = this.programmeStatus(c, "sportif");
      if (ps) {
        const presSport = c.cliente && c.cliente.type === "presentiel";
        // Présentiel (ex. Sophie) : on ne réclame jamais un 1er programme (pas de "jamais"
        // ici car exige déjà un programme daté), mais on rappelle de le RENOUVELER à échéance,
        // calée sur la fin du programme (≈ toutes les 4 semaines, après le bilan).
        if (ps.jamais) {
          if (!presSport) out.push({ type: "programme", label: "Programme de séance à envoyer", icon: "📤" });
        } else if (ps.statut === "retard" || ps.statut === "bientot") {
          out.push(presSport
            ? { type: "programme", label: "Programme salle à mettre à jour (après le bilan)", icon: "🏋️" }
            : { type: "programme", label: "Programme de séance à renvoyer", icon: "📤" });
        }
      }
      const pn = this.programmeStatus(c, "nutrition");
      if (pn) {
        if (pn.jamais) out.push({ type: "nutrition_mensuelle", label: "1er programme nutrition à envoyer", icon: "🥗" });
        else if (pn.statut === "retard" || pn.statut === "bientot")
          out.push({ type: "nutrition_mensuelle", label: "Programme nutrition à renouveler", icon: "🥗" });
      }
    }
    return out;
  },
  espaceLink(code) {
    return code
      ? "https://espace.ornellafitcoaching.com/espace.html?code=" + encodeURIComponent(code)
      : "https://espace.ornellafitcoaching.com";
  },
  bilanMsg(cl, retard) {
    const lien = this.espaceLink(cl.access_code);
    const quand = retard ? "(il est un peu en retard, pas de souci !)" : "(on en fait un toutes les 4 semaines)";
    if (cl.tutoiement) {
      return "Coucou " + cl.prenom + " 🌸 C'est le moment de faire ton bilan " + quand
        + " 📊\n\nTu peux le remplir en 2 min directement dans ton espace (connexion en 1 clic) : " + lien
        + "\n\nÇa me permet de suivre ta progression et d'ajuster ton programme 💪";
    }
    return "Bonjour " + cl.prenom + " 😊 C'est le moment de faire votre bilan " + quand
      + " 📊\n\nVous pouvez le remplir en 2 min directement dans votre espace (connexion en 1 clic) : " + lien
      + "\n\nCela me permet de suivre votre progression et d'ajuster votre programme 💪";
  },
  bilanFinMsg(cl) {
    const lien = this.espaceLink(cl.access_code);
    if (cl.tutoiement) {
      return "Coucou " + cl.prenom + " 🌸 On arrive au bout de ton accompagnement 🎉\n\n"
        + "J'aimerais qu'on fasse ton *bilan de fin* pour mesurer tout le chemin parcouru depuis le début 📊 "
        + "Tu peux le remplir en 2 min dans ton espace : " + lien
        + "\n\nJ'ai hâte de voir tes résultats — on fera le point ensemble sur la suite 💪";
    }
    return "Bonjour " + cl.prenom + " 😊 Nous arrivons au terme de votre accompagnement 🎉\n\n"
      + "J'aimerais faire votre *bilan de fin* pour mesurer le chemin parcouru depuis le début 📊 "
      + "Vous pouvez le remplir en 2 min dans votre espace : " + lien
      + "\n\nNous ferons le point ensemble sur vos résultats et la suite 💪";
  },
  renouvellementMsg(cl) {
    if (cl.tutoiement) {
      return "Coucou " + cl.prenom + " 🌸 Ton accompagnement touche à sa fin, et j'ai adoré bosser avec toi 💚\n\n"
        + "Est-ce que tu veux qu'on continue l'aventure ensemble et qu'on reparte sur un nouveau cycle ? "
        + "Dis-moi ce que tu en penses, je te prépare la suite adaptée à tes objectifs 💪";
    }
    return "Bonjour " + cl.prenom + " 😊 Votre accompagnement touche à sa fin, et j'ai adoré travailler avec vous 💚\n\n"
      + "Souhaitez-vous continuer et repartir sur un nouveau cycle ? "
      + "Dites-moi ce que vous en pensez, je vous prépare la suite adaptée à vos objectifs 💪";
  }
};
