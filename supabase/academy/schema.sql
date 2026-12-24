-- Apply only to the new, dedicated Supabase project. No student records live here.
create table if not exists public.academy_bot_state (
 key text primary key, status text not null check(status in ('sending','sent','failed')),
 value jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now()
);
alter table public.academy_bot_state enable row level security;
revoke all on public.academy_bot_state from anon, authenticated;
grant select,insert,update,delete on public.academy_bot_state to service_role;
