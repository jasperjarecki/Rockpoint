-- Rock Point: step 2 of the sign-in lockdown. Turns on access rules so only
-- signed-in people see data, each only their own share. public is the schema
-- (public for real; a throwaway copy for testing). Needs step 1 first.
-- Undo: alter table ... disable row level security on each table.

-- Athletes may edit their own survey answers and settings, never who coaches
-- them or what features they have.
create or replace function public.rp_guard_athlete_update() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if public.rp_role() = 'athlete' and (
       new.id is distinct from old.id or new.name is distinct from old.name
    or new.coach_id is distinct from old.coach_id or new.type is distinct from old.type
    or new.level is distinct from old.level or new.mode is distinct from old.mode
    or new.has_plan is distinct from old.has_plan or new.has_recoverbuddy is distinct from old.has_recoverbuddy
    or new.is_dev is distinct from old.is_dev) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists rp_guard_athlete_update on public.athletes;
create trigger rp_guard_athlete_update before update on public.athletes
  for each row execute function public.rp_guard_athlete_update();

-- ── Table privileges: nothing for signed-out visitors ─────────────────────
revoke all on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
grant select, insert, update, delete on
  public.athletes, public.plans, public.progress, public.plan_backups, public.templates, public.fatigue_logs,
  public.progress_backups, public.feedback, public.fatigue_log_backups, public.plan_archives, public.pyramid_logs,
  public.exercise_comments, public.library_categories, public.library_exercises, public.billing,
  public.athlete_activity, public.coach_notes, public.messages
  to authenticated;
-- Passwords are never readable through the app's key.
revoke all on public.credentials, public.coach_settings from authenticated;
revoke all on public.coaches from authenticated;
grant select (id, name) on public.coaches to authenticated;
grant insert (id, name, password), update (name, password), delete on public.coaches to authenticated;

-- ── Turn on the rules ──────────────────────────────────────────────────────
alter table public.athletes            enable row level security;
alter table public.plans               enable row level security;
alter table public.progress            enable row level security;
alter table public.credentials         enable row level security;
alter table public.coach_settings      enable row level security;
alter table public.plan_backups        enable row level security;
alter table public.coaches             enable row level security;
alter table public.templates           enable row level security;
alter table public.fatigue_logs        enable row level security;
alter table public.progress_backups    enable row level security;
alter table public.feedback            enable row level security;
alter table public.fatigue_log_backups enable row level security;
alter table public.plan_archives       enable row level security;
alter table public.pyramid_logs        enable row level security;
alter table public.exercise_comments   enable row level security;
alter table public.library_categories  enable row level security;
alter table public.library_exercises   enable row level security;
alter table public.billing             enable row level security;
alter table public.athlete_activity    enable row level security;
alter table public.coach_notes         enable row level security;
alter table public.messages            enable row level security;
-- credentials and coach_settings get no rules at all: closed to the app.

-- athletes
create policy rp_select on public.athletes for select to authenticated using (public.rp_can_access_athlete(id));
create policy rp_insert on public.athletes for insert to authenticated
  with check (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and coach_id = public.rp_coach_id()));
create policy rp_update on public.athletes for update to authenticated using (public.rp_can_access_athlete(id))
  with check (public.rp_role() = 'admin'
           or (public.rp_role() = 'coach' and coach_id = public.rp_coach_id())
           or (public.rp_role() = 'athlete' and id = public.rp_athlete_id()));
create policy rp_delete on public.athletes for delete to authenticated using (public.rp_is_coach() and public.rp_can_access_athlete(id));

-- plans and progress: athlete can read and write their own, only coaches delete
create policy rp_rw on public.plans for select to authenticated using (public.rp_can_access_athlete(athlete_id));
create policy rp_ins on public.plans for insert to authenticated with check (public.rp_can_access_athlete(athlete_id));
create policy rp_upd on public.plans for update to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_del on public.plans for delete to authenticated using (public.rp_is_coach() and public.rp_can_access_athlete(athlete_id));
create policy rp_rw on public.progress for select to authenticated using (public.rp_can_access_athlete(athlete_id));
create policy rp_ins on public.progress for insert to authenticated with check (public.rp_can_access_athlete(athlete_id));
create policy rp_upd on public.progress for update to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_del on public.progress for delete to authenticated using (public.rp_is_coach() and public.rp_can_access_athlete(athlete_id));

-- per-athlete logs and backups: everything limited to that athlete's people
create policy rp_all on public.plan_backups        for all to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_all on public.progress_backups    for all to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_all on public.fatigue_log_backups for all to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_all on public.plan_archives       for all to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_all on public.fatigue_logs        for all to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_all on public.pyramid_logs        for all to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_all on public.athlete_activity    for all to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));

-- messages and comments: an athlete can only post as the athlete
create policy rp_select on public.messages for select to authenticated using (public.rp_can_access_athlete(athlete_id));
create policy rp_insert on public.messages for insert to authenticated
  with check (public.rp_can_access_athlete(athlete_id) and (public.rp_role() <> 'athlete' or author = 'athlete'));
create policy rp_update on public.messages for update to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_delete on public.messages for delete to authenticated using (public.rp_can_access_athlete(athlete_id));
create policy rp_select on public.exercise_comments for select to authenticated using (public.rp_can_access_athlete(athlete_id));
create policy rp_insert on public.exercise_comments for insert to authenticated
  with check (public.rp_can_access_athlete(athlete_id) and (public.rp_role() <> 'athlete' or author = 'athlete'));
create policy rp_update on public.exercise_comments for update to authenticated using (public.rp_can_access_athlete(athlete_id)) with check (public.rp_can_access_athlete(athlete_id));
create policy rp_delete on public.exercise_comments for delete to authenticated using (public.rp_can_access_athlete(athlete_id));

-- billing: coaches only
create policy rp_all on public.billing for all to authenticated
  using (public.rp_is_coach() and public.rp_can_access_athlete(athlete_id))
  with check (public.rp_is_coach() and public.rp_can_access_athlete(athlete_id));

-- feedback: athletes send their own, only the admin reads
create policy rp_insert on public.feedback for insert to authenticated
  with check (athlete_id = public.rp_athlete_id() or public.rp_is_coach());
create policy rp_select on public.feedback for select to authenticated using (public.rp_role() = 'admin');
create policy rp_delete on public.feedback for delete to authenticated using (public.rp_role() = 'admin');

-- templates: admin all, a coach their own
create policy rp_all on public.templates for all to authenticated
  using (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and coach_id = public.rp_coach_id()))
  with check (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and coach_id = public.rp_coach_id()));

-- coach notes (incl. season phases): admin all, a coach their own keys
create policy rp_all on public.coach_notes for all to authenticated
  using (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and split_part(coach_id, ':', 1) = public.rp_coach_id()))
  with check (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and split_part(coach_id, ':', 1) = public.rp_coach_id()));

-- exercise library: everyone signed in reads, coaches change
create policy rp_select on public.library_categories for select to authenticated using (public.rp_role() <> '');
create policy rp_write  on public.library_categories for all    to authenticated using (public.rp_is_coach()) with check (public.rp_is_coach());
create policy rp_select on public.library_exercises  for select to authenticated using (public.rp_role() <> '');
create policy rp_write  on public.library_exercises  for all    to authenticated using (public.rp_is_coach()) with check (public.rp_is_coach());

-- coaches list: everyone signed in sees names, only the admin changes it
create policy rp_select on public.coaches for select to authenticated using (public.rp_role() <> '');
create policy rp_insert on public.coaches for insert to authenticated with check (public.rp_role() = 'admin');
create policy rp_update on public.coaches for update to authenticated using (public.rp_role() = 'admin') with check (public.rp_role() = 'admin');
create policy rp_delete on public.coaches for delete to authenticated using (public.rp_role() = 'admin');

-- ── Image uploads: anyone can still view the public images; only signed-in
-- coaches and athletes can add, replace or remove them.
drop policy if exists "allow all" on storage.objects;
drop policy if exists "Public access" on storage.objects;
create policy rp_images_select on storage.objects for select to authenticated
  using (bucket_id in ('athlete-images', 'exercise-images') and public.rp_role() <> '');
create policy rp_images_insert on storage.objects for insert to authenticated
  with check (bucket_id in ('athlete-images', 'exercise-images') and public.rp_role() <> '');
create policy rp_images_update on storage.objects for update to authenticated
  using (bucket_id in ('athlete-images', 'exercise-images') and public.rp_role() <> '')
  with check (bucket_id in ('athlete-images', 'exercise-images') and public.rp_role() <> '');
create policy rp_images_delete on storage.objects for delete to authenticated
  using (bucket_id in ('athlete-images', 'exercise-images') and public.rp_is_coach());
