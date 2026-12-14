-- Coach names for the sign-in screen's dropdown (callable before sign-in).
-- Once access rules are on, the coaches table can't be read until someone
-- signs in, so the dropdown reads names from here. Names only, never passwords.
create or replace function public.rp_login_coach_names()
returns table (name text)
language sql stable security definer set search_path = ''
as $$
  select c.name from public.coaches c
   where exists (select 1 from rp_private.accounts acc where acc.kind = 'coach' and acc.ref_id = c.id)
   order by c.name
$$;
revoke all on function public.rp_login_coach_names() from public;
grant execute on function public.rp_login_coach_names() to anon, authenticated;
