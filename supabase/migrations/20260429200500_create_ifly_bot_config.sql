create table if not exists public.ifly_bot_config (
  key text primary key,
  value text not null,
  is_secret boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger ifly_bot_config_set_updated_at
before update on public.ifly_bot_config
for each row execute function public.ifly_set_updated_at();

alter table public.ifly_bot_config enable row level security;

comment on table public.ifly_bot_config is 'Server-only iFLY bot configuration read by Supabase Edge Function with service role.';
