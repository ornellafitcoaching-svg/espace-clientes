// ============================================================================
// assistant-quotidien — l'assistante d'Ornella, chaque matin (pg_cron, 7 h 45 Paris).
//
//  1) RAPPEL J-1 aux clientes (email Brevo) : « ta séance demain à … » + adresse.
//  2) RELANCE du questionnaire de démarrage (email) 3 jours après l'ouverture de
//     l'espace si la cliente ne l'a pas rempli.
//  3) RÉCAP du matin pour Ornella (email) : séances du jour (heure + adresse),
//     ce que les clientes ont rempli/envoyé hier, paiements reçus, paiements à
//     rattacher, qui doit de l'argent, fins de suivi à renouveler, et les rappels
//     WhatsApp à envoyer elle-même (clientes sans email) avec liens pré-remplis.
//
// v8 : clientes.rappels_email = false → aucun rappel J-1 (ni mail, ni lien WhatsApp).
// v9 : chaque tâche du récap a un lien « ✅ C'est fait » (lien signé) qui la coche.
// v10 : moins de répétitions —
//   • une tâche s'affiche le jour J et le lendemain (« dernier rappel »), puis
//     plus jamais en détail (juste un compteur « N autres en retard ») ;
//   • auto-coche des tâches d'encaissement d'une cliente (« encaisser 150 € »,
//     « récupérer les 25 € »…) dès qu'un paiement ≥ ce montant est saisi.
// v11 : le lieu affiché (rappel J-1 et récap) est celui de la SÉANCE (seances.lieu,
//     ex. la salle) ; à défaut seulement, l'adresse de la cliente.
// v12 : les séances de la VEILLE restées « prevue » (Ornella a oublié de cocher) sont
//     cochées d'office « realisee » et listées dans le récap, chacune avec un lien signé
//     « ❌ Pas eu lieu » qui la passe en « annulee ». Uniquement la veille, jamais plus ancien.
// v13 : bloc « ⏰ Suivi clientes » en tête du récap : bilans en retard / à faire,
//     programmes sport et nutrition à envoyer / renouveler, bilan de fin, renouvellement,
//     séances à caler — EXACTEMENT les alertes du tableau de bord coach (Calc.alertes,
//     js/calc.js), avec le message WhatsApp pré-rempli. Le nombre de retards est dans
//     l'objet du mail (visible dans la notification du téléphone).
//     ⚠️ DÉPLOIEMENT : lancer d'abord `node tools/build-calc-suivi.mjs` (régénère
//     calc.js ici à partir de js/calc.js), puis déployer index.ts + calc.js.
// v14 : NOTIFICATION PUSH sur l'iPhone d'Ornella en même temps que le mail (même canal
//     que les rappels du journal alimentaire : push_keys / push_subs_list, web-push VAPID).
//     Envoyée seulement s'il y a du retard ou quelque chose à prévoir. ?dry=1 → aperçu
//     dans la réponse (out.push), rien n'est envoyé. ?push=1 → envoie UNIQUEMENT la
//     notification (test), sans mail ni coche.
// v16 : push vers les abonnements de l'ESPACE COACH (coach_push_subs, migration_24) ;
//     ceux du journal seulement s'il n'y en a aucun.
// v17 : un récap qui dit vrai —
//   • rappels_email = false (ex. Béatrice) → plus de bilan réclamé pour elle ;
//   • « ✅ C'est fait » sur chaque ligne du suivi : la ligne disparaît jusqu'à la prochaine
//     échéance (table recap_masques, migration_26) ;
//   • cliente en présentiel sans séance depuis 45 jours et sans rendez-vous → UNE seule
//     ligne « la relancer ou la mettre en pause ? » au lieu de plusieurs retards ;
//   • « Prévoir des séances » compte seulement celles qui restent à caler ;
//   • plus de compteur « + N tâches anciennes » (il renvoyait vers une page sans tâches).
// Appel : header x-cron-secret (private.config cron_secret). ?dry=1 → n'envoie rien,
// ne coche rien, renvoie le contenu (test). Une seule exécution par jour.
// ============================================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

// Logique partagée avec l'espace coach (js/calc.js copié au déploiement).
(globalThis as any).window = globalThis;
await import("./calc.js");
const Calc = (globalThis as any).Calc;

const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const BREVO_KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const SENDER = { email: "contact@ornellafitcoaching.com", name: "Ornella Fit Coaching" };
const ORNELLA = "ornellafit.coaching@gmail.com";
const ESPACE = "https://espace.ornellafitcoaching.com";
const WA_ORNELLA = "33756834626";
const FN_URL = "https://xvetwfqzkkcfchxxifuu.supabase.co/functions/v1/assistant-quotidien";

async function secret(name: string, key: string) {
  const env = Deno.env.get(name);
  if (env) return env;
  const { data } = await supa.rpc("get_private_config", { k: key });
  return (data as string | null) ?? "";
}
// Signature des liens (HMAC-SHA256) : « tache:<id> » pour « C'est fait », « seance:<id> » pour « Pas eu lieu ».
async function hmac(texte: string, cle: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(cle), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(texte));
  return Array.from(new Uint8Array(s)).map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
const signe = (id: string, cle: string) => hmac("tache:" + id, cle);
const signeSuivi = (id: string, type: string, cle: string) => hmac("suivi:" + id + ":" + type, cle);
// Lignes du suivi qu'on peut masquer → nombre de jours avant qu'elles puissent revenir.
const MASQUE_JOURS: Record<string, number> = { bilan: 28, bilan_fin: 28, fin_termine: 14, programme: 28, nutrition_mensuelle: 28, prevoir_seances: 14, seances: 14, sans_seance: 14 };
const signeSeance = (id: string, cle: string) => hmac("seance:" + id, cle);
function page(msg: string, status = 200) {
  return new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
// Date du jour à Paris (YYYY-MM-DD) + décalage en jours.
function parisDay(offset = 0) {
  const d = new Date(Date.now() + offset * 864e5);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
function jourLong(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${JOURS[dt.getUTCDay()]} ${d} ${MOIS[m - 1]}`;
}
const h5 = (h: string | null) => (h ? String(h).slice(0, 5).replace(":", "h") : "");
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const euro = (n: number) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(n);
function waLink(tel: string | null, msg: string) {
  let t = String(tel || "").replace(/[^\d+]/g, "");
  if (!t) return "";
  if (t.startsWith("+")) t = t.slice(1); else if (t.startsWith("0")) t = "33" + t.slice(1); else if (t.length === 9) t = "33" + t;
  return `https://wa.me/${t}?text=${encodeURIComponent(msg)}`;
}
function emailHtml(titre: string, corps: string) {
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1E1616;line-height:1.55">
  <div style="background:#2C1F1A;color:#fff;padding:18px 22px;border-radius:14px 14px 0 0"><div style="color:#C9957A;font-size:12px;letter-spacing:.1em;text-transform:uppercase;font-weight:700">Ornella Fit Coaching</div><div style="font-size:20px;font-weight:700;margin-top:4px">${titre}</div></div>
  <div style="background:#F7F3F0;padding:20px 22px;border-radius:0 0 14px 14px">${corps}</div></div>`;
}
async function send(to: string, name: string, subject: string, html: string, dry: boolean, replyTo = true) {
  if (dry) return "dry";
  if (!BREVO_KEY) return "pas de clé Brevo";
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": BREVO_KEY, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({ sender: SENDER, to: [{ email: to, name }], subject, htmlContent: html, ...(replyTo ? { replyTo: { email: ORNELLA, name: "Ornella" } } : {}) }),
  });
  return r.ok ? "ok" : "erreur " + r.status;
}

// ---- Suivi clientes (v13) : mêmes alertes que le tableau de bord coach -----
// Dossiers construits comme dans coach.html (loadDashboard) puis Calc.alertes(c).
// Renvoie { retard: [li…], bientot: [li…] }.
async function suiviClientes(clientes: any[], cle: string) {
  const [acc, sea, bil, bdem, prog, mens, qi, qn, masq] = await Promise.all([
    supa.from("accompagnements").select("cliente_id,seances_prevues,seances_faites_init,date_debut,date_fin,nutrition_active,nb_mois,prix,montant_du,formule"),
    supa.from("seances").select("id,cliente_id,statut,date,type,heure"),
    supa.from("bilans").select("cliente_id,date,saisi_par,created_at"),
    supa.from("bilans_demarrage").select("cliente_id,date,saisi_par,created_at"),
    supa.from("programmes").select("cliente_id,kind,envoye,date_envoi,date_fin,created_at"),
    supa.from("mensurations").select("cliente_id,type,saisi_par,created_at,date"),
    supa.from("questionnaire_initial").select("cliente_id,date,saisi_par,created_at"),
    supa.from("questionnaire_nutrition").select("cliente_id,date,saisi_par,created_at"),
    supa.from("recap_masques").select("cliente_id,type").gt("jusqu_au", parisDay(0)),
  ]);
  const masques = new Set((masq.data || []).map((x: any) => x.cliente_id + ":" + x.type));
  const group = (r: any) => { const m: Record<string, any[]> = {}; (r.data || []).forEach((x: any) => (m[x.cliente_id] ||= []).push(x)); return m; };
  const A: Record<string, any> = {}; (acc.data || []).forEach((a: any) => (A[a.cliente_id] = a));
  const S = group(sea), B = group(bil), BD = group(bdem), P = group(prog), M = group(mens), QI = group(qi), QN = group(qn);
  const retard: string[] = [], bientot: string[] = [];
  // Version courte en texte brut pour la notification push : « Linda : bilan ».
  const courtRetard: string[] = [], courtBientot: string[] = [];
  const li = (t: string) => `<li style="margin:5px 0">${t}</li>`;
  const wa = (c: any, msg: string, label: string) => {
    const h = waLink(c.telephone, msg);
    return h ? ` · <a href="${h}" style="color:#2E7D4F;font-weight:700;text-decoration:none">📲 ${label}</a>` : "";
  };
  const quand = (ymd: string | null) => (ymd ? jourLong(ymd) : "");
  for (const cl of clientes) {
    const c = {
      cliente: cl, accompagnement: A[cl.id] || null, seances: S[cl.id] || [], bilans: B[cl.id] || [],
      bilansDemarrage: BD[cl.id] || [], programmes: P[cl.id] || [], mensurations: M[cl.id] || [],
      questionnaireInitial: QI[cl.id] || [], questionnaireNutrition: QN[cl.id] || [],
    };
    let al: any[] = [];
    try { al = Calc.alertes(c); } catch (_) { continue; }
    const nom = `<strong>${esc(cl.prenom)}</strong>`;
    const fait = async (type: string) => cle ? ` · <a href="${FN_URL}?suivi=${cl.id}&t=${type}&s=${await signeSuivi(cl.id, type, cle)}" style="color:#2E7D4F;font-weight:700;text-decoration:none">✅ C'est fait</a>` : "";
    // Présentiel sans séance depuis 45 jours et sans rendez-vous à venir : une seule ligne.
    const faites = c.seances.filter((x: any) => x.statut === "realisee" && x.date).map((x: any) => x.date).sort();
    const derniere = faites[faites.length - 1];
    const aVenir = c.seances.filter((x: any) => x.statut === "prevue" && x.date >= parisDay(0)).length;
    if (cl.statut === "active" && cl.type === "presentiel" && derniere && derniere < parisDay(-45) && !aVenir) {
      if (!masques.has(cl.id + ":sans_seance")) {
        bientot.push(li(`${nom} — 💤 plus de séance depuis le ${quand(derniere)} : la relancer, ou la mettre en pause ?${await fait("sans_seance")}`));
        courtBientot.push(`${cl.prenom} : à relancer`);
      }
      continue;
    }
    for (const a of al) {
      if (masques.has(cl.id + ":" + a.type)) continue;
      if (a.type === "bilan" && cl.rappels_email === false) continue;   // elle ne veut pas de rappel
      const ok = MASQUE_JOURS[a.type] ? await fait(a.type) : "";
      if (a.type === "bilan") {
        const b = Calc.bilanEtat(c);
        const enRetard = b.joursAvant !== null && b.joursAvant < 0;
        const txt = `${nom} — bilan ${enRetard ? `<span style="color:#C0564B">en retard depuis le ${quand(b.prochain)}</span>` : `à faire le ${quand(b.prochain)}`}${wa(cl, Calc.bilanMsg(cl, enRetard), "lui demander")}${ok}`;
        (enRetard ? retard : bientot).push(li(txt));
        (enRetard ? courtRetard : courtBientot).push(`${cl.prenom} : bilan`);
      } else if (a.type === "bilan_fin") {
        retard.push(li(`${nom} — 🏁 bilan de fin à faire${wa(cl, Calc.bilanFinMsg(cl), "lui demander")}${ok}`));
        courtRetard.push(`${cl.prenom} : bilan de fin`);
      } else if (a.type === "fin_termine") {
        retard.push(li(`${nom} — ⏳ ${esc(a.label)}${wa(cl, Calc.renouvellementMsg(cl), "proposer la suite")}${ok}`));
        courtRetard.push(`${cl.prenom} : à renouveler`);
      } else if (a.type === "programme" || a.type === "nutrition_mensuelle") {
        const ps = Calc.programmeStatus(c, a.type === "programme" ? "sportif" : "nutrition");
        const enRetard = !ps || ps.jamais || ps.statut === "retard";
        const date = ps && ps.prochain ? (enRetard ? ` <span style="color:#C0564B">(échéance dépassée : ${quand(ps.prochain)})</span>` : ` (pour le ${quand(ps.prochain)})`) : "";
        (enRetard ? retard : bientot).push(li(`${nom} — ${a.icon} ${esc(a.label)}${date}${ok}`));
        (enRetard ? courtRetard : courtBientot).push(`${cl.prenom} : ${a.type === "programme" ? "programme" : "nutrition"}`);
      } else if (a.type === "prevoir_seances" || a.type === "seances") {
        const aCaler = Math.max(0, Calc.seancesStats(c.accompagnement, c.seances).restantes - aVenir);
        if (!aCaler) continue;
        bientot.push(li(`${nom} — ${a.icon} ${esc(a.label)} (encore ${aCaler} à caler)${ok}`));
        courtBientot.push(`${cl.prenom} : séances à caler`);
      }
    }
  }
  return { retard, bientot, courtRetard, courtBientot };
}

// ---- Notification push (v14) : même canal que les rappels du journal ---------
// Les abonnements (push_subs) sont ceux de l'iPhone d'Ornella. Un abonnement expiré
// (404 / 410) est supprimé, comme dans rappels-repas.
async function pushOrnella(title: string, body: string) {
  const { data: keys } = await supa.rpc("push_keys");
  if (!keys?.pub || !keys?.priv) return "pas de clés VAPID";
  webpush.setVapidDetails("mailto:" + ORNELLA, keys.pub, keys.priv);
  // Abonnements de l'ESPACE COACH (migration_24) ; à défaut seulement, ceux du journal.
  const { data: coach } = await supa.from("coach_push_subs").select("endpoint,p256dh,auth");
  const viaCoach = !!(coach && coach.length);
  const subs = viaCoach ? coach : (await supa.rpc("push_subs_list")).data;
  let sent = 0;
  for (const s of subs || []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ title, body, url: `${ESPACE}/coach.html` }), { TTL: 6 * 3600 });
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        if (viaCoach) await supa.from("coach_push_subs").delete().eq("endpoint", s.endpoint);
        else await supa.rpc("push_sub_delete", { ep: s.endpoint });
      }
    }
  }
  return sent;
}
// « Linda : bilan · Béatrice : bilan · … » coupé proprement (une notification iPhone
// n'affiche que 3-4 lignes).
function resumeCourt(brut: string[], max = 150) {
  // Regroupe par cliente : « Linda : bilan », « Linda : nutrition » → « Linda : bilan + nutrition ».
  const ordre: string[] = [], quoi: Record<string, string[]> = {};
  for (const x of brut) {
    const i = x.indexOf(" : "); const qui = i > 0 ? x.slice(0, i) : x; const q = i > 0 ? x.slice(i + 3) : "";
    if (!quoi[qui]) { quoi[qui] = []; ordre.push(qui); }
    if (q && !quoi[qui].includes(q)) quoi[qui].push(q);
  }
  const items = ordre.map((qui) => quoi[qui].length ? `${qui} : ${quoi[qui].join(" + ")}` : qui);
  let out = "";
  for (let i = 0; i < items.length; i++) {
    const next = out ? out + " · " + items[i] : items[i];
    if (next.length > max) return out + ` · +${items.length - i} autre${items.length - i > 1 ? "s" : ""}`;
    out = next;
  }
  return out;
}
// Titre + texte de la notification, ou null s'il n'y a rien à faire.
function notifSuivi(suivi: { courtRetard: string[]; courtBientot: string[] }, nbSeances: number) {
  const nbClientes = (l: string[]) => new Set(l.map((x) => x.split(" : ")[0])).size;
  const nR = nbClientes(suivi.courtRetard), nB = nbClientes(suivi.courtBientot);
  if (!nR && !nB) return null;
  const title = nR ? `🔴 ${nR} cliente${nR > 1 ? "s" : ""} en retard` : `🟠 ${nB} cliente${nB > 1 ? "s" : ""} à suivre cette semaine`;
  let body = resumeCourt(nR ? suivi.courtRetard : suivi.courtBientot);
  if (nR && nB) body += ` — et ${nB} à prévoir`;
  if (nbSeances) body += ` · 📅 ${nbSeances} séance${nbSeances > 1 ? "s" : ""} aujourd'hui`;
  return { title, body };
}

Deno.serve(async (req) => {
  const CRON = await secret("CRON_SECRET", "cron_secret");
  const url = new URL(req.url);

  // ---- Lien « ✅ C'est fait » depuis le récap ------------------------------
  const fait = url.searchParams.get("fait");
  if (fait) {
    if (!CRON || !/^[0-9a-f-]{36}$/i.test(fait) || url.searchParams.get("s") !== (await signe(fait, CRON))) return page("Lien invalide.", 403);
    const { data, error } = await supa.from("taches_coach").update({ faite: true, faite_le: new Date().toISOString() }).eq("id", fait).select("titre");
    if (error) return page("Oups, erreur : " + error.message, 500);
    const titre = data && data[0] ? data[0].titre : "Tâche";
    return page(`✅ C'est noté, Ornella !\n\n« ${titre} » est cochée : elle ne reviendra plus dans ton récap du matin.\n\nTu peux fermer cette page.`);
  }

  // ---- Lien « ❌ Pas eu lieu » (séance de la veille cochée d'office) --------
  const pasFaite = url.searchParams.get("pasfaite");
  if (pasFaite) {
    if (!CRON || !/^[0-9a-f-]{36}$/i.test(pasFaite) || url.searchParams.get("s") !== (await signeSeance(pasFaite, CRON))) return page("Lien invalide.", 403);
    const { data, error } = await supa.from("seances").update({ statut: "annulee" }).eq("id", pasFaite).select("date,cliente_id");
    if (error) return page("Oups, erreur : " + error.message, 500);
    const se = data && data[0] ? data[0] : null;
    let qui = "";
    if (se) { const { data: cl } = await supa.from("clientes").select("prenom").eq("id", se.cliente_id).maybeSingle(); qui = cl?.prenom || ""; }
    return page(`❌ C'est noté, Ornella !\n\nLa séance${qui ? " de " + qui : ""}${se ? " du " + jourLong(se.date) : ""} est marquée « pas eu lieu » : elle n'est plus comptée comme faite.\n\nTu peux fermer cette page.`);
  }

  // ---- Lien « ✅ C'est fait » sur une ligne du suivi (bilan, programme…) ----
  const suiviId = url.searchParams.get("suivi");
  if (suiviId) {
    const type = url.searchParams.get("t") || "";
    if (!CRON || !/^[0-9a-f-]{36}$/i.test(suiviId) || !MASQUE_JOURS[type] || url.searchParams.get("s") !== (await signeSuivi(suiviId, type, CRON))) return page("Lien invalide.", 403);
    const retour = parisDay(MASQUE_JOURS[type]);
    const { error } = await supa.from("recap_masques").upsert({ cliente_id: suiviId, type, jusqu_au: retour }, { onConflict: "cliente_id,type" });
    if (error) return page("Oups, erreur : " + error.message, 500);
    return page(`✅ C'est noté, Ornella !\n\nCette ligne ne reviendra pas dans ton récap avant le ${jourLong(retour)}.\n\nTu peux fermer cette page.`);
  }

  if (!CRON || req.headers.get("x-cron-secret") !== CRON) return new Response("Forbidden", { status: 403 });
  const dry = url.searchParams.get("dry") === "1";
  const today = parisDay(0), demain = parisDay(1), hier = parisDay(-1), j3 = parisDay(-3);

  // ?push=1 → UNIQUEMENT la notification du suivi clientes (pour tester) : aucun mail,
  // aucune séance cochée, aucune tâche touchée.
  if (url.searchParams.get("push") === "1") {
    const [{ data: cls }, { data: sjr }] = await Promise.all([
      supa.from("clientes").select("id,prenom,nom,type,statut,telephone,adresse,tutoiement,access_code,rappels_email"),
      supa.from("seances").select("id").eq("date", today).eq("statut", "prevue"),
    ]);
    const notif = notifSuivi(await suiviClientes(cls || [], CRON), (sjr || []).length);
    if (!notif) return Response.json({ push: "rien à signaler" });
    return Response.json({ push: { ...notif, envoi: dry ? "dry" : await pushOrnella(notif.title, notif.body) } });
  }

  const [{ data: clientes }, { data: seances }, { data: accs }, { data: pays }, { data: qi }, { data: qn }, { data: bil }, { data: tachesBrutes }, { data: mens }, { data: hierPrevues }] = await Promise.all([
    supa.from("clientes").select("id,prenom,nom,type,statut,email_perso,telephone,adresse,tutoiement,access_code,profile_id,created_at,rappels_email"),
    supa.from("seances").select("id,cliente_id,date,heure,duree,type,statut,lieu").in("date", [today, demain]).eq("statut", "prevue").order("heure"),
    supa.from("accompagnements").select("cliente_id,prix,montant_du,date_fin,formule"),
    supa.from("paiements").select("cliente_id,montant,date,mode,created_at"),
    supa.from("questionnaire_initial").select("cliente_id,created_at"),
    supa.from("questionnaire_nutrition").select("cliente_id,created_at"),
    supa.from("bilans").select("cliente_id,created_at,saisi_par"),
    supa.from("taches_coach").select("id,titre,echeance,faite,cliente_id,created_at").eq("faite", false),
    supa.from("mensurations").select("cliente_id,created_at,saisi_par"),
    supa.from("seances").select("id,cliente_id,heure").eq("date", hier).eq("statut", "prevue").order("heure"),
  ]);
  const CL: Record<string, any> = {}; (clientes || []).forEach((c) => (CL[c.id] = c));
  const AC: Record<string, any> = {}; (accs || []).forEach((a) => (AC[a.cliente_id] = a));
  const tu = (c: any, t: string, v: string) => (c?.tutoiement ? t : v);
  const depuisHier = (x: any) => x.created_at && String(x.created_at).slice(0, 10) >= hier;
  const out: any = { rappels: [], relances: [], recap: "", auto_cochees: [], seances_cochees: [] };
  const aEnvoyerWA: string[] = [];

  // ---- 0) Auto-coche des tâches d'encaissement déjà payées ---------------
  // Tâche liée à une cliente, avec un montant « X € », échéance dans les 3 jours ou dépassée,
  // et un paiement de cette cliente ≥ X saisi APRÈS la création de la tâche (+1 min).
  // Un paiement ne coche qu'une seule tâche (ex. Peroncelle 150 € chaque mois).
  const paiementsUtilises = new Set<number>();
  const autoFaites: string[] = [];
  const tachesTriees = [...(tachesBrutes || [])].sort((a, b) => String(a.echeance || "9999").localeCompare(String(b.echeance || "9999")));
  for (const t of tachesTriees) {
    if (!t.cliente_id || !t.echeance || t.echeance > parisDay(3)) continue;
    if (!/(encaiss|récupér|recuper|solde|paiement|régler|payer)/i.test(t.titre)) continue;
    const m = String(t.titre).match(/(\d+(?:[.,]\d+)?)\s*€/); if (!m) continue;
    const montant = Number(m[1].replace(",", "."));
    const apres = Date.parse(t.created_at) + 60e3;
    const idx = (pays || []).findIndex((p, i) => !paiementsUtilises.has(i) && p.cliente_id === t.cliente_id
      && Number(p.montant) >= montant - 0.01 && Date.parse(p.created_at) > apres);
    if (idx >= 0) { paiementsUtilises.add(idx); autoFaites.push(t.id); out.auto_cochees.push(t.titre); }
  }
  if (!dry && autoFaites.length) await supa.from("taches_coach").update({ faite: true, faite_le: new Date().toISOString() }).in("id", autoFaites);
  const taches = (tachesBrutes || []).filter((t) => !autoFaites.includes(t.id));

  // ---- 0 bis) Séances de la VEILLE restées « prevue » → cochées d'office « realisee » ----
  // Uniquement la veille (jamais plus ancien). Le récap donne un lien « Pas eu lieu » par séance.
  const seancesHier = (hierPrevues || []).filter((s) => { const c = CL[s.cliente_id]; return c && c.statut !== "termine"; });
  if (!dry && seancesHier.length) await supa.from("seances").update({ statut: "realisee" }).in("id", seancesHier.map((s) => s.id));
  out.seances_cochees = seancesHier.map((s) => `${CL[s.cliente_id]?.prenom || "?"} ${h5(s.heure)}`);

  // ---- 1) Rappels J-1 ----------------------------------------------------
  for (const s of (seances || []).filter((x) => x.date === demain)) {
    const c = CL[s.cliente_id]; if (!c || c.statut === "termine") continue;
    if (c.rappels_email === false) continue;   // la cliente ne veut pas de rappel (ex. Béatrice)
    const quand = `${jourLong(demain)}${s.heure ? " à " + h5(s.heure) : ""}`;
    // Lieu de la séance (ex. la salle) ; à défaut, l'adresse de la cliente (sauf distanciel).
    const lieu = s.lieu || (c.type !== "distanciel" ? c.adresse : "");
    const msg = `Coucou ${c.prenom} 😊 Petit rappel : ${tu(c, "on se voit", "nous nous voyons")} demain, ${quand} 💪 ${tu(c, "Pense", "Pensez")} à ${tu(c, "ta", "votre")} bouteille d'eau. À demain ! Ornella`;
    if (c.email_perso) {
      const corps = `<p>${tu(c, "Coucou", "Bonjour")} ${esc(c.prenom)} 😊</p><p>Petit rappel : ${tu(c, "on se voit", "nous nous voyons")} <strong>demain, ${esc(quand)}</strong>${s.type ? ` (${esc(s.type)})` : ""}.</p>${lieu ? `<p>📍 ${esc(lieu)}</p>` : ""}<p>${tu(c, "Pense", "Pensez")} à ${tu(c, "ta", "votre")} bouteille d'eau et une tenue confortable 💪</p><p>Un empêchement ? ${tu(c, "Préviens-moi", "Prévenez-moi")} au plus vite sur WhatsApp : <a href="https://wa.me/${WA_ORNELLA}">ici</a>.</p><p>À demain !<br>Ornella</p>`;
      out.rappels.push({ cliente: c.prenom, envoi: await send(c.email_perso, c.prenom, `Rappel : ta séance demain ${s.heure ? "à " + h5(s.heure) : ""}`.replace("ta séance", tu(c, "ta séance", "votre séance")), emailHtml("Ta séance de demain 💪".replace("Ta", tu(c, "Ta", "Votre")), corps), dry) });
    }
    const wa = c.email_perso ? "" : waLink(c.telephone, msg);   // pas d'email → rappel WhatsApp à envoyer en 1 clic
    if (wa) aEnvoyerWA.push(`<li><a href="${wa}">📲 Rappel WhatsApp à ${esc(c.prenom)}</a> (${esc(quand)})</li>`);
  }

  // ---- 2) Relance questionnaire (J+3, une seule fois) --------------------
  const qiSet = new Set((qi || []).map((x) => x.cliente_id));
  for (const c of clientes || []) {
    if (c.statut === "termine" || !c.profile_id || qiSet.has(c.id)) continue;
    if (String(c.created_at).slice(0, 10) !== j3) continue;
    const lien = `${ESPACE}/espace.html?code=${encodeURIComponent(c.access_code || "")}`;
    if (c.email_perso) {
      const corps = `<p>${tu(c, "Coucou", "Bonjour")} ${esc(c.prenom)} 😊</p><p>Pour que je puisse construire ${tu(c, "ton", "votre")} accompagnement sur-mesure, il me manque ${tu(c, "ton", "votre")} <strong>questionnaire de démarrage</strong>. C'est surtout des cases à cocher, et ${tu(c, "tu peux", "vous pouvez")} le faire en plusieurs fois.</p><p style="text-align:center;margin:22px 0"><a href="${lien}" style="background:#C96358;color:#fff;padding:12px 22px;border-radius:30px;text-decoration:none;font-weight:700">Remplir mon questionnaire</a></p><p>À très vite !<br>Ornella</p>`;
      out.relances.push({ cliente: c.prenom, envoi: await send(c.email_perso, c.prenom, `${c.prenom}, ${tu(c, "ton", "votre")} questionnaire t'attend 📋`.replace("t'attend", tu(c, "t'attend", "vous attend")), emailHtml(tu(c, "Ton", "Votre") + " questionnaire de démarrage 📋", corps), dry) });
    }
    const wa = c.email_perso ? "" : waLink(c.telephone, `Coucou ${c.prenom} 😊 Petit rappel : ${tu(c, "ton", "votre")} questionnaire de démarrage ${tu(c, "t'attend", "vous attend")} dans ${tu(c, "ton", "votre")} espace, c'est grâce à lui que je prépare tout pour ${tu(c, "toi", "vous")} 💪 ${lien}`);
    if (wa) aEnvoyerWA.push(`<li><a href="${wa}">📲 Relancer ${esc(c.prenom)} pour son questionnaire</a></li>`);
  }

  // ---- 3) Récap du matin pour Ornella ------------------------------------
  const ligne = (t: string) => `<li style="margin:4px 0">${t}</li>`;
  const bloc = (titre: string, items: string[]) => items.length ? `<h3 style="font-size:15px;margin:18px 0 6px;color:#C96358">${titre}</h3><ul style="padding-left:18px;margin:0">${items.join("")}</ul>` : "";
  // Suivi clientes (bilans, programmes, nutrition…) — en tête du mail.
  let suivi = { retard: [] as string[], bientot: [] as string[], courtRetard: [] as string[], courtBientot: [] as string[] };
  try { suivi = await suiviClientes(clientes || [], CRON); } catch (e) { out.suivi_erreur = String((e as Error)?.message ?? e); }
  out.suivi = { retard: suivi.retard.length, bientot: suivi.bientot.length };
  const sJour = (seances || []).filter((x) => x.date === today).map((s) => {
    const c = CL[s.cliente_id] || {};
    const lieu = s.lieu || c.adresse;   // lieu de la séance d'abord (ex. la salle)
    const maps = lieu ? ` · <a href="https://maps.google.com/?q=${encodeURIComponent(lieu)}">itinéraire</a>` : "";
    return ligne(`<strong>${h5(s.heure) || "?"}</strong> — ${esc(c.prenom)}${lieu ? ` · ${esc(lieu)}` : ""}${maps}`);
  });
  // Séances de la veille cochées d'office, avec le lien « Pas eu lieu ».
  const cocheesHier: string[] = [];
  for (const s of seancesHier) {
    const lienPas = CRON ? ` · <a href="${FN_URL}?pasfaite=${s.id}&s=${await signeSeance(s.id, CRON)}" style="color:#C0564B;font-weight:700;text-decoration:none">❌ Pas eu lieu</a>` : "";
    cocheesHier.push(ligne(`${esc(CL[s.cliente_id]?.prenom)}${s.heure ? " · " + h5(s.heure) : ""}${lienPas}`));
  }
  const recus: string[] = [];
  (qi || []).filter(depuisHier).forEach((x) => recus.push(ligne(`📋 ${esc(CL[x.cliente_id]?.prenom)} a rempli son questionnaire de démarrage`)));
  (qn || []).filter(depuisHier).forEach((x) => recus.push(ligne(`🥗 ${esc(CL[x.cliente_id]?.prenom)} a rempli son questionnaire alimentaire`)));
  (bil || []).filter((x) => depuisHier(x) && x.saisi_par === "cliente").forEach((x) => recus.push(ligne(`📊 ${esc(CL[x.cliente_id]?.prenom)} a envoyé son bilan`)));
  const mensQui = new Set((mens || []).filter((x) => depuisHier(x) && x.saisi_par === "cliente").map((x) => x.cliente_id));
  mensQui.forEach((id) => recus.push(ligne(`📏 ${esc(CL[id]?.prenom)} a envoyé ses mensurations`)));
  // Paiements : on se base sur la DATE du paiement, pas sur la date de saisie.
  const payeHier = (p: any) => { const d = String(p.date || "").slice(0, 10); return !!d && d >= hier && d <= today; };
  const payes = (pays || []).filter(payeHier).map((p) => ligne(`💶 ${esc(CL[p.cliente_id]?.prenom)} : ${euro(Number(p.montant))}${p.mode ? " (" + esc(p.mode) + ")" : ""}`));
  // Lien « ✅ C'est fait » signé pour chaque tâche.
  const lienFait = async (t: any) => CRON && t.id ? ` · <a href="${FN_URL}?fait=${t.id}&s=${await signe(t.id, CRON)}" style="color:#2E7D4F;font-weight:700;text-decoration:none">✅ C'est fait</a>` : "";
  const rattacher: string[] = [];
  for (const t of taches.filter((t) => /rattacher/i.test(t.titre))) rattacher.push(ligne(esc(t.titre) + (await lienFait(t))));
  // Tâches : le jour J, et le lendemain en « dernier rappel ». Au-delà : plus rien.
  const aFaire: string[] = [];
  const echues = taches.filter((t) => !/rattacher/i.test(t.titre) && t.echeance && t.echeance <= today)
    .sort((a, b) => (a.echeance < b.echeance ? -1 : 1));
  for (const t of echues.filter((t) => t.echeance >= hier)) {
    aFaire.push(ligne(`${esc(t.titre)}${t.echeance < today ? ` <span style="color:#C0564B">(dernier rappel)</span>` : ""}${await lienFait(t)}`));
  }
  const autoTxt = out.auto_cochees.map((t: string) => ligne(`✅ Coché tout seul (paiement reçu) : ${esc(t)}`));
  const dettes: string[] = [];
  const fins: string[] = [];
  for (const c of clientes || []) {
    if (c.statut === "termine") continue;
    const a = AC[c.id]; if (!a) continue;
    // Seulement ce qu'Ornella a saisi comme « montant dû » (vrais retards), jamais le reste d'un contrat.
    const du = a.montant_du != null && a.montant_du !== "" ? Number(a.montant_du) : 0;
    if (du > 0.009) dettes.push(ligne(`${esc(c.prenom)} : ${euro(du)}`));
    if (a.date_fin && a.date_fin >= today && a.date_fin <= parisDay(14)) {
      const wa = waLink(c.telephone, `Coucou ${c.prenom} 😊 ${tu(c, "Ton", "Votre")} accompagnement se termine le ${jourLong(a.date_fin)}. On en parle pour la suite ? J'ai plein d'idées pour continuer ${tu(c, "tes", "vos")} progrès 💪`);
      fins.push(ligne(`${esc(c.prenom)} — fin le ${jourLong(a.date_fin)}${wa ? ` · <a href="${wa}">proposer de renouveler</a>` : ""}`));
    }
  }
  const envoyes = [
    ...autoTxt,
    ...out.rappels.map((r: any) => ligne(`✉️ Rappel de séance envoyé à ${esc(r.cliente)}`)),
    ...out.relances.map((r: any) => ligne(`✉️ Relance questionnaire envoyée à ${esc(r.cliente)}`)),
  ];
  const corps = `<p>Bonjour Ornella ☀️ Voici ta journée du <strong>${jourLong(today)}</strong>.</p>`
    + bloc(`🔴 En retard — à faire aujourd'hui (${suivi.retard.length})`, suivi.retard)
    + bloc(`🟠 À prévoir cette semaine (${suivi.bientot.length})`, suivi.bientot)
    + (sJour.length ? bloc(`📅 Tes séances aujourd'hui (${sJour.length})`, sJour) : `<p>📅 Aucune séance aujourd'hui.</p>`)
    + bloc("✅ Séances d'hier cochées comme faites", cocheesHier)
    + (cocheesHier.length ? `<p style="font-size:12px;color:#8A766D;margin:6px 0 0">Tu ne les avais pas cochées, je l'ai fait pour toi. Une séance n'a pas eu lieu ? Appuie sur « ❌ Pas eu lieu » : elle ne sera pas comptée.</p>` : "")
    + bloc("📌 À faire / à encaisser aujourd'hui", aFaire)
    + (aFaire.length ? `<p style="font-size:12px;color:#8A766D;margin:6px 0 0">Déjà fait ? Appuie sur « ✅ C'est fait » : la ligne ne reviendra plus.</p>` : "")
    + bloc("🆕 Reçu depuis hier", recus)
    + bloc("💶 Paiements reçus depuis hier", payes)
    + bloc("⚠️ Paiements à rattacher", rattacher)
    + bloc("📲 À envoyer toi-même sur WhatsApp (1 clic)", aEnvoyerWA)
    + bloc("🤖 Déjà fait pour toi", envoyes)
    + bloc("🔁 Fins de suivi dans les 14 jours", fins)
    + bloc("💳 On te doit encore", dettes)
    + `<p style="margin-top:20px"><a href="${ESPACE}/coach.html" style="color:#C96358;font-weight:700">Ouvrir mon espace coach →</a></p>`;
  out.recap = corps;
  // Objet : le nombre de retards d'abord → visible directement dans la notification du téléphone.
  const sujetRetard = suivi.retard.length ? `🔴 ${suivi.retard.length} en retard · ` : "";
  out.recap_envoi = await send(ORNELLA, "Ornella", `${sujetRetard}☀️ Ta journée du ${jourLong(today)}${sJour.length ? ` — ${sJour.length} séance${sJour.length > 1 ? "s" : ""}` : ""}`, emailHtml("Ton récap du matin", corps), dry, false);

  // ---- 4) Notification push sur le téléphone (v14) ---------------------------
  // Seulement s'il y a quelque chose à faire : pas de notification « tout va bien ».
  const notif = notifSuivi(suivi, sJour.length);
  if (notif) {
    out.push = { ...notif };
    if (!dry) {
      try { out.push.envoi = await pushOrnella(notif.title, notif.body); } catch (e) { out.push.envoi = "erreur " + String((e as Error)?.message ?? e); }
    }
  }
  return Response.json(out);
});
