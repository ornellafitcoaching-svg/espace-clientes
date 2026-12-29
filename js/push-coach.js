// ============================================================================
// push-coach.js — notifications sur le TÉLÉPHONE D'ORNELLA (espace coach uniquement).
//
// Les alertes (clientes en retard chaque matin, bilan / questionnaire reçu) sont
// envoyées par les fonctions assistant-quotidien et notif-bilans aux abonnements
// enregistrés ici (table coach_push_subs, RPC coach_push_subscribe).
//
// Sur iPhone, le push web ne marche QUE si l'espace coach est ouvert depuis
// l'écran d'accueil (Partager → « Sur l'écran d'accueil »). Ce module affiche donc :
//   • iPhone dans Safari      → la marche à suivre pour l'ajouter à l'écran d'accueil ;
//   • pas encore activé       → bouton « 🔔 Activer les notifications » ;
//   • refusé                  → comment les réautoriser dans Réglages ;
//   • activé                  → rien (la cloche en haut permet un test / la désactivation).
// La bannière peut être masquée 7 jours (« Plus tard »). Rien ne change pour les clientes.
// ============================================================================
(function () {
  const PUB = "BAtX0FFdom39t4MQ2RjN4B57_oB4DH7aj8dN-nywpVHJ8ZrwmIAavXn84b765Ykl1Wzz8UTrnmRfwhjSrtqCeqg";
  const LATER_KEY = "ofc_push_plus_tard";
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  const b64u = (s) => {
    const p = "=".repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + p).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  };
  const toast = (m, t) => { try { window.UI && UI.toast ? UI.toast(m, t) : alert(m); } catch (_) { alert(m); } };

  async function currentSub() {
    if (!supported) return null;
    const reg = await navigator.serviceWorker.getRegistration("./");
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function save(sub) {
    const { error } = await window.sb.rpc("coach_push_subscribe", { sub: sub.toJSON(), ua: navigator.userAgent });
    if (error) throw error;
  }
  async function test() {
    const { data, error } = await window.sb.functions.invoke("push-coach", { body: { op: "test" } });
    if (error) throw error;
    return data;
  }

  async function activer() {
    try {
      const perm = await Notification.requestPermission();   // doit suivre directement le toucher (iOS)
      if (perm !== "granted") { render(); return; }
      const reg = await navigator.serviceWorker.register("sw-coach.js", { scope: "./" });
      await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(PUB) });
      await save(sub);
      try { await test(); toast("🔔 Notifications activées ! Une notification test arrive.", "ok"); }
      catch (_) { toast("🔔 Notifications activées.", "ok"); }
    } catch (e) {
      toast("Activation impossible : " + (e && e.message ? e.message : e), "err");
    }
    render();
  }
  async function desactiver() {
    try {
      const sub = await currentSub();
      if (sub) { await window.sb.rpc("coach_push_unsubscribe", { ep: sub.endpoint }); await sub.unsubscribe(); }
      toast("Notifications désactivées sur ce téléphone.", "ok");
    } catch (e) { toast("Erreur : " + (e && e.message ? e.message : e), "err"); }
    render(true);
  }

  const box = () => document.getElementById("pushCoach");
  const card = (html) => `<div class="card" style="display:flex;gap:12px;align-items:flex-start;margin:0 0 14px;padding:14px 16px;border-left:4px solid var(--accent)">
      <div style="font-size:26px;line-height:1">🔔</div><div style="flex:1;min-width:0">${html}</div></div>`;
  const later = `<button class="btn-ghost btn-sm" data-push="later">Plus tard</button>`;

  // force = afficher même si « Plus tard » a été choisi (clic sur la cloche).
  async function render(force) {
    const el = box(); if (!el) return;
    const bell = document.getElementById("pushBell");
    let sub = null;
    try { sub = await currentSub(); } catch (_) {}
    if (bell) bell.textContent = sub ? "🔔" : "🔕";
    if (bell) bell.title = sub ? "Notifications activées sur ce téléphone" : "Activer les notifications";

    const masque = !force && Number(localStorage.getItem(LATER_KEY) || 0) > Date.now();
    if (sub && !force) { el.innerHTML = ""; return; }
    if (masque) { el.innerHTML = ""; return; }

    if (sub) {
      el.innerHTML = card(`<strong>Notifications activées sur ce téléphone ✅</strong>
        <div style="font-size:14px;color:var(--muted,#6b5b55);margin:4px 0 10px">Tu reçois chaque matin les clientes en retard, et une alerte dès qu'une cliente t'envoie son bilan.</div>
        <button class="btn-accent btn-sm" data-push="test">Envoyer une notification test</button>
        <button class="btn-ghost btn-sm" data-push="off">Désactiver</button>
        <button class="btn-ghost btn-sm" data-push="close">Fermer</button>`);
    } else if (isIOS && !standalone) {
      el.innerHTML = card(`<strong>Reçois tes alertes clientes sur ton iPhone</strong>
        <div style="font-size:14px;margin:6px 0 10px;line-height:1.6">
          1. Touche le bouton <strong>Partager</strong> <span style="font-size:16px">⬆️</span> en bas de Safari<br>
          2. Choisis <strong>« Sur l'écran d'accueil »</strong>, puis <strong>Ajouter</strong><br>
          3. Ouvre ton espace depuis la nouvelle icône <strong>OF Coach</strong>, reconnecte-toi et touche « Activer les notifications »</div>
        ${later}`);
    } else if (!supported) {
      el.innerHTML = card(`<strong>Notifications non disponibles sur ce navigateur</strong>
        <div style="font-size:14px;margin:4px 0 10px">Ouvre ton espace coach sur ton téléphone (Safari sur iPhone, Chrome sur Android).</div>${later}`);
    } else if (Notification.permission === "denied") {
      el.innerHTML = card(`<strong>Les notifications sont bloquées</strong>
        <div style="font-size:14px;margin:4px 0 10px">${isIOS ? "Va dans <strong>Réglages → Notifications → OF Coach</strong> et active « Autoriser les notifications »." : "Autorise les notifications pour ce site dans les réglages du navigateur."} Puis reviens ici.</div>${later}`);
    } else {
      el.innerHTML = card(`<strong>Reçois tes alertes clientes sur ce téléphone</strong>
        <div style="font-size:14px;margin:4px 0 10px">Chaque matin : les clientes en retard (bilans, programmes). Et une alerte dès qu'une cliente t'envoie son bilan.</div>
        <button class="btn-accent btn-sm" data-push="on">🔔 Activer les notifications</button> ${later}`);
    }
  }

  async function onClick(e) {
    const b = e.target.closest("[data-push]"); if (!b) return;
    const a = b.dataset.push;
    if (a === "on") return activer();
    if (a === "off") return desactiver();
    if (a === "later") { localStorage.setItem(LATER_KEY, String(Date.now() + 7 * 864e5)); return render(); }
    if (a === "close") { box().innerHTML = ""; return; }
    if (a === "test") {
      b.disabled = true;
      try { const r = await test(); toast(r && r.sent ? "Notification test envoyée 📲" : "Aucun téléphone abonné : réactive les notifications.", r && r.sent ? "ok" : "err"); }
      catch (err) { toast("Erreur : " + (err && err.message ? err.message : err), "err"); }
      b.disabled = false;
    }
  }

  window.PushCoach = {
    async init() {
      const el = box(); if (!el) return;
      el.addEventListener("click", onClick);
      const bell = document.getElementById("pushBell");
      if (bell) bell.addEventListener("click", () => { localStorage.removeItem(LATER_KEY); render(true); });
      // Déjà abonnée : on ré-enregistre l'abonnement en silence (au cas où il aurait changé).
      try { const sub = await currentSub(); if (sub) await save(sub); } catch (_) {}
      render();
    },
  };
})();
