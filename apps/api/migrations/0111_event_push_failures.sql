-- Up Migration
-- Why an event's last push to the calendar provider failed, so health can tell an
-- expired sign-in (reconnect) from the provider rejecting the event's data (edit it).
-- Its own table, not a column on events: PowerSync syncs events.* to every device.
-- One row per event in push_failed; deleted when a push succeeds.
create table event_push_failures (
  event_id   uuid primary key references events(id) on delete cascade,
  cause      text not null check (cause in ('auth', 'rejected', 'other')),
  status     int,
  message    text not null,
  failed_at  timestamptz not null default now()
);

-- Down Migration
drop table if exists event_push_failures;
