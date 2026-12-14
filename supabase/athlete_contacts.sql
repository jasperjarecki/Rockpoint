-- Athlete emails for the coach's contact list (email pop-up in the athlete view).
-- NOT APPLIED YET. Apply only after the sign-in / access-rules lockdown is live,
-- so these emails are never readable with the public app key.
create table if not exists public.athlete_contacts (
  athlete_id   text primary key references public.athletes(id) on delete cascade,
  email        text not null check (email ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'),
  parent_email text check (parent_email is null or parent_email ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'),
  updated_at   timestamptz not null default now()
);

alter table public.athlete_contacts enable row level security;
revoke all on public.athlete_contacts from anon;

-- Access rules use the lockdown's helper functions (rp_can_access_athlete:
-- admin all, coach own athletes, athlete own row).
create policy "read contacts you can access" on public.athlete_contacts
  for select to authenticated
  using (public.rp_can_access_athlete(athlete_id));
create policy "add own contact" on public.athlete_contacts
  for insert to authenticated
  with check (athlete_id = public.rp_athlete_id()
              or (public.rp_is_coach() and public.rp_can_access_athlete(athlete_id)));
create policy "update own contact" on public.athlete_contacts
  for update to authenticated
  using (public.rp_can_access_athlete(athlete_id))
  with check (athlete_id = public.rp_athlete_id()
              or (public.rp_is_coach() and public.rp_can_access_athlete(athlete_id)));
