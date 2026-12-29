// ============================================================================
// push-espace.js — mini-appli « Mon suivi » + notifications pour les CLIENTES.
//
// Sur mon-espace.html : propose à la cliente d'ajouter son suivi à l'écran
// d'accueil (iPhone : obligatoire pour recevoir des notifications) puis
// d'activer les notifications. Son abonnement est enregistré via la RPC
// cliente_push_subscribe (migration_25) ; la fonction notif-clientes envoie :
//   📅 la veille d'une séance · 📊 le jour du bilan (+ relance J+3) · 📥 nouveau programme.
//
// Connexion automatique de la mini-appli : l'adresse de la page contient le code
// de la cliente (mon-espace.html?code=…), donc l'icône ajoutée à l'écran d'accueil
// rouvre l'espace déjà connecté (au pire, elle tape son code UNE fois).
// Tutoiement / vouvoiement selon la fiche. « Plus tard » masque le bloc 14 jours.
// ============================================================================
(function () {
  const PUB = "BAtX0FFdom39t4MQ2RjN4B57_oB4DH7aj8dN-nywpVHJ8ZrwmIAavXn84b765Ykl1Wzz8UTrnmRfwhjSrtqCeqg";
  const LATER_KEY = "ofc_push_cliente_plus_tard";
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(navigator.userAgent);
  const standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  let TU = true, CODE = "";
  const t = (tu, vous) => (TU ? tu : vous);

  const b64u = (s) => {
    const p = "=".repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + p).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  };
  const toast = (m, k) => { try { window.UI && UI.toast ? UI.toast(m, k) : alert(m); } catch (_) { alert(m); } };

  async function currentSub() {
    if (!supported) return null;
    const reg = await navigator.serviceWorker.getRegistration("./");
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function save(sub) {
    const { error } = await window.sb.rpc("cliente_push_subscribe", { sub: sub.toJSON(), ua: navigator.userAgent });
    if (error) throw error;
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
      // Notification de bienvenue affichée directement (vérifie que tout marche).
      try {
        await reg.showNotification("🔔 C'est activé !", {
          body: t("Tu recevras ici le rappel de tes séances, de ton bilan et tes nouveaux programmes 💪",
                  "Vous recevrez ici le rappel de vos séances, de votre bilan et vos nouveaux programmes 💪"),
          icon: "img/espace-192.png", badge: "img/espace-192.png", data: { url: "mon-espace.html" },
        });
      } catch (_) {}
      toast(t("Notifications activées 🎉", "Notifications activées 🎉"), "ok");
    } catch (e) {
      toast(t("Activation impossible : ", "Activation impossible : ") + (e && e.message ? e.message : e), "err");
    }
    render();
  }

  const box = () => document.getElementById("pushEspace");
  const card = (html) => `<div class="card" style="display:flex;gap:12px;align-items:flex-start;margin:0 0 4px;padding:14px 16px;border-left:4px solid var(--accent)">
      <img src="img/espace-192.png" alt="" width="44" height="44" style="border-radius:10px;flex:none">
      <div style="flex:1;min-width:0">${html}</div></div>`;
  const later = `<button class="btn-ghost btn-sm" data-pushc="later">${t("Plus tard", "Plus tard")}</button>`;
  const avantages = () => `<div style="font-size:14px;margin:4px 0 8px;line-height:1.55">
      📅 ${t("Le rappel de ta séance la veille", "Le rappel de votre séance la veille")}<br>
      📊 ${t("Le jour de ton bilan", "Le jour de votre bilan")}<br>
      📥 ${t("Tes nouveaux programmes dès qu'ils sont prêts", "Vos nouveaux programmes dès qu'ils sont prêts")}</div>`;

  async function render() {
    const el = box(); if (!el) return;
    let sub = null;
    try { sub = await currentSub(); } catch (_) {}
    if (sub) { el.innerHTML = ""; el.style.display = "none"; return; }        // déjà activé sur ce téléphone
    if (Number(localStorage.getItem(LATER_KEY) || 0) > Date.now()) { el.innerHTML = ""; el.style.display = "none"; return; }
    el.style.display = "";

    if (isIOS && !standalone) {
      // L'adresse garde le code → l'icône de l'écran d'accueil s'ouvre déjà connectée.
      if (CODE) { try { history.replaceState(null, "", "mon-espace.html?code=" + encodeURIComponent(CODE)); } catch (_) {} }
      el.innerHTML = card(`<strong>${t("Installe ton suivi sur ton iPhone 📲", "Installez votre suivi sur votre iPhone 📲")}</strong>
        ${avantages()}
        <div style="font-size:14px;margin:0 0 10px;line-height:1.6;background:var(--cream,#F7F3F0);border-radius:10px;padding:8px 10px">
          1. ${t("Touche", "Touchez")} <strong>Partager</strong> <span style="font-size:16px">⬆️</span> ${t("en bas de l'écran", "en bas de l'écran")}<br>
          2. ${t("Choisis", "Choisissez")} <strong>« Sur l'écran d'accueil »</strong> → <strong>Ajouter</strong><br>
          3. ${t("Ouvre", "Ouvrez")} <strong>Mon suivi</strong> ${t("depuis la nouvelle icône et touche", "depuis la nouvelle icône et touchez")} « ${t("Activer les notifications", "Activer les notifications")} »</div>
        ${later}`);
    } else if (!supported) {
      el.innerHTML = "";
      el.style.display = "none";                  // navigateur trop ancien : on n'embête pas la cliente
    } else if (Notification.permission === "denied") {
      el.innerHTML = card(`<strong>${t("Tes notifications sont bloquées", "Vos notifications sont bloquées")}</strong>
        <div style="font-size:14px;margin:4px 0 10px">${isIOS
          ? t("Va dans <strong>Réglages → Notifications → Mon suivi</strong> et active « Autoriser les notifications ».", "Allez dans <strong>Réglages → Notifications → Mon suivi</strong> et activez « Autoriser les notifications ».")
          : t("Autorise les notifications pour ce site dans les réglages de ton navigateur.", "Autorisez les notifications pour ce site dans les réglages de votre navigateur.")}</div>${later}`);
    } else {
      el.innerHTML = card(`<strong>${t("Active tes notifications 🔔", "Activez vos notifications 🔔")}</strong>
        ${avantages()}
        <button class="btn-accent btn-sm" data-pushc="on">🔔 ${t("Activer les notifications", "Activer les notifications")}</button> ${later}
        ${isAndroid && !standalone ? `<div style="font-size:12px;color:#8A766D;margin-top:8px">${t("Astuce : menu ⋮ → « Ajouter à l'écran d'accueil » pour l'avoir comme une appli.", "Astuce : menu ⋮ → « Ajouter à l'écran d'accueil » pour l'avoir comme une appli.")}</div>` : ""}`);
    }
  }

  async function onClick(e) {
    const b = e.target.closest("[data-pushc]"); if (!b) return;
    if (b.dataset.pushc === "on") return activer();
    if (b.dataset.pushc === "later") { localStorage.setItem(LATER_KEY, String(Date.now() + 14 * 864e5)); return render(); }
  }

  window.PushEspace = {
    // opts : { tu: bool (tutoiement), code: code d'accès de la cliente }
    async init(opts) {
      const el = box(); if (!el) return;
      TU = !(opts && opts.tu === false);
      CODE = (opts && opts.code) || "";
      el.addEventListener("click", onClick);
      // Déjà abonnée : on ré-enregistre l'abonnement en silence (au cas où il aurait changé).
      try { const sub = await currentSub(); if (sub) await save(sub); } catch (_) {}
      render();
    },
  };
})();
