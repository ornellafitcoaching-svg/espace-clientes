-- ============================================================================
-- migration_24 — Notifications push de l'ESPACE COACH (téléphone d'Ornella).
--
-- Jusqu'ici les alertes passaient par l'abonnement de l'appli « journal alimentaire »
-- (table push_subs). Désormais l'espace coach, ajouté à l'écran d'accueil, a ses
-- propres abonnements : coach_push_subs. Les fonctions assistant-quotidien et
-- notif-bilans envoient à ces abonnements (et au journal seulement s'il n'y en a aucun).
--
-- Aucune policy RLS : la table n'est lisible que par le service (fonctions Edge).
-- La coach s'abonne / se désabonne via les deux RPC ci-dessous (réservées à is_coach()).
-- ============================================================================
create table if not exists public.coach_push_subs (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now()
);
alter table public.coach_push_subs enable row level security;

create or replace function public.coach_push_subscribe(sub jsonb, ua text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Réservé à la coach'; end if;
  if coalesce(sub->>'endpoint', '') = '' or coalesce(sub->'keys'->>'p256dh', '') = '' or coalesce(sub->'keys'->>'auth', '') = '' then
    raise exception 'Abonnement incomplet';
  end if;
  insert into public.coach_push_subs (endpoint, p256dh, auth, user_agent)
  values (sub->>'endpoint', sub->'keys'->>'p256dh', sub->'keys'->>'auth', left(ua, 300))
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
end $$;

create or replace function public.coach_push_unsubscribe(ep text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Réservé à la coach'; end if;
  delete from public.coach_push_subs where endpoint = ep;
end $$;

revoke all on function public.coach_push_subscribe(jsonb, text) from public, anon;
revoke all on function public.coach_push_unsubscribe(text) from public, anon;
grant execute on function public.coach_push_subscribe(jsonb, text) to authenticated;
grant execute on function public.coach_push_unsubscribe(text) to authenticated;
