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

-- Draft rules, to match the lockdown's sign-in claims (app_metadata role,
-- athlete_id, coach_id). Adjust names here if the lockdown settles on others.
create policy "athlete reads own contact" on public.athlete_contacts
  for select to authenticated
  using (athlete_id = auth.jwt() -> 'app_metadata' ->> 'athlete_id');
create policy "athlete adds own contact" on public.athlete_contacts
  for insert to authenticated
  with check (athlete_id = auth.jwt() -> 'app_metadata' ->> 'athlete_id');
create policy "athlete updates own contact" on public.athlete_contacts
  for update to authenticated
  using (athlete_id = auth.jwt() -> 'app_metadata' ->> 'athlete_id')
  with check (athlete_id = auth.jwt() -> 'app_metadata' ->> 'athlete_id');
create policy "admin reads all contacts" on public.athlete_contacts
  for select to authenticated
  using (auth.jwt() -> 'app_metadata' ->> 'role' = 'admin');
create policy "coach reads own athletes' contacts" on public.athlete_contacts
  for select to authenticated
  using (
    auth.jwt() -> 'app_metadata' ->> 'role' = 'coach'
    and exists (select 1 from public.athletes a
                where a.id = athlete_contacts.athlete_id
                  and a.coach_id = auth.jwt() -> 'app_metadata' ->> 'coach_id')
  );
