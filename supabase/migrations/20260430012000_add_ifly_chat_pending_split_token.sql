alter table public.ifly_chats
add column if not exists pending_split_token text;

comment on column public.ifly_chats.pending_split_token is 'Matched split token waiting for discussion group admin rights.';
