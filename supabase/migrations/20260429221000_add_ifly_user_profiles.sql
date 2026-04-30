create table if not exists public.ifly_user_profiles (
  user_id bigint primary key,
  full_name text not null default '',
  phone text not null default '',
  email text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ifly_user_profiles_full_name_len check (char_length(full_name) <= 160),
  constraint ifly_user_profiles_phone_len check (char_length(phone) <= 40),
  constraint ifly_user_profiles_email_len check (char_length(email) <= 160)
);

drop trigger if exists ifly_user_profiles_set_updated_at on public.ifly_user_profiles;
create trigger ifly_user_profiles_set_updated_at
before update on public.ifly_user_profiles
for each row execute function public.ifly_set_updated_at();

alter table public.ifly_user_profiles enable row level security;

grant select, insert, update, delete on public.ifly_user_profiles to anon;

drop policy if exists ifly_backend_secret_all on public.ifly_user_profiles;
create policy ifly_backend_secret_all on public.ifly_user_profiles
for all to anon
using (ifly_private.ifly_app_secret_ok())
with check (ifly_private.ifly_app_secret_ok());

comment on table public.ifly_user_profiles is 'Private iFLY purchase account data keyed by Telegram user id.';
