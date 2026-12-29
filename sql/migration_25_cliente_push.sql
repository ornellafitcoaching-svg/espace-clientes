-- ============================================================================
-- migration_25 — Notifications push des CLIENTES (mini-appli « Mon suivi »).
--
-- La cliente ajoute son espace à l'écran d'accueil et active les notifications :
-- son abonnement est rangé ici (une ligne par téléphone). La fonction notif-clientes
-- (toutes les 5 min) lui envoie :
--   • 📅 la veille d'une séance (à partir de 18 h) ;
--   • 📊 « c'est le moment de faire ton bilan » (le jour J, relance à J+3) ;
--   • 📥 « ton nouveau programme est disponible » (dès qu'Ornella l'envoie).
-- notif_cliente_log garantit qu'une même notification ne part qu'une fois.
--
-- Aucune policy RLS : tables lisibles uniquement par le service (fonctions Edge).
-- La cliente s'abonne / se désabonne via les RPC ci-dessous (sa fiche = profile_id).
-- ============================================================================
create table if not exists public.cliente_push_subs (
  endpoint   text primary key,
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists cliente_push_subs_cliente_idx on public.cliente_push_subs (cliente_id);
alter table public.cliente_push_subs enable row level security;

create table if not exists public.notif_cliente_log (
  ref        text primary key,          -- ex. seance:<id>, bilan:<cliente>:<date>:<j>, prog:<id>
  cliente_id uuid references public.clientes(id) on delete cascade,
  sent_at    timestamptz not null default now()
);
alter table public.notif_cliente_log enable row level security;

create or replace function public.cliente_push_subscribe(sub jsonb, ua text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select id into cid from public.clientes where profile_id = auth.uid() limit 1;
  if cid is null then raise exception 'Aucune fiche cliente pour cette session'; end if;
  if coalesce(sub->>'endpoint', '') = '' or coalesce(sub->'keys'->>'p256dh', '') = '' or coalesce(sub->'keys'->>'auth', '') = '' then
    raise exception 'Abonnement incomplet';
  end if;
  insert into public.cliente_push_subs (endpoint, cliente_id, p256dh, auth, user_agent)
  values (sub->>'endpoint', cid, sub->'keys'->>'p256dh', sub->'keys'->>'auth', left(ua, 300))
  on conflict (endpoint) do update
    set cliente_id = excluded.cliente_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
end $$;

create or replace function public.cliente_push_unsubscribe(ep text)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.cliente_push_subs s
  using public.clientes c
  where s.endpoint = ep and c.id = s.cliente_id and c.profile_id = auth.uid();
end $$;

revoke all on function public.cliente_push_subscribe(jsonb, text) from public, anon;
revoke all on function public.cliente_push_unsubscribe(text) from public, anon;
grant execute on function public.cliente_push_subscribe(jsonb, text) to authenticated;
grant execute on function public.cliente_push_unsubscribe(text) to authenticated;
