-- Rock Point: step 1 of the sign-in lockdown (additive, safe to run while the
-- old app is live). Creates a real Supabase Auth account for every athlete,
-- coach and the admin, with the passwords stored hashed by Supabase.
-- Nothing here changes what the current app can read or write.
--
-- Accounts use made-up addresses (u-<uuid>@login.rockpointcoaching.com) that
-- nobody emails. People still sign in with their name + password; the app
-- looks up the address with rp_login_email().
--
-- Until step 2 (auth_2_lockdown.sql) runs, the old password columns stay the
-- source of truth and triggers copy every change into the accounts.

create schema if not exists rp_private;
revoke all on schema rp_private from public, anon, authenticated;

create table if not exists rp_private.accounts (
  kind    text not null check (kind in ('athlete', 'coach', 'admin')),
  ref_id  text not null,
  user_id uuid not null unique,
  primary key (kind, ref_id)
);
revoke all on rp_private.accounts from public, anon, authenticated;

-- Create, update or (blank password) remove the account for one person.
create or replace function rp_private.set_account_password(p_kind text, p_ref text, p_password text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid;
  v_email text;
  v_meta  jsonb;
  v_hash  text;
begin
  select a.user_id into v_uid from rp_private.accounts a where a.kind = p_kind and a.ref_id = p_ref;

  if coalesce(p_password, '') = '' then
    if v_uid is not null then
      delete from auth.users u where u.id = v_uid;      -- also removes identities and sessions
      delete from rp_private.accounts a where a.kind = p_kind and a.ref_id = p_ref;
    end if;
    return;
  end if;

  v_meta := jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'rp_role', p_kind)
    || case p_kind
         when 'athlete' then jsonb_build_object('athlete_id', p_ref)
         when 'coach'   then jsonb_build_object('coach_id', p_ref)
         else                jsonb_build_object('coach_id', 'admin')
       end;

  if v_uid is null then
    v_uid   := gen_random_uuid();
    v_email := 'u-' || v_uid::text || '@login.rockpointcoaching.com';
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', v_email,
            extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
            v_meta, '{}'::jsonb, now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_uid, v_uid::text,
            jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
            'email', now(), now(), now());
    insert into rp_private.accounts (kind, ref_id, user_id) values (p_kind, p_ref, v_uid);
  else
    select u.encrypted_password into v_hash from auth.users u where u.id = v_uid;
    if v_hash is not null and extensions.crypt(p_password, v_hash) = v_hash then
      update auth.users u set raw_app_meta_data = v_meta where u.id = v_uid and u.raw_app_meta_data is distinct from v_meta;
    else
      update auth.users u
         set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
             raw_app_meta_data  = v_meta,
             updated_at         = now()
       where u.id = v_uid;
      delete from auth.sessions s where s.user_id = v_uid;  -- a new password signs out other devices
    end if;
  end if;
end;
$$;
revoke all on function rp_private.set_account_password(text, text, text) from public, anon, authenticated;

-- ── Claims helpers (read from the signed-in person's token) ────────────────
create or replace function public.rp_role() returns text
language sql stable set search_path = ''
as $$ select coalesce(auth.jwt() -> 'app_metadata' ->> 'rp_role', '') $$;

create or replace function public.rp_athlete_id() returns text
language sql stable set search_path = ''
as $$ select auth.jwt() -> 'app_metadata' ->> 'athlete_id' $$;

create or replace function public.rp_coach_id() returns text
language sql stable set search_path = ''
as $$ select auth.jwt() -> 'app_metadata' ->> 'coach_id' $$;

create or replace function public.rp_is_coach() returns boolean
language sql stable set search_path = ''
as $$ select public.rp_role() in ('admin', 'coach') $$;

-- Admin: every athlete. Coach: athletes whose coach_id is theirs (plus the
-- template scratch plan). Athlete: only themselves.
create or replace function public.rp_can_access_athlete(p_aid text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select case public.rp_role()
    when 'admin'   then true
    when 'athlete' then p_aid = public.rp_athlete_id()
    when 'coach'   then p_aid = '__template_creator__'
                     or exists (select 1 from public.athletes a where a.id = p_aid and a.coach_id = public.rp_coach_id())
    else false
  end
$$;

-- ── Sign-in lookup (callable before sign-in) ───────────────────────────────
-- kind: 'athlete' (by name), 'coach' (by name), 'admin' (name ignored).
create or replace function public.rp_login_email(p_kind text, p_name text) returns text
language sql stable security definer set search_path = ''
as $$
  select u.email
    from rp_private.accounts acc
    join auth.users u on u.id = acc.user_id
   where (p_kind = 'admin' and acc.kind = 'admin')
      or (p_kind = 'athlete' and acc.kind = 'athlete' and acc.ref_id =
            (select a.id from public.athletes a where lower(btrim(a.name)) = lower(btrim(p_name)) order by a.id limit 1))
      or (p_kind = 'coach' and acc.kind = 'coach' and acc.ref_id =
            (select c.id from public.coaches c where lower(btrim(c.name)) = lower(btrim(p_name)) order by c.id limit 1))
   limit 1
$$;
revoke all on function public.rp_login_email(text, text) from public;
grant execute on function public.rp_login_email(text, text) to anon, authenticated;

-- ── Who has a password (coach view badge; never returns the password) ─────
create or replace function public.rp_password_status()
returns table (kind text, ref_id text)
language sql stable security definer set search_path = ''
as $$
  select acc.kind, acc.ref_id
    from rp_private.accounts acc
   where (acc.kind = 'athlete' and public.rp_is_coach() and public.rp_can_access_athlete(acc.ref_id))
      or (acc.kind in ('coach', 'admin') and public.rp_role() = 'admin')
$$;
revoke all on function public.rp_password_status() from public, anon;
grant execute on function public.rp_password_status() to authenticated;

-- ── Set or clear a password from the coach view ────────────────────────────
-- Step 1 version: writes the old password columns, and the triggers below
-- copy the change into the account, so the old app and the new one agree.
create or replace function public.rp_set_password(p_kind text, p_id text, p_password text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare r text := public.rp_role();
begin
  if p_kind = 'athlete' then
    if not (r in ('admin', 'coach') and public.rp_can_access_athlete(p_id)) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if not exists (select 1 from public.athletes a where a.id = p_id) then raise exception 'no such athlete'; end if;
    if coalesce(p_password, '') = '' then
      delete from public.credentials c where c.athlete_id = p_id;
    else
      insert into public.credentials (athlete_id, password) values (p_id, p_password)
      on conflict (athlete_id) do update set password = excluded.password;
    end if;
  elsif p_kind = 'coach' then
    if r <> 'admin' then raise exception 'not allowed' using errcode = '42501'; end if;
    if coalesce(p_password, '') = '' then raise exception 'coach password cannot be blank'; end if;
    update public.coaches c set password = p_password where c.id = p_id;
    if not found then raise exception 'no such coach'; end if;
  elsif p_kind = 'admin' then
    if r <> 'admin' then raise exception 'not allowed' using errcode = '42501'; end if;
    if coalesce(p_password, '') = '' then raise exception 'admin password cannot be blank'; end if;
    insert into public.coach_settings (id, password) values (1, p_password)
    on conflict (id) do update set password = excluded.password;
  else
    raise exception 'unknown kind';
  end if;
end;
$$;
revoke all on function public.rp_set_password(text, text, text) from public, anon;
grant execute on function public.rp_set_password(text, text, text) to authenticated;

-- ── Keep accounts in step with the old password columns (until step 2) ─────
create or replace function rp_private.sync_credential() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform rp_private.set_account_password('athlete', old.athlete_id, '');
    return old;
  end if;
  if tg_op = 'UPDATE' and new.athlete_id is distinct from old.athlete_id then
    perform rp_private.set_account_password('athlete', old.athlete_id, '');
  end if;
  perform rp_private.set_account_password('athlete', new.athlete_id, new.password);
  return new;
end;
$$;

create or replace function rp_private.sync_coach() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform rp_private.set_account_password('coach', old.id, '');
    return old;
  end if;
  if tg_op = 'UPDATE' and new.id is distinct from old.id then
    perform rp_private.set_account_password('coach', old.id, '');
  end if;
  perform rp_private.set_account_password('coach', new.id, new.password);
  return new;
end;
$$;

create or replace function rp_private.sync_admin() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- A blank admin password is never copied: it would remove the admin account.
  if new.id = 1 and coalesce(new.password, '') <> '' then
    perform rp_private.set_account_password('admin', 'admin', new.password);
  end if;
  return new;
end;
$$;

drop trigger if exists rp_sync_credential on public.credentials;
create trigger rp_sync_credential after insert or update or delete on public.credentials
  for each row execute function rp_private.sync_credential();
drop trigger if exists rp_sync_coach on public.coaches;
create trigger rp_sync_coach after insert or update or delete on public.coaches
  for each row execute function rp_private.sync_coach();
drop trigger if exists rp_sync_admin on public.coach_settings;
create trigger rp_sync_admin after insert or update on public.coach_settings
  for each row execute function rp_private.sync_admin();

-- ── Backfill: one account per existing password ─────────────────────────────
select rp_private.set_account_password('athlete', c.athlete_id, c.password) from public.credentials c;
select rp_private.set_account_password('coach', c.id, c.password) from public.coaches c;
select rp_private.set_account_password('admin', 'admin', s.password) from public.coach_settings s
 where s.id = 1 and coalesce(s.password, '') <> '';

-- ── Added Dec 15 (migration rp_auth_1c_login_lookup_tolerant) ───────────────
-- Name matching ignores case and extra or non-breaking spaces, and the
-- sign-in screen can tell "name not found" from "no password set".
create or replace function rp_private.norm_name(p text) returns text
language sql immutable set search_path = ''
as $$ select lower(btrim(regexp_replace(coalesce(p, ''), '[\s ]+', ' ', 'g'))) $$;
-- rp_login_email now compares rp_private.norm_name(name) on both sides.
-- public.rp_login_athlete_status(name) returns 'ok' | 'no_password' | 'not_found'.
