create extension if not exists pgcrypto;

create or replace function public.ifly_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.ifly_chats (
  chat_id bigint primary key,
  title text,
  type text,
  thread_id bigint,
  sticky_message_id bigint,
  sticky_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger ifly_chats_set_updated_at
before update on public.ifly_chats
for each row execute function public.ifly_set_updated_at();

alter table public.ifly_chats enable row level security;

create table if not exists public.ifly_launch_contexts (
  token text primary key,
  chat_id bigint not null references public.ifly_chats(chat_id) on delete cascade,
  thread_id bigint,
  created_by bigint,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.ifly_launch_contexts enable row level security;

create table if not exists public.ifly_requests (
  id uuid primary key default gen_random_uuid(),
  chat_id bigint not null references public.ifly_chats(chat_id) on delete cascade,
  thread_id bigint,
  user_id bigint not null,
  username text,
  first_name text,
  last_name text,
  min_hours numeric(4,1) not null,
  max_hours numeric(4,1) not null,
  target_date date not null,
  status text not null default 'pending',
  matched_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ifly_requests_hours_check check (min_hours >= 0.5 and max_hours <= 24 and min_hours <= max_hours),
  constraint ifly_requests_status_check check (status in ('pending', 'matched', 'cancelled'))
);

create trigger ifly_requests_set_updated_at
before update on public.ifly_requests
for each row execute function public.ifly_set_updated_at();

alter table public.ifly_requests enable row level security;

create unique index if not exists ifly_requests_one_pending_per_user
on public.ifly_requests (chat_id, coalesce(thread_id, 0), user_id)
where status = 'pending';

create index if not exists ifly_requests_pending_lookup
on public.ifly_requests (chat_id, coalesce(thread_id, 0), target_date, status, min_hours, max_hours);

create index if not exists ifly_launch_contexts_expiry
on public.ifly_launch_contexts (expires_at);

comment on table public.ifly_chats is 'Telegram chats used by iFLY time split bot.';
comment on table public.ifly_launch_contexts is 'Short-lived Telegram Mini App launch tokens bound to chats.';
comment on table public.ifly_requests is 'User time split requests created from Telegram Mini App.';
