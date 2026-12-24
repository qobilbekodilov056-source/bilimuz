-- Alternative when the management dashboard cannot set Edge Function environment secrets.
-- The single named JSON secret is created separately through the owner's authorized server connection.
create or replace function public.academy_runtime_config() returns jsonb
language sql security definer stable set search_path='' as $$
  select decrypted_secret::jsonb from vault.decrypted_secrets where name='academy_runtime_config_v1' limit 1
$$;
revoke all on function public.academy_runtime_config() from public,anon,authenticated;
grant execute on function public.academy_runtime_config() to service_role;
