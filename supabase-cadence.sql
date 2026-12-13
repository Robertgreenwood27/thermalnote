-- Cadence: one versioned document per person per day, kept apart from training days.
-- Run once, after the other SQL files. Nothing existing is touched.
--
-- Access works the same way as every other Thermalnote table: row level security is on and no policy
-- grants anything, so the anon and authenticated roles (anything holding the publishable key, or a
-- browser) can read and write nothing. Only the server, using the secret key, reaches this table, and
-- the server files every row under the signed-in person's profile and only ever reads that person's rows.
create table if not exists public.thermalnote_cycle_days (
  owner text not null,
  date text not null check (date ~ '^\d{4}-\d{2}-\d{2}$'),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  primary key (owner, date)
);
alter table public.thermalnote_cycle_days enable row level security;
alter table public.thermalnote_cycle_days force row level security;
revoke all on public.thermalnote_cycle_days from public, anon, authenticated;
grant select, insert, update, delete on public.thermalnote_cycle_days to service_role;

create or replace function public.thermalnote_owner_cycle_save(cycle_owner text, cycle_date text, cycle_data jsonb, expected_version integer)
returns public.thermalnote_cycle_days language plpgsql security invoker set search_path = '' as $$
declare saved public.thermalnote_cycle_days;
begin
  if expected_version = 0 then
    begin
      insert into public.thermalnote_cycle_days(owner,date,data) values(cycle_owner,cycle_date,cycle_data) returning * into saved;
    exception when unique_violation then
      raise exception 'Cycle day version conflict' using errcode = 'TN409';
    end;
  else
    update public.thermalnote_cycle_days set data=cycle_data,updated_at=now(),version=version+1
      where owner=cycle_owner and date=cycle_date and version=expected_version returning * into saved;
    if not found then raise exception 'Cycle day version conflict' using errcode = 'TN409'; end if;
  end if;
  return saved;
end;
$$;
revoke all on function public.thermalnote_owner_cycle_save(text,text,jsonb,integer) from public, anon, authenticated;
grant execute on function public.thermalnote_owner_cycle_save(text,text,jsonb,integer) to service_role;
