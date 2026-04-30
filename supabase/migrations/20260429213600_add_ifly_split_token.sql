alter table public.ifly_requests
add column if not exists split_token text;

create index if not exists ifly_requests_split_token
on public.ifly_requests (split_token)
where split_token is not null;
