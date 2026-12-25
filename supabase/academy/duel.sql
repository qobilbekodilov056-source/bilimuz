-- Dedicated single arena state; student identities never exposed to client REST.
CREATE TABLE IF NOT EXISTS public.academy_duel_runtime(
 id integer PRIMARY KEY CHECK(id=1), state jsonb NOT NULL DEFAULT '{}',
 lease uuid, lease_until timestamptz, next_at timestamptz
);
ALTER TABLE public.academy_duel_runtime ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.academy_duel_runtime FROM anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.academy_duel_runtime TO service_role;
INSERT INTO public.academy_duel_runtime(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION public.academy_duel_acquire(p_token uuid)
RETURNS SETOF public.academy_duel_runtime LANGUAGE sql SECURITY INVOKER SET search_path=public AS $$
 UPDATE public.academy_duel_runtime SET lease=p_token,lease_until=clock_timestamp()+interval '60 seconds'
 WHERE id=1 AND (lease IS NULL OR lease_until<clock_timestamp()) RETURNING *;
$$;
CREATE OR REPLACE FUNCTION public.academy_duel_release(p_token uuid,p_state jsonb,p_next_at timestamptz)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=public AS $$
 WITH changed AS (UPDATE public.academy_duel_runtime SET state=p_state,next_at=p_next_at,lease=NULL,lease_until=NULL
 WHERE id=1 AND lease=p_token AND lease_until>clock_timestamp() RETURNING id)
 SELECT EXISTS(SELECT 1 FROM changed);
$$;
REVOKE ALL ON FUNCTION public.academy_duel_acquire(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.academy_duel_release(uuid,jsonb,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.academy_duel_acquire(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.academy_duel_release(uuid,jsonb,timestamptz) TO service_role;
-- Active-only network calls: cron's cheap local row check runs every five seconds.
-- Existing 15-minute bot jobs stay unchanged.
SELECT cron.schedule('academy-duel-clock','5 seconds',$job$
 SELECT net.http_post(
  url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='academy_function_url') || '/duel-clock',
  headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(SELECT decrypted_secret::jsonb->>'cronSecret' FROM vault.decrypted_secrets WHERE name='academy_runtime_config_v1')),
  body := '{}'::jsonb
 ) FROM public.academy_duel_runtime
 WHERE id=1 AND next_at<=clock_timestamp() AND (lease IS NULL OR lease_until<clock_timestamp());
$job$);
CREATE OR REPLACE FUNCTION public.academy_duel_checkpoint(p_token uuid,p_state jsonb,p_next_at timestamptz)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=public AS $$
 WITH changed AS (UPDATE public.academy_duel_runtime SET state=p_state,next_at=p_next_at
 WHERE id=1 AND lease=p_token AND lease_until>clock_timestamp() RETURNING id)
 SELECT EXISTS(SELECT 1 FROM changed);
$$;
REVOKE ALL ON FUNCTION public.academy_duel_checkpoint(uuid,jsonb,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.academy_duel_checkpoint(uuid,jsonb,timestamptz) TO service_role;
-- Stop the five-second job entirely while idle (otherwise pg_cron creates
-- ~518k idle run-history rows/month). A narrow internal trigger can only
-- toggle this one pre-created job. No caller-controlled SQL or job name.
CREATE SCHEMA IF NOT EXISTS academy_private;
REVOKE ALL ON SCHEMA academy_private FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION academy_private.duel_toggle_clock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE target bigint;
BEGIN
 IF (OLD.next_at IS NULL) = (NEW.next_at IS NULL) THEN RETURN NEW; END IF;
 SELECT jobid INTO target FROM cron.job WHERE jobname='academy-duel-clock' AND username=current_user;
 IF target IS NULL THEN RAISE EXCEPTION 'Duel clock missing'; END IF;
 PERFORM cron.alter_job(target,active := NEW.next_at IS NOT NULL);
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION academy_private.duel_toggle_clock() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS academy_duel_clock_toggle ON public.academy_duel_runtime;
CREATE TRIGGER academy_duel_clock_toggle AFTER UPDATE OF next_at ON public.academy_duel_runtime
FOR EACH ROW EXECUTE FUNCTION academy_private.duel_toggle_clock();
SELECT cron.alter_job(jobid,active := (SELECT next_at IS NOT NULL FROM public.academy_duel_runtime WHERE id=1))
FROM cron.job WHERE jobname='academy-duel-clock' AND username=current_user;
