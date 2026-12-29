// ============================================================================
// push-coach — bouton « Envoyer une notification test » de l'espace coach.
// Appel depuis coach.html (sb.functions.invoke) avec la session de la coach :
// on vérifie le jeton + profiles.role = 'coach', puis on envoie une notification
// à tous les abonnements de coach_push_subs (migration_24). 404/410 → supprimé.
// ============================================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const ORIGINS = ["https://espace.ornellafitcoaching.com", "https://ornellafitcoaching-svg.github.io"];

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";
  const cors = {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  const json = (b: unknown, status = 200) => Response.json(b, { status, headers: cors });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  // Seule la coach connectée peut déclencher un test.
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await supa.auth.getUser(token);
  if (!u?.user) return json({ error: "non connectée" }, 401);
  const { data: prof } = await supa.from("profiles").select("role").eq("id", u.user.id).maybeSingle();
  if (prof?.role !== "coach") return json({ error: "réservé à la coach" }, 403);

  const { data: keys } = await supa.rpc("push_keys");
  if (!keys?.pub || !keys?.priv) return json({ error: "clés VAPID manquantes" }, 500);
  webpush.setVapidDetails("mailto:ornellafit.coaching@gmail.com", keys.pub, keys.priv);
  const { data: subs } = await supa.from("coach_push_subs").select("endpoint,p256dh,auth");
  let sent = 0;
  const payload = JSON.stringify({
    title: "🔔 Notifications activées",
    body: "Tu recevras ici tes clientes en retard chaque matin et chaque bilan reçu 💪",
    url: "https://espace.ornellafitcoaching.com/coach.html",
  });
  for (const s of subs || []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 });
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) await supa.from("coach_push_subs").delete().eq("endpoint", s.endpoint);
    }
  }
  return json({ sent });
});
