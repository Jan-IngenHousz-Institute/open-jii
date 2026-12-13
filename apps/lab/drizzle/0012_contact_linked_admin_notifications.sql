UPDATE "notification_settings"
SET "events" = "events" || '["contact_linked"]'::jsonb
WHERE "events" ?| ARRAY['access_requested', 'request_created']
  AND NOT "events" ? 'contact_linked';
