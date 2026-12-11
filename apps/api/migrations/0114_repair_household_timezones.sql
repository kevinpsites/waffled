-- Up Migration
-- A household timezone Postgres doesn't know fails every query that reads it. Writes now
-- refuse one; this resets any stored before that to UTC so the household can load and an
-- admin can pick the right zone in Settings.
update households
   set timezone = 'UTC'
 where lower(timezone) not in (select lower(name) from pg_timezone_names)
   and upper(timezone) not in (select upper(abbrev) from pg_timezone_abbrevs);

-- Down Migration
-- Nothing to undo: the original values were unusable.
