create schema if not exists ifly_private;

create or replace function ifly_private.ifly_app_secret_ok()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  headers jsonb := '{}'::jsonb;
  supplied text;
begin
  begin
    headers := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  exception when others then
    headers := '{}'::jsonb;
  end;

  supplied := headers ->> 'x-ifly-secret';
  if supplied is null or supplied = '' then
    return false;
  end if;

  return exists (
    select 1
    from public.ifly_bot_config
    where key = 'IFLY_APP_SECRET'
      and value = supplied
  );
end;
$$;

revoke all on schema ifly_private from public;
grant usage on schema ifly_private to anon, authenticated;
grant execute on function ifly_private.ifly_app_secret_ok() to anon, authenticated;

grant select, insert, update, delete on public.ifly_chats to anon;
grant select, insert, update, delete on public.ifly_launch_contexts to anon;
grant select, insert, update, delete on public.ifly_requests to anon;

drop policy if exists ifly_backend_secret_all on public.ifly_chats;
create policy ifly_backend_secret_all on public.ifly_chats
for all to anon
using (ifly_private.ifly_app_secret_ok())
with check (ifly_private.ifly_app_secret_ok());

drop policy if exists ifly_backend_secret_all on public.ifly_launch_contexts;
create policy ifly_backend_secret_all on public.ifly_launch_contexts
for all to anon
using (ifly_private.ifly_app_secret_ok())
with check (ifly_private.ifly_app_secret_ok());

drop policy if exists ifly_backend_secret_all on public.ifly_requests;
create policy ifly_backend_secret_all on public.ifly_requests
for all to anon
using (ifly_private.ifly_app_secret_ok())
with check (ifly_private.ifly_app_secret_ok());
