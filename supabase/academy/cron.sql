-- Run in dedicated Supabase project; vault entries are supplied by the owner using Dashboard.
-- Secret value for academy_cron_token must match Edge Function ACADEMY_CRON_SECRET.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('academy-bot-15min','*/15 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='academy_function_url') || '/cron',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='academy_cron_token')),
    body := '{}'::jsonb
  );
$$);
