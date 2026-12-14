-- Rock Point: step 2 of the sign-in lockdown. Turns on access rules so only
-- signed-in people see data, each only their own share. {S} is the schema
-- (public for real; a throwaway copy for testing). Needs step 1 first.
-- Undo: alter table ... disable row level security on each table.

-- Athletes may edit their own survey answers and settings, never who coaches
-- them or what features they have.
create or replace function {S}.rp_guard_athlete_update() returns trigger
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
drop trigger if exists rp_guard_athlete_update on {S}.athletes;
create trigger rp_guard_athlete_update before update on {S}.athletes
  for each row execute function {S}.rp_guard_athlete_update();

-- ── Table privileges: nothing for signed-out visitors ─────────────────────
revoke all on all tables in schema {S} from anon;
revoke truncate, references, trigger on all tables in schema {S} from authenticated;
grant select, insert, update, delete on
  {S}.athletes, {S}.plans, {S}.progress, {S}.plan_backups, {S}.templates, {S}.fatigue_logs,
  {S}.progress_backups, {S}.feedback, {S}.fatigue_log_backups, {S}.plan_archives, {S}.pyramid_logs,
  {S}.exercise_comments, {S}.library_categories, {S}.library_exercises, {S}.billing,
  {S}.athlete_activity, {S}.coach_notes, {S}.messages
  to authenticated;
-- Passwords are never readable through the app's key.
revoke all on {S}.credentials, {S}.coach_settings from authenticated;
revoke all on {S}.coaches from authenticated;
grant select (id, name) on {S}.coaches to authenticated;
grant insert (id, name, password), update (name, password), delete on {S}.coaches to authenticated;

-- ── Turn on the rules ──────────────────────────────────────────────────────
alter table {S}.athletes            enable row level security;
alter table {S}.plans               enable row level security;
alter table {S}.progress            enable row level security;
alter table {S}.credentials         enable row level security;
alter table {S}.coach_settings      enable row level security;
alter table {S}.plan_backups        enable row level security;
alter table {S}.coaches             enable row level security;
alter table {S}.templates           enable row level security;
alter table {S}.fatigue_logs        enable row level security;
alter table {S}.progress_backups    enable row level security;
alter table {S}.feedback            enable row level security;
alter table {S}.fatigue_log_backups enable row level security;
alter table {S}.plan_archives       enable row level security;
alter table {S}.pyramid_logs        enable row level security;
alter table {S}.exercise_comments   enable row level security;
alter table {S}.library_categories  enable row level security;
alter table {S}.library_exercises   enable row level security;
alter table {S}.billing             enable row level security;
alter table {S}.athlete_activity    enable row level security;
alter table {S}.coach_notes         enable row level security;
alter table {S}.messages            enable row level security;
-- credentials and coach_settings get no rules at all: closed to the app.

-- athletes
create policy rp_select on {S}.athletes for select to authenticated using ({S}.rp_can_access_athlete(id));
create policy rp_insert on {S}.athletes for insert to authenticated
  with check (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and coach_id = public.rp_coach_id()));
create policy rp_update on {S}.athletes for update to authenticated using ({S}.rp_can_access_athlete(id))
  with check (public.rp_role() = 'admin'
           or (public.rp_role() = 'coach' and coach_id = public.rp_coach_id())
           or (public.rp_role() = 'athlete' and id = public.rp_athlete_id()));
create policy rp_delete on {S}.athletes for delete to authenticated using (public.rp_is_coach() and {S}.rp_can_access_athlete(id));

-- plans and progress: athlete can read and write their own, only coaches delete
create policy rp_rw on {S}.plans for select to authenticated using ({S}.rp_can_access_athlete(athlete_id));
create policy rp_ins on {S}.plans for insert to authenticated with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_upd on {S}.plans for update to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_del on {S}.plans for delete to authenticated using (public.rp_is_coach() and {S}.rp_can_access_athlete(athlete_id));
create policy rp_rw on {S}.progress for select to authenticated using ({S}.rp_can_access_athlete(athlete_id));
create policy rp_ins on {S}.progress for insert to authenticated with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_upd on {S}.progress for update to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_del on {S}.progress for delete to authenticated using (public.rp_is_coach() and {S}.rp_can_access_athlete(athlete_id));

-- per-athlete logs and backups: everything limited to that athlete's people
create policy rp_all on {S}.plan_backups        for all to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_all on {S}.progress_backups    for all to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_all on {S}.fatigue_log_backups for all to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_all on {S}.plan_archives       for all to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_all on {S}.fatigue_logs        for all to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_all on {S}.pyramid_logs        for all to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_all on {S}.athlete_activity    for all to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));

-- messages and comments: an athlete can only post as the athlete
create policy rp_select on {S}.messages for select to authenticated using ({S}.rp_can_access_athlete(athlete_id));
create policy rp_insert on {S}.messages for insert to authenticated
  with check ({S}.rp_can_access_athlete(athlete_id) and (public.rp_role() <> 'athlete' or author = 'athlete'));
create policy rp_update on {S}.messages for update to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_delete on {S}.messages for delete to authenticated using ({S}.rp_can_access_athlete(athlete_id));
create policy rp_select on {S}.exercise_comments for select to authenticated using ({S}.rp_can_access_athlete(athlete_id));
create policy rp_insert on {S}.exercise_comments for insert to authenticated
  with check ({S}.rp_can_access_athlete(athlete_id) and (public.rp_role() <> 'athlete' or author = 'athlete'));
create policy rp_update on {S}.exercise_comments for update to authenticated using ({S}.rp_can_access_athlete(athlete_id)) with check ({S}.rp_can_access_athlete(athlete_id));
create policy rp_delete on {S}.exercise_comments for delete to authenticated using ({S}.rp_can_access_athlete(athlete_id));

-- billing: coaches only
create policy rp_all on {S}.billing for all to authenticated
  using (public.rp_is_coach() and {S}.rp_can_access_athlete(athlete_id))
  with check (public.rp_is_coach() and {S}.rp_can_access_athlete(athlete_id));

-- feedback: athletes send their own, only the admin reads
create policy rp_insert on {S}.feedback for insert to authenticated
  with check (athlete_id = public.rp_athlete_id() or public.rp_is_coach());
create policy rp_select on {S}.feedback for select to authenticated using (public.rp_role() = 'admin');
create policy rp_delete on {S}.feedback for delete to authenticated using (public.rp_role() = 'admin');

-- templates: admin all, a coach their own
create policy rp_all on {S}.templates for all to authenticated
  using (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and coach_id = public.rp_coach_id()))
  with check (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and coach_id = public.rp_coach_id()));

-- coach notes (incl. season phases): admin all, a coach their own keys
create policy rp_all on {S}.coach_notes for all to authenticated
  using (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and coach_id in (public.rp_coach_id(), public.rp_coach_id() || ':season-phases')))
  with check (public.rp_role() = 'admin' or (public.rp_role() = 'coach' and coach_id in (public.rp_coach_id(), public.rp_coach_id() || ':season-phases')));

-- exercise library: everyone signed in reads, coaches change
create policy rp_select on {S}.library_categories for select to authenticated using (public.rp_role() <> '');
create policy rp_write  on {S}.library_categories for all    to authenticated using (public.rp_is_coach()) with check (public.rp_is_coach());
create policy rp_select on {S}.library_exercises  for select to authenticated using (public.rp_role() <> '');
create policy rp_write  on {S}.library_exercises  for all    to authenticated using (public.rp_is_coach()) with check (public.rp_is_coach());

-- coaches list: everyone signed in sees names, only the admin changes it
create policy rp_select on {S}.coaches for select to authenticated using (public.rp_role() <> '');
create policy rp_insert on {S}.coaches for insert to authenticated with check (public.rp_role() = 'admin');
create policy rp_update on {S}.coaches for update to authenticated using (public.rp_role() = 'admin') with check (public.rp_role() = 'admin');
create policy rp_delete on {S}.coaches for delete to authenticated using (public.rp_role() = 'admin');
