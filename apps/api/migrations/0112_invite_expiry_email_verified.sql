-- Up Migration
-- Security H-05: invites expire, and an email nobody has proven (a self-service or
-- admin change, with no outbound mail to confirm it) can't claim an invite or be
-- matched to an SSO identity.
alter table household_invites add column if not exists expires_at timestamptz;
update household_invites set expires_at = now() + interval '14 days' where expires_at is null;
alter table household_invites alter column expires_at set default now() + interval '14 days';
alter table household_invites alter column expires_at set not null;

alter table accounts add column if not exists email_verified boolean not null default true;
-- A login a household issued (0111) starts unconfirmed, as a new one does: nobody has
-- proven the address, and the admin may know its password.
update accounts set email_verified = false where managed_by_household_id is not null;

-- Down Migration
alter table accounts drop column if exists email_verified;
alter table household_invites drop column if exists expires_at;
