-- Up Migration
-- Security H-04: a kiosk profile session's refresh token belongs to the kiosk device
-- that claimed it, so revoking the device ends the session.
alter table refresh_tokens add column if not exists device_id uuid references kiosk_devices(id);
create index if not exists ix_refresh_tokens_device on refresh_tokens (device_id) where device_id is not null and revoked_at is null;

-- Before this, a kiosk session's first refresh re-keyed it to the plain account subject,
-- so a live kiosk may hold an account-powered token that has no device. Those rows look
-- exactly like phone or browser sign-ins, so sign out once everyone who has ever been
-- claimed on a kiosk; nobody else is touched.
update refresh_tokens set revoked_at = now()
 where revoked_at is null
   and person_id in (select person_id from identities where provider = 'kiosk');

-- Down Migration
drop index if exists ix_refresh_tokens_device;
alter table refresh_tokens drop column if exists device_id;
