-- Up Migration
-- A household timezone Postgres doesn't know fails every query that reads it. Writes now
-- refuse one; this resets any stored before that to UTC so the household can load and an
-- admin can pick the right zone in Settings.
update households
   set timezone = 'UTC'
 where timezone not in (select name from pg_timezone_names)
    or (timezone <> 'UTC' and position('/' in timezone) = 0);

-- Down Migration
-- Nothing to undo: the original values were unusable.
