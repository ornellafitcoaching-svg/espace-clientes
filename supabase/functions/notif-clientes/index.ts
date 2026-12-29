// ============================================================================
// notif-clientes — notifications push des CLIENTES (mini-appli « Mon suivi »).
//
// pg_cron toutes les 5 min. Ne concerne QUE les clientes qui ont activé les
// notifications sur leur téléphone (table cliente_push_subs, migration_25).
//
//  📅 SÉANCE DEMAIN : entre 18 h et 22 h (Paris), pour chaque séance « prevue » du
//     lendemain. Pas si rappels_email = false (cliente qui ne veut pas de rappel) ni
//     si elle est « termine ». Une fois par séance.
//  📊 BILAN : entre 10 h et 20 h, le jour où le bilan tombe (Calc.bilanEtat, même calcul
//     que l'espace coach) puis une relance 3 jours après s'il n'est toujours pas fait.
//     Clientes « active » seulement, pas les formules « sans suivi », pas après la fin
//     du suivi (là c'est le bilan de fin, géré par Ornella).
//  📥 PROGRAMME : entre 8 h et 22 h, dès qu'un programme est marqué envoyé (envoye = true)
//     avec une date d'envoi d'hier/aujourd'hui ou créé depuis 2 jours. Une fois par programme.
//
// notif_cliente_log (ref unique) : une notification ne part JAMAIS deux fois.
// Tutoiement / vouvoiement selon la fiche. Icône « Mon suivi ».
// calc.js est GÉNÉRÉ : lancer `node tools/build-calc-suivi.mjs` avant de déployer.
//
// Appel : header x-cron-secret (private.config cron_secret).
// ?dry=1 → n'envoie rien, n'écrit rien, renvoie ce qui partirait (&heure=19 pour simuler l'heure).
// ============================================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

(globalThis as any).window = globalThis;
await import("./calc.js");
const Calc = (globalThis as any).Calc;

const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const ESPACE = "https://espace.ornellafitcoaching.com";
const ICON = "img/espace-192.png";

async function secret(name: string, key: string) {
  const env = Deno.env.get(name);
  if (env) return env;
  const { data } = await supa.rpc("get_private_config", { k: key });
  return (data as string | null) ?? "";
}
function parisDay(offset = 0) {
  const d = new Date(Date.now() + offset * 864e5);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
function parisHour() {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  return Number(p.find((x) => x.type === "hour")?.value);
}
const h5 = (h: string | null) => (h ? String(h).slice(0, 5).replace(":", "h") : "");
const group = (r: any) => { const m: Record<string, any[]> = {}; (r?.data || []).forEach((x: any) => (m[x.cliente_id] ||= []).push(x)); return m; };

type Notif = { ref: string; cliente_id: string; title: string; body: string; url: string };

Deno.serve(async (req) => {
  const CRON = await secret("CRON_SECRET", "cron_secret");
  if (!CRON || req.headers.get("x-cron-secret") !== CRON) return new Response("Forbidden", { status: 403 });
  const url = new URL(req.url);
  const dry = url.searchParams.get("dry") === "1";
  const hour = dry && url.searchParams.get("heure") ? Number(url.searchParams.get("heure")) : parisHour();
  const today = parisDay(0), demain = parisDay(1), hier = parisDay(-1), avantHier = parisDay(-2);

  // Seules les clientes abonnées comptent.
  const { data: subs } = await supa.from("cliente_push_subs").select("endpoint,cliente_id,p256dh,auth");
  if (!subs?.length) return Response.json({ abonnees: 0, envois: [] });
  const ids = [...new Set(subs.map((s) => s.cliente_id))];
  const { data: clientes } = await supa.from("clientes").select("id,prenom,statut,tutoiement,rappels_email,type").in("id", ids);
  const CL: Record<string, any> = {}; (clientes || []).forEach((c) => (CL[c.id] = c));
  const tu = (c: any, a: string, b: string) => (c?.tutoiement === false ? b : a);
  const candidats: Notif[] = [];

  // ---- 1) 📅 Séance demain (18 h → 22 h) ----------------------------------
  if (hour >= 18 && hour < 22) {
    const { data: se } = await supa.from("seances").select("id,cliente_id,heure,lieu")
      .eq("date", demain).eq("statut", "prevue").in("cliente_id", ids);
    for (const s of se || []) {
      const c = CL[s.cliente_id];
      if (!c || c.statut === "termine" || c.rappels_email === false) continue;
      candidats.push({
        ref: "seance:" + s.id, cliente_id: c.id,
        title: `📅 Demain${s.heure ? " à " + h5(s.heure) : ""}, ${tu(c, "on se voit", "nous nous voyons")} 💪`,
        body: (s.lieu ? `📍 ${s.lieu} · ` : "") + tu(c, "Pense à ta bouteille d'eau 💧 Un empêchement ? Préviens-moi vite.",
          "Pensez à votre bouteille d'eau 💧 Un empêchement ? Prévenez-moi vite."),
        url: `${ESPACE}/mon-espace.html?v=seances`,
      });
    }
  }

  // ---- 2) 📊 Bilan : jour J et relance J+3 (10 h → 20 h) -------------------
  // (Calc compare à la date du serveur, en UTC : identique à la date de Paris sur ce créneau.)
  if (hour >= 10 && hour < 20) {
    const actives = ids.filter((id) => CL[id]?.statut === "active");
    if (actives.length) {
      const [acc, bil, bdem, qi, mens] = await Promise.all([
        supa.from("accompagnements").select("cliente_id,date_debut,date_fin,formule").in("cliente_id", actives).order("date_debut", { ascending: true }),
        supa.from("bilans").select("cliente_id,date,saisi_par,created_at").in("cliente_id", actives),
        supa.from("bilans_demarrage").select("cliente_id,date,saisi_par,created_at").in("cliente_id", actives),
        supa.from("questionnaire_initial").select("cliente_id,date,saisi_par,created_at").in("cliente_id", actives),
        supa.from("mensurations").select("cliente_id,saisi_par,created_at,date").in("cliente_id", actives),
      ]);
      const A: Record<string, any> = {}; (acc.data || []).forEach((a: any) => (A[a.cliente_id] = a));
      const B = group(bil), BD = group(bdem), QI = group(qi), M = group(mens);
      for (const id of actives) {
        const cl = CL[id];
        const c = { cliente: cl, accompagnement: A[id] || null, bilans: B[id] || [], bilansDemarrage: BD[id] || [],
          questionnaireInitial: QI[id] || [], mensurations: M[id] || [] };
        if (c.accompagnement?.date_fin && c.accompagnement.date_fin < today) continue;   // suivi fini → bilan de fin (Ornella)
        let b: any;
        try { b = Calc.bilanEtat(c); } catch (_) { continue; }
        if (!b || b.sansSuivi || (b.joursAvant !== 0 && b.joursAvant !== -3)) continue;
        candidats.push({
          ref: `bilan:${id}:${b.prochain}:${b.joursAvant}`, cliente_id: id,
          title: b.joursAvant === 0
            ? `📊 ${tu(cl, "C'est le moment de faire ton bilan", "C'est le moment de faire votre bilan")}`
            : `📊 ${tu(cl, "Petit rappel : ton bilan t'attend", "Petit rappel : votre bilan vous attend")}`,
          body: tu(cl, "2 minutes dans ton espace, et je peux ajuster ton programme 💪",
            "2 minutes dans votre espace, et je peux ajuster votre programme 💪"),
          url: `${ESPACE}/mon-espace.html?v=bilans`,
        });
      }
    }
  }

  // ---- 3) 📥 Nouveau programme envoyé (8 h → 22 h) ------------------------
  if (hour >= 8 && hour < 22) {
    const { data: progs } = await supa.from("programmes").select("id,cliente_id,kind,date_envoi,created_at")
      .eq("envoye", true).in("cliente_id", ids).or(`date_envoi.gte.${hier},created_at.gte.${avantHier}`);
    for (const p of progs || []) {
      const c = CL[p.cliente_id];
      if (!c || c.statut === "termine") continue;
      const nut = p.kind === "nutrition";
      candidats.push({
        ref: "prog:" + p.id, cliente_id: c.id,
        title: "📥 " + (nut ? tu(c, "Ton nouveau programme nutrition est prêt", "Votre nouveau programme nutrition est prêt")
                            : tu(c, "Ton nouveau programme est prêt", "Votre nouveau programme est prêt")),
        body: tu(c, "Il t'attend dans ton espace. Touche pour le découvrir 💪", "Il vous attend dans votre espace. Touchez pour le découvrir 💪"),
        url: `${ESPACE}/mon-espace.html?v=${nut ? "nutrition" : "programmes"}`,
      });
    }
  }

  // ---- Envoi (une seule fois par ref) --------------------------------------
  const out: any[] = [];
  if (!candidats.length) return Response.json({ abonnees: ids.length, heure: hour, envois: out });
  const { data: keys } = await supa.rpc("push_keys");
  if (!keys?.pub || !keys?.priv) return Response.json({ erreur: "clés VAPID manquantes" }, { status: 500 });
  webpush.setVapidDetails("mailto:ornellafit.coaching@gmail.com", keys.pub, keys.priv);

  for (const n of candidats) {
    const prenom = CL[n.cliente_id]?.prenom;
    if (dry) {
      const { data: deja } = await supa.from("notif_cliente_log").select("ref").eq("ref", n.ref).maybeSingle();
      out.push({ prenom, ref: n.ref, title: n.title, body: n.body, deja_envoyee: !!deja });
      continue;
    }
    // On réserve la ref AVANT d'envoyer : si elle existe déjà, la notification est déjà partie.
    const { error } = await supa.from("notif_cliente_log").insert({ ref: n.ref, cliente_id: n.cliente_id });
    if (error) continue;
    let sent = 0;
    for (const s of subs.filter((x) => x.cliente_id === n.cliente_id)) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: n.title, body: n.body, url: n.url, icon: ICON }), { TTL: 12 * 3600 });
        sent++;
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) await supa.from("cliente_push_subs").delete().eq("endpoint", s.endpoint);
      }
    }
    // Rien n'est parti (erreur passagère) → on libère la ref pour retenter au prochain passage.
    if (!sent) await supa.from("notif_cliente_log").delete().eq("ref", n.ref);
    out.push({ prenom, ref: n.ref, title: n.title, sent });
  }
  return Response.json({ abonnees: ids.length, heure: hour, envois: out });
});
