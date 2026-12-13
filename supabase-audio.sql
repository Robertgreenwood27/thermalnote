-- Audio Driller: a question bank and an append-only log of answers, both private to the server role.
-- Run once, after the other SQL files. It only adds two tables; nothing existing is touched.

-- One row per question, keyed by who owns it and its id. Re-importing a question replaces its text
-- but keeps its id, so every answer ever given to it still counts.
create table if not exists public.thermalnote_questions (
  owner text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner, id)
);
alter table public.thermalnote_questions enable row level security;
alter table public.thermalnote_questions force row level security;
revoke all on public.thermalnote_questions from public, anon, authenticated;
grant select, insert, update, delete on public.thermalnote_questions to service_role;

-- Every answer, never edited. Progress and review scheduling are worked out from this log, so the
-- same attempt arriving twice (an offline queue replayed, two phones) is simply ignored by its id.
create table if not exists public.thermalnote_attempts (
  owner text not null,
  id text not null,
  question text not null,
  at bigint not null,
  data jsonb not null,
  primary key (owner, id)
);
create index if not exists thermalnote_attempts_owner_at on public.thermalnote_attempts(owner, at);
alter table public.thermalnote_attempts enable row level security;
alter table public.thermalnote_attempts force row level security;
revoke all on public.thermalnote_attempts from public, anon, authenticated;
grant select, insert on public.thermalnote_attempts to service_role;
