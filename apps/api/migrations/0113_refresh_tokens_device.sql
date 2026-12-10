-- Up Migration
-- Security H-04: a kiosk profile session's refresh token belongs to the kiosk device
-- that claimed it, so revoking the device ends the session.
alter table refresh_tokens add column if not exists device_id uuid references kiosk_devices(id);
create index if not exists ix_refresh_tokens_device on refresh_tokens (device_id) where device_id is not null and revoked_at is null;

-- Down Migration
drop index if exists ix_refresh_tokens_device;
alter table refresh_tokens drop column if exists device_id;
