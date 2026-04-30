alter table public.ifly_requests
add column if not exists expires_on date;

create index if not exists ifly_requests_pending_expiry
on public.ifly_requests (chat_id, coalesce(thread_id, 0), expires_on)
where status = 'pending' and expires_on is not null;

comment on column public.ifly_requests.expires_on is 'Optional pending request lifetime end date. Request is auto-cancelled when expires_on <= local app date.';
