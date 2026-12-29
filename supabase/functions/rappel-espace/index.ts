// ============================================================================
// rappel-espace — email ponctuel « ton espace de suivi t'attend » (Brevo), pour les
// clientes ACTIVES qui se connectent peu. Envoi manuel (pas de cron), à la demande
// d'Ornella. Texte personnalisé : tu/vous, et seulement les rubriques que la cliente
// a vraiment dans son espace (nutrition, programmes, photos…). Lien de connexion en
// 1 clic (code dans l'adresse) + la mini-appli « Mon suivi » et ses notifications.
//
// Appel : header x-cron-secret (private.config cron_secret), corps JSON :
//   { "prenoms": ["Linda", …], "go": true }   → envoie
//   sans "go" (ou ?dry=1)                     → n'envoie rien, renvoie sujets + HTML (aperçu)
//   { …, "test_to": "adresse" }               → envoie les versions à cette adresse (test)
//   { …, "mail": { subject, titre, corps, bouton, v } } → mail PERSONNALISÉ (ex. demande de
//      bilan) : corps = HTML rédigé, bouton = libellé, v = onglet ouvert (v=bilan → formulaire).
// ============================================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const BREVO_KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const SENDER = { email: "contact@ornellafitcoaching.com", name: "Ornella Fit Coaching" };
const ORNELLA = "ornellafit.coaching@gmail.com";
const ESPACE = "https://espace.ornellafitcoaching.com";

async function secret(name: string, key: string) {
  const env = Deno.env.get(name);
  if (env) return env;
  const { data } = await supa.rpc("get_private_config", { k: key });
  return (data as string | null) ?? "";
}
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function contenu(c: any, a: any, nbProgs: number, nbPhotos: number) {
  const T = c.tutoiement !== false;
  const t = (tu: string, vous: string) => (T ? tu : vous);
  const prenom = esc(String(c.prenom || "").trim());
  const lien = `${ESPACE}/espace.html?code=${encodeURIComponent(c.access_code)}`;
  const lignes: string[] = [];
  lignes.push(t("📅 <b>Tes séances</b> : les prochaines dates et l'historique de tout ce qu'on a fait",
                "📅 <b>Vos séances</b> : les prochaines dates et l'historique de tout ce que nous avons fait"));
  if (a?.nutrition_active) lignes.push(t("🥗 <b>Ton programme nutrition</b> et tes repères pour le quotidien",
                                         "🥗 <b>Votre programme nutrition</b> et vos repères pour le quotidien"));
  else if (nbProgs) lignes.push(t("📥 <b>Ton programme</b>, toujours sous la main", "📥 <b>Votre programme</b>, toujours sous la main"));
  lignes.push(t("📊 <b>Tes bilans</b> : 2 minutes à remplir, et j'adapte la suite selon tes retours",
                "📊 <b>Vos bilans</b> : 2 minutes à remplir, et j'adapte la suite selon vos retours"));
  lignes.push(t("📈 <b>Ton évolution</b> : poids et mensurations en courbes, pour voir tes progrès noir sur blanc",
                "📈 <b>Votre évolution</b> : poids et mensurations en courbes, pour voir vos progrès noir sur blanc"));
  if (nbPhotos) lignes.push(t("📸 <b>Tes photos de suivi</b>, pour comparer le chemin parcouru",
                              "📸 <b>Vos photos de suivi</b>, pour comparer le chemin parcouru"));
  lignes.push(t("🎯 <b>Tes objectifs</b> : ce qu'on vise ensemble", "🎯 <b>Vos objectifs</b> : ce que nous visons ensemble"));
  lignes.push(t("💬 Un bouton pour <b>m'écrire directement sur WhatsApp</b>", "💬 Un bouton pour <b>m'écrire directement sur WhatsApp</b>"));

  // Notifications annoncées = celles qu'elle recevra vraiment (pas de rappel de séance si elle n'en veut pas).
  const notifs = [
    c.rappels_email === false ? null : t("la veille de tes séances", "la veille de vos séances"),
    t("le jour de ton bilan", "le jour de votre bilan"),
    t("dès qu'un nouveau programme t'attend", "dès qu'un nouveau programme vous attend"),
  ].filter(Boolean) as string[];
  const notifTxt = notifs.length > 1 ? notifs.slice(0, -1).join(", ") + " et " + notifs[notifs.length - 1] : notifs[0];

  const subject = t(`${String(c.prenom).trim()}, ton espace de suivi t'attend 🌸`, `${String(c.prenom).trim()}, votre espace de suivi vous attend 🌸`);
  const p = (s: string) => `<p style="margin:0 0 14px">${s}</p>`;
  const corps =
    p(t(`Coucou ${prenom},`, `Bonjour ${prenom},`)) +
    p(t("Petit message pour te rappeler que tu as ton espace de suivi perso 😊 Je le mets à jour au fil de ton accompagnement, et tout y est rassemblé :",
        "Un petit message pour vous rappeler que vous avez votre espace de suivi personnel 😊 Je le mets à jour au fil de votre accompagnement, et tout y est rassemblé :")) +
    `<div style="background:#fff;border-radius:12px;padding:12px 16px;margin:0 0 16px;line-height:1.9;font-size:15px">${lignes.join("<br>")}</div>` +
    p(t(`Et la nouveauté 📲 : tu peux maintenant l'<b>installer sur ton téléphone comme une vraie appli</b>. Tu reçois alors une petite notification ${notifTxt}.`,
        `Et la nouveauté 📲 : vous pouvez maintenant l'<b>installer sur votre téléphone comme une vraie appli</b>. Vous recevez alors une petite notification ${notifTxt}.`)) +
    `<div style="text-align:center;margin:22px 0 8px"><a href="${lien}" style="display:inline-block;background:#C96358;color:#fff;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:999px;font-size:16px">${t("Ouvrir mon espace", "Ouvrir mon espace")}</a></div>` +
    `<p style="text-align:center;font-size:13px;color:#8A766D;margin:0 0 18px">${t("Connexion automatique avec ce bouton, pas besoin de code.", "Connexion automatique avec ce bouton, pas besoin de code.")}</p>` +
    p(`<span style="font-size:14px">${t("Sur iPhone : ouvre le lien dans <b>Safari</b>, touche <b>Partager ⬆️</b> puis <b>« Sur l'écran d'accueil »</b>. Ensuite, il te suffit de toucher l'icône <b>Mon suivi</b> 😉",
        "Sur iPhone : ouvrez le lien dans <b>Safari</b>, touchez <b>Partager ⬆️</b> puis <b>« Sur l'écran d'accueil »</b>. Ensuite, il vous suffit de toucher l'icône <b>Mon suivi</b> 😉")}</span>`) +
    p(t("Belle fin d'année, et à très vite 💪", "Belle fin d'année, et à très vite 💪")) +
    `<p style="margin:0">Ornella</p>`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1E1616;line-height:1.55">
  <div style="background:#2C1F1A;color:#fff;padding:18px 22px;border-radius:14px 14px 0 0"><div style="color:#C9957A;font-size:12px;letter-spacing:.1em;text-transform:uppercase;font-weight:700">Ornella Fit Coaching</div><div style="font-size:20px;font-weight:700;margin-top:4px">${t("Ton espace de suivi", "Votre espace de suivi")}</div></div>
  <div style="background:#F7F3F0;padding:20px 22px;border-radius:0 0 14px 14px;font-size:15px">${corps}</div></div>`;
  return { subject, html };
}

// Mail personnalisé, même habillage, bouton = connexion en 1 clic vers l'onglet voulu.
function perso(c: any, m: any) {
  const lien = `${ESPACE}/espace.html?code=${encodeURIComponent(c.access_code)}${m.v && /^[a-z]+$/.test(m.v) ? "&v=" + m.v : ""}`;
  const corps = String(m.corps || "").replace("{BOUTON}",
    `<div style="text-align:center;margin:22px 0 8px"><a href="${lien}" style="display:inline-block;background:#C96358;color:#fff;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:999px;font-size:16px">${esc(m.bouton || "Ouvrir mon espace")}</a></div>` +
    `<p style="text-align:center;font-size:13px;color:#8A766D;margin:0 0 18px">Connexion automatique avec ce bouton, pas besoin de code.</p>`);
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1E1616;line-height:1.55">
  <div style="background:#2C1F1A;color:#fff;padding:18px 22px;border-radius:14px 14px 0 0"><div style="color:#C9957A;font-size:12px;letter-spacing:.1em;text-transform:uppercase;font-weight:700">Ornella Fit Coaching</div><div style="font-size:20px;font-weight:700;margin-top:4px">${esc(m.titre || "")}</div></div>
  <div style="background:#F7F3F0;padding:20px 22px;border-radius:0 0 14px 14px;font-size:15px">${corps}</div></div>`;
  return { subject: String(m.subject || ""), html };
}

async function send(to: string, name: string, subject: string, html: string) {
  if (!BREVO_KEY) return "pas de clé Brevo";
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": BREVO_KEY, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({ sender: SENDER, to: [{ email: to, name }], subject, htmlContent: html, replyTo: { email: ORNELLA, name: "Ornella" } }),
  });
  return r.ok ? "ok" : "erreur " + r.status;
}

Deno.serve(async (req) => {
  const CRON = await secret("CRON_SECRET", "cron_secret");
  if (!CRON || req.headers.get("x-cron-secret") !== CRON) return new Response("Forbidden", { status: 403 });
  const body = await req.json().catch(() => ({}));
  const prenoms: string[] = Array.isArray(body.prenoms) ? body.prenoms : [];
  if (!prenoms.length) return Response.json({ erreur: "aucune cliente" }, { status: 400 });
  const dry = new URL(req.url).searchParams.get("dry") === "1" || (body.go !== true && !body.test_to);

  const { data: clientes } = await supa.from("clientes")
    .select("id,prenom,statut,email_perso,tutoiement,access_code,rappels_email").eq("statut", "active");
  const cibles = (clientes || []).filter((c) => prenoms.includes(String(c.prenom).trim()) && c.access_code);
  const out: any[] = [];
  for (const c of cibles) {
    const [{ data: acc }, { count: nbProgs }, { count: nbPhotos }] = await Promise.all([
      supa.from("accompagnements").select("nutrition_active").eq("cliente_id", c.id).order("date_debut", { ascending: false }).limit(1),
      supa.from("programmes").select("id", { count: "exact", head: true }).eq("cliente_id", c.id).eq("envoye", true),
      supa.from("photos").select("id", { count: "exact", head: true }).eq("cliente_id", c.id).eq("visibilite", "cliente"),
    ]);
    const { subject, html } = body.mail ? perso(c, body.mail) : contenu(c, acc?.[0], nbProgs || 0, nbPhotos || 0);
    if (dry) { out.push({ prenom: c.prenom, a_email: !!c.email_perso, subject, html }); continue; }
    const to = body.test_to || c.email_perso;
    if (!to) { out.push({ prenom: c.prenom, statut: "pas d'email" }); continue; }
    out.push({ prenom: c.prenom, statut: await send(to, c.prenom, (body.test_to ? "[TEST] " : "") + subject, html) });
  }
  return Response.json({ dry, envois: out });
});
