-- Library sorter: a separate store for the exercise cards the admin sorts.
-- Additive only. Nothing here reads from or writes to plans, plan_archives,
-- templates or library_exercises; linking plan entries to these cards is a
-- later, separate decision.

create table if not exists public.library_drafts (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  kind        text not null default 'exercise' check (kind in ('exercise', 'checkin', 'not_exercise')),
  aliases     text[] not null default '{}',   -- plan names this card covers, as written
  sets        text not null default '',       -- default sets x reps
  description text not null default '',       -- full version, first time an athlete sees it
  cues        text not null default '',       -- short version, once they know it
  phases      text[] not null default '{}',
  category_id uuid references public.library_categories(id) on delete set null,
  demo_url    text not null default '',
  demo_start  integer,
  covers      integer not null default 0,     -- plan entries covered when saved
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

revoke all on public.library_drafts from anon;
grant select, insert, update, delete on public.library_drafts to authenticated;
alter table public.library_drafts enable row level security;

-- Admin only, read and write.
create policy rp_admin_all on public.library_drafts for all to authenticated
  using (public.rp_role() = 'admin') with check (public.rp_role() = 'admin');
