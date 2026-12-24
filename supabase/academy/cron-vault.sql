-- Enable only after the website bridge and Telegram webhook have been verified.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('academy-bot-15min','*/15 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='academy_function_url') || '/cron',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(select decrypted_secret::jsonb->>'cronSecret' from vault.decrypted_secrets where name='academy_runtime_config_v1')),
    body := '{}'::jsonb
  );
$$);
