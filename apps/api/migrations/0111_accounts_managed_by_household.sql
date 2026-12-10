-- Up Migration
-- Security H-01: an admin may set or reset a login only for an account their household
-- created and that belongs nowhere else (a child or kiosk profile). This column records
-- which household created the account; null means the human owns it themselves.
alter table accounts add column if not exists managed_by_household_id uuid references households(id);

-- Backfill: an account is treated as created by a household when its only membership
-- is a non-admin, non-owner person there, it has no SSO identity, and its password
-- identity was issued in that household (as admin-set logins are).
update accounts a
   set managed_by_household_id = p.household_id
  from persons p
  join households h on h.id = p.household_id
 where p.account_id = a.id
   and p.deleted_at is null
   and a.deleted_at is null
   and a.managed_by_household_id is null
   and not p.is_admin
   and h.owner_person_id is distinct from p.id
   and not exists (
     select 1 from persons o where o.account_id = a.id and o.id <> p.id and o.deleted_at is null
   )
   and not exists (
     select 1 from identities i where i.account_id = a.id and i.provider <> 'password' and i.deleted_at is null
   )
   and exists (
     select 1 from identities i
      where i.person_id = p.id and i.household_id = p.household_id and i.provider = 'password' and i.deleted_at is null
   );

-- Down Migration
alter table accounts drop column if exists managed_by_household_id;
