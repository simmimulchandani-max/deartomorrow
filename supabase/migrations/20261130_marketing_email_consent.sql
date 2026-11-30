-- Proposed for review. No existing account is backfilled.
begin;

create table public.marketing_email_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  opted_in boolean not null,
  source text not null check (source in ('signup', 'account')),
  wording_version text not null check (length(wording_version) between 1 and 64),
  expressed_at timestamptz not null,
  recorded_at timestamptz not null default clock_timestamp(),
  check (source <> 'signup' or opted_in)
);

create table public.marketing_email_consent_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  email_hash text not null,
  opted_in boolean not null,
  source text not null,
  wording_version text not null,
  expressed_at timestamptz not null,
  recorded_at timestamptz not null
);

create index marketing_email_consent_events_user_idx
  on public.marketing_email_consent_events (user_id, id);

alter table public.marketing_email_preferences enable row level security;
alter table public.marketing_email_consent_events enable row level security;

revoke all on public.marketing_email_preferences, public.marketing_email_consent_events
  from public, anon, authenticated, service_role;
grant select, insert, update on public.marketing_email_preferences to service_role;
grant select on public.marketing_email_consent_events to service_role;

create function public.stamp_marketing_email_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.opted_in = old.opted_in and new.email_hash = old.email_hash
       and new.wording_version = old.wording_version then
      return null;
    end if;
  end if;

  new.recorded_at := clock_timestamp();
  return new;
end;
$$;

-- Audit committed row changes only. A BEFORE INSERT audit could record a
-- signup write skipped by ON CONFLICT DO NOTHING.
create function public.record_marketing_email_consent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.marketing_email_consent_events (
    user_id, email_hash, opted_in, source, wording_version, expressed_at, recorded_at
  )
  values (
    new.user_id, new.email_hash, new.opted_in, new.source, new.wording_version,
    new.expressed_at, new.recorded_at
  );
  return new;
end;
$$;

revoke all on function public.stamp_marketing_email_consent() from public, anon, authenticated, service_role;
revoke all on function public.record_marketing_email_consent() from public, anon, authenticated, service_role;

create trigger stamp_marketing_email_consent
before insert or update on public.marketing_email_preferences
for each row execute function public.stamp_marketing_email_consent();

create trigger record_marketing_email_consent
after insert or update on public.marketing_email_preferences
for each row execute function public.record_marketing_email_consent();

commit;
