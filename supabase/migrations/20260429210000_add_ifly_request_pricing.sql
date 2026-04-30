alter table public.ifly_requests
add column if not exists needs_helmet boolean not null default false,
add column if not exists total_cost_byn numeric(10,2) not null default 0;

update public.ifly_requests
set total_cost_byn = max_hours * (1050 + case when needs_helmet then 50 else 0 end)
where total_cost_byn = 0;
