-- recentMatchedSplitForUser looks up the freshest matched split by user_id and
-- by username; these partial indexes replace the previous seq scans.
create index if not exists ifly_requests_matched_user
on public.ifly_requests (user_id, matched_at desc)
where status = 'matched' and split_token is not null;

create index if not exists ifly_requests_matched_username
on public.ifly_requests (username, matched_at desc)
where status = 'matched' and split_token is not null;
