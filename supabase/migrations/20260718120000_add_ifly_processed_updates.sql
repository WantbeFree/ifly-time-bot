create table if not exists public.ifly_processed_updates (
  update_id bigint primary key,
  processed_at timestamptz not null default now()
);

alter table public.ifly_processed_updates enable row level security;

grant select, insert, delete on public.ifly_processed_updates to anon;

drop policy if exists ifly_backend_secret_all on public.ifly_processed_updates;
create policy ifly_backend_secret_all on public.ifly_processed_updates
for all to anon
using (ifly_private.ifly_app_secret_ok())
with check (ifly_private.ifly_app_secret_ok());

comment on table public.ifly_processed_updates is 'Claimed Telegram update_ids for webhook de-duplication (Telegram retries non-acked updates).';
