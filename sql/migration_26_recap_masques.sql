-- ============================================================================
-- migration_26 — Lignes du récap du matin marquées « C'est fait ».
-- La ligne (cliente + type d'alerte) ne revient pas avant jusqu_au.
-- Aucune policy RLS : lue et écrite uniquement par la fonction assistant-quotidien.
-- ============================================================================
create table if not exists public.recap_masques (
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  type       text not null,
  jusqu_au   date not null,
  created_at timestamptz not null default now(),
  primary key (cliente_id, type)
);
alter table public.recap_masques enable row level security;
revoke all on public.recap_masques from anon, authenticated;
