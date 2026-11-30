-- Messages: one chat per athlete; exercise comments are threads inside it.
-- Additive: does not touch exercise_comments, which the current app keeps using.

create table if not exists messages (
  id               uuid primary key default gen_random_uuid(),
  athlete_id       text not null references athletes(id) on delete cascade,
  author           text not null check (author in ('coach', 'athlete')),
  coach_id         text,
  kind             text not null default 'message' check (kind in ('message', 'note')),
  body             text not null,
  exercise_id      text,              -- null = general chat; else the exercise thread
  plan_week        int,
  plan_day         int,
  exercise_name    text,              -- snapshot so renamed/deleted exercises keep a label
  created_at       timestamptz not null default now(),
  edited_at        timestamptz,
  read_by_coach    boolean not null default false,
  read_by_athlete  boolean not null default false,
  done             boolean not null default false,  -- coach marked "no reply needed"
  legacy_comment_id uuid unique
);
create index if not exists messages_athlete_time on messages (athlete_id, created_at);
-- one training-log note per athlete per exercise (the card's "Add a note")
create unique index if not exists messages_one_note on messages (athlete_id, exercise_id) where kind = 'note';

-- Upsert / clear the athlete's card note atomically (typing sends many saves).
create or replace function messages_upsert_note(
  p_athlete_id text, p_exercise_id text, p_plan_week int, p_plan_day int,
  p_exercise_name text, p_body text
) returns void language plpgsql as $$
begin
  if p_body is null or btrim(p_body) = '' then
    delete from messages where athlete_id = p_athlete_id and exercise_id = p_exercise_id and kind = 'note';
    return;
  end if;
  insert into messages (athlete_id, author, kind, body, exercise_id, plan_week, plan_day, exercise_name, read_by_coach, read_by_athlete)
  values (p_athlete_id, 'athlete', 'note', p_body, p_exercise_id, p_plan_week, p_plan_day, p_exercise_name, false, true)
  on conflict (athlete_id, exercise_id) where kind = 'note'
  do update set body = excluded.body,
                edited_at = now(),
                read_by_coach = false,
                done = false,
                exercise_name = coalesce(excluded.exercise_name, messages.exercise_name);
end $$;
grant execute on function messages_upsert_note(text, text, int, int, text, text) to anon, authenticated;

-- Exercise name from a plan (stored day, then that week, then whole plan).
create or replace function plan_exercise_name(p_athlete_id text, p_week int, p_day int, p_ex text)
returns text language sql stable as $$
  with w as (select data->'weeks' as weeks from plans where athlete_id = p_athlete_id),
  hits as (
    select e->>'text' as name,
           case when wi.ord - 1 = p_week and di.ord - 1 = p_day then 0
                when wi.ord - 1 = p_week then 1 else 2 end as rank
    from w,
         jsonb_array_elements(coalesce(w.weeks, '[]'::jsonb)) with ordinality wi(wk, ord),
         jsonb_array_elements(coalesce(wi.wk->'days', '[]'::jsonb)) with ordinality di(dy, ord),
         jsonb_array_elements(coalesce(di.dy->'exercises', '[]'::jsonb)) e
    where e->>'id' = p_ex
  )
  select name from hits order by rank limit 1
$$;

-- Copy/sync existing comments into messages. Idempotent: run now, and again
-- right before going live to pick up anything the current app wrote since.
-- exercise_comments keeps ONE athlete row and ONE coach row per exercise and
-- edits them in place, so a re-run must also catch edits and newer replies.
create or replace function messages_sync_legacy()
returns table (notes_added int, notes_updated int, replies_added int)
language plpgsql as $$
declare na int := 0; nu int := 0; ra int := 0; c record; m record;
begin
  for c in
    select distinct on (athlete_id, exercise_id, author) *
    from exercise_comments
    where body is not null and btrim(body) <> '' and athlete_id in (select id from athletes)
    order by athlete_id, exercise_id, author, created_at desc
  loop
    if c.author = 'athlete' then
      select * into m from messages where athlete_id = c.athlete_id and exercise_id = c.exercise_id and kind = 'note';
      if not found then
        insert into messages (athlete_id, author, kind, body, exercise_id, plan_week, plan_day, exercise_name,
                              created_at, read_by_coach, read_by_athlete, done, legacy_comment_id)
        values (c.athlete_id, 'athlete', 'note', c.body, c.exercise_id, c.plan_week, c.plan_day,
                plan_exercise_name(c.athlete_id, c.plan_week, c.plan_day, c.exercise_id),
                c.created_at, coalesce(c.read_by_coach, false), true, coalesce(c.resolved, false),
                case when exists (select 1 from messages where legacy_comment_id = c.id) then null else c.id end);
        na := na + 1;
      elsif m.body is distinct from c.body and c.created_at > coalesce(m.edited_at, m.created_at) then
        update messages set body = c.body, edited_at = c.created_at,
               read_by_coach = coalesce(c.read_by_coach, false), done = coalesce(c.resolved, false)
         where id = m.id;
        nu := nu + 1;
      end if;
    else
      -- coach reply: add it unless the thread's newest coach message already says this
      select * into m from messages
       where athlete_id = c.athlete_id and exercise_id = c.exercise_id and author = 'coach'
       order by created_at desc limit 1;
      if not found or (m.body is distinct from c.body and c.created_at > m.created_at) then
        update messages set legacy_comment_id = null where legacy_comment_id = c.id;
        insert into messages (athlete_id, author, kind, body, exercise_id, plan_week, plan_day, exercise_name,
                              created_at, read_by_coach, read_by_athlete, legacy_comment_id)
        values (c.athlete_id, 'coach', 'message', c.body, c.exercise_id, c.plan_week, c.plan_day,
                plan_exercise_name(c.athlete_id, c.plan_week, c.plan_day, c.exercise_id),
                c.created_at, true, coalesce(c.read_by_athlete, false), c.id);
        ra := ra + 1;
      end if;
    end if;
  end loop;
  return query select na, nu, ra;
end $$;

-- Live updates in the app
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'messages') then
    alter publication supabase_realtime add table messages;
  end if;
end $$;

-- One-time (already run 2026-11-30): fill names for notes on exercises that are
-- no longer in current plans, from plan archives and plan backups.
-- with missing as (select distinct athlete_id, exercise_id from messages where exercise_name is null and exercise_id is not null),
-- src as (select athlete_id, plan_data as data, 1 as pri, archived_at as t from plan_archives
--         union all select athlete_id, data, 2, saved_at from plan_backups where athlete_id in (select athlete_id from missing)),
-- hits as (select distinct on (m.athlete_id, m.exercise_id) m.athlete_id, m.exercise_id, e->>'text' as name
--          from missing m join src s on s.athlete_id = m.athlete_id,
--               jsonb_array_elements(coalesce(s.data->'weeks','[]'::jsonb)) wk,
--               jsonb_array_elements(coalesce(wk->'days','[]'::jsonb)) dy,
--               jsonb_array_elements(coalesce(dy->'exercises','[]'::jsonb)) e
--          where e->>'id' = m.exercise_id and coalesce(e->>'text','') <> ''
--          order by m.athlete_id, m.exercise_id, s.pri, s.t desc)
-- update messages msg set exercise_name = h.name from hits h
--  where msg.athlete_id = h.athlete_id and msg.exercise_id = h.exercise_id and msg.exercise_name is null;
--
-- Before merging the app to live: select * from messages_sync_legacy();
