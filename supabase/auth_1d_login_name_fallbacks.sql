-- Applied Dec 15 as migration rp_auth_1d_login_name_fallbacks.
-- Athletes don't always type their stored name ("gabriel sampliner" for "Gabe Sampliner").
-- Match in order: exact full name; same last name (if unique); same last name + first letter;
-- a single typed word that is a unique first or last name. Password is still required.
create or replace function rp_private.match_athlete(p_name text)
returns text language plpgsql stable set search_path = '' as $$
declare
  n text := rp_private.norm_name(p_name);
  first_w text := split_part(n, ' ', 1);
  last_w text := regexp_replace(n, '^.* ', '');
  ids text[];
begin
  if n = '' then return null; end if;
  select array_agg(a.id order by a.id) into ids from public.athletes a where rp_private.norm_name(a.name) = n;
  if ids is not null then return ids[1]; end if;
  if position(' ' in n) > 0 then
    select array_agg(a.id) into ids from public.athletes a
     where regexp_replace(rp_private.norm_name(a.name), '^.* ', '') = last_w;
    if array_length(ids, 1) = 1 then return ids[1]; end if;
    select array_agg(a.id) into ids from public.athletes a
     where regexp_replace(rp_private.norm_name(a.name), '^.* ', '') = last_w
       and left(rp_private.norm_name(a.name), 1) = left(first_w, 1);
    if array_length(ids, 1) = 1 then return ids[1]; end if;
    return null;
  end if;
  select array_agg(a.id) into ids from public.athletes a
   where split_part(rp_private.norm_name(a.name), ' ', 1) = n
      or regexp_replace(rp_private.norm_name(a.name), '^.* ', '') = n;
  if array_length(ids, 1) = 1 then return ids[1]; end if;
  return null;
end $$;

create or replace function public.rp_login_email(p_kind text, p_name text)
returns text language sql stable security definer set search_path = '' as $function$
  select u.email
    from rp_private.accounts acc
    join auth.users u on u.id = acc.user_id
   where (p_kind = 'admin' and acc.kind = 'admin')
      or (p_kind = 'athlete' and acc.kind = 'athlete' and acc.ref_id = rp_private.match_athlete(p_name))
      or (p_kind = 'coach' and acc.kind = 'coach' and acc.ref_id =
            (select c.id from public.coaches c where rp_private.norm_name(c.name) = rp_private.norm_name(p_name) order by c.id limit 1))
   limit 1
$function$;

create or replace function public.rp_login_athlete_status(p_name text)
returns text language sql stable security definer set search_path = '' as $function$
  select case
    when a.id is null then 'not_found'
    when not exists (select 1 from rp_private.accounts acc where acc.kind = 'athlete' and acc.ref_id = a.id) then 'no_password'
    else 'ok' end
  from (select rp_private.match_athlete(p_name) as id) a
$function$;
