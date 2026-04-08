create table if not exists public.shared_plan_states (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.shared_plan_states enable row level security;

drop policy if exists "allow_read_all_shared_plan_states" on public.shared_plan_states;
create policy "allow_read_all_shared_plan_states"
on public.shared_plan_states
for select
to anon
using (true);

drop policy if exists "allow_upsert_all_shared_plan_states" on public.shared_plan_states;
create policy "allow_upsert_all_shared_plan_states"
on public.shared_plan_states
for all
to anon
using (true)
with check (true);
