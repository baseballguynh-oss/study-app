-- TEMPLATE, NOT A MIGRATION. The owner runs this by hand in the Supabase SQL editor.
-- Replace <APP_URL> (e.g. https://your-app.example.com, no trailing slash) and <CRON_SECRET>
-- (the same value as the CRON_SECRET env var in the app) before running. Never commit real values.
-- Re-running: create_secret fails on an existing name, so use vault.update_secret(<id>, '<new value>') instead, and
-- call cron.unschedule('classroom-sync') / cron.unschedule('classroom-parse') before scheduling them again.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('<APP_URL>', 'classroom_app_url');
select vault.create_secret('<CRON_SECRET>', 'classroom_cron_secret');

-- Sync due Classroom connections every 15 minutes.
select cron.schedule(
  'classroom-sync',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'classroom_app_url') || '/api/jobs/classroom-sync',
    headers := jsonb_build_object(
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'classroom_cron_secret'),
      'content-type', 'application/json'
    ),
    timeout_milliseconds := 60000
  );
  $$
);

-- Parse pending Classroom items for tests every 10 minutes.
select cron.schedule(
  'classroom-parse',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'classroom_app_url') || '/api/jobs/classroom-parse',
    headers := jsonb_build_object(
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'classroom_cron_secret'),
      'content-type', 'application/json'
    ),
    timeout_milliseconds := 60000
  );
  $$
);
