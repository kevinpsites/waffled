---
title: Calendar & events
description: The family's shared schedule — native events plus optional two-way Google or Outlook sync and ICS calendar feeds.
---

![The month calendar — colour-coded family events with a Today rail and countdown badges](/screenshots/calendar.png)

The calendar is the family's shared schedule and the thing the whole hub is
anchored to — every person's events (and their colors) on one grid, so "whose
thing is when" stops being a group text. It's native events out of the box, with
optional **two-way [Google Calendar](/administration/google-calendar/) or
[Outlook / Microsoft 365](/administration/outlook-calendar/) sync** and
**[calendar feed (ICS) subscriptions](#calendar-feeds-ics)** layered on top.
Along with [Today](/features/today/), it is the one feature that is **never
gated off**.

## Highlights
- 📅 **Native events** — create / edit / delete, with **multiple participants per
  event** (stacked avatars, each in the person's color) and a **per-person filter**.
- 🧳 **Multi-day events** — an all-day event that runs several days (a trip synced from
  Google, say) draws as one bar across its days in the month view on iPhone, iPad and web, and
  across the web week view's all-day strip; a trip that runs into the next week continues as a
  bar on that row. On iPhone and iPad it also
  shows on each day of the week cards, day view, agenda and Today, and only fades as past once its
  last day is over; on web it shows in Day view and Agenda on each of its days, and picking any of
  its days lists it in the month's day panel. On web,
  iPhone and iPad the event editor's **When** card holds **All day**, **Starts** and **Ends**: a
  last day for an all-day event, or an end date and time for a timed one. Tap a date or time to
  pick it from a calendar or a list of times.
- 🎨 **Color you control** — solid or tinted event chips, any custom hex per person,
  and a **family color** for events that involve everyone. See
  [Colors on the calendar](#colors-on-the-calendar).
- **Four views** — Month / Week / Day / Agenda:
  - a live red **"now" line** on Week & Day
  - month cells show **event titles** (tap a day for times)
  - agenda **dims past events** so today reads first
- 📱 **On iPhone: Month → Week → Day** — Month is home: a full-height grid with week
  numbers down the side and up to four event titles a day (a countdown takes one of those
  slots; the rest reads "+N more"). Tap a day to open its **Day** timeline — "‹ September"
  or a swipe from the screen edge brings you back. **Week** is a row of day cards: swipe
  through the days, keep swiping past the last one (or swipe the day strip above) to reach
  the next week's first day, and tap an event to edit it. With **Meals** on, planned dinners
  show as amber chips, thaw reminders as faint grey ones, and each week card ends with that
  night's dinner. Switch views from the header's view button — its icon shows the view
  you're on — or pinch to zoom between Month, Week and Day. **Agenda** (with the "Add an
  event…" bar) and the **per-person filter** are in the same menu.
- **Full-screen event detail** — location with **Directions**, repeats, notes, and
  an activity timeline.
- 🔁 **Recurring events** — full RRULE support:
  - in-editor creation (Daily / Weekdays / Weekly + days / Monthly / Custom)
  - per-occurrence **edit scope** (this / following / all)
  - end condition (never / until a date / after N)
  - monthly **nth-weekday ordinal** (first…fifth / last)
- 🔗 **Two-way Google & Outlook sync** — inbound incremental poll (a per-calendar sync
  cursor) plus outbound push to each person's **write-target** calendar (reader-only
  calendars are never a target). The push lifecycle runs `pending_push → synced` or
  `push_failed` (retried). Google and Microsoft accounts can be mixed in one household;
  each shows which provider it came from. An event made with nobody on it stays in Waffled
  only; add someone with a connected calendar later and it moves to their write-target
  calendar. An event you saved as **Waffled only** on purpose stays there.
- 📡 **Calendar feeds (ICS)** — subscribe to any published `.ics` / `webcal://` link, no
  sign-in needed; refreshed every 15 minutes. See [below](#calendar-feeds-ics).
- 📶 **Fully offline via PowerSync** — the calendar is the *one* fully-offline domain:
  local reads and **queued writes** that drain on reconnect.
- ✨ **AI "Heads up this week"** digest plus a per-event insight.
- 🎯 **"Counts toward a goal"** tag on an event — feeds goal auto-counting (see
  [Goals](/features/goals/)).
- 🔁 **Rhythm marker** — an event booked to keep a [rhythm](/features/rhythms/) wears a
  small 🔁 before its title in every view, and its detail page says *"This slot keeps a
  rhythm"*. It's an ordinary event in every other respect.

## Where it works
| Surface | Support |
|---|---|
| Web / Kiosk | ✅ |
| iPhone | ✅ |
| iPad | ✅ |

iPad uses distinct wide grids and lays the event detail out in **two columns**;
everything else is shared and adapts by size.

## Colors on the calendar

Color is how the calendar answers "whose thing is this?" from across the room, so
it's worth a minute in **Settings → Family & People** (admins). Both settings below
live with the household, so the browser, the wall tablet and everyone's phone all
follow them.

### Event style — solid or tinted

**Event style** decides how an event chip is painted in the month, week, day and
agenda views (and the Today dashboard's agenda card):

- **Solid colors** *(default)* — the chip fills with the event's color and the title
  flips to whichever of black or white reads better on it, so a pale yellow or a
  bright teal stays legible. This is the most glanceable option and what a
  wall-mounted kiosk wants.
- **Tinted** — a soft wash of the color with matching colored text: quieter, closer
  to a paper planner. It's theme-aware, so it stays readable in dark mode.

The choice belongs to the **household**, not the device, so every screen in the house
agrees. Flipping it restyles open screens immediately — no reload.

The style applies to chips that have a **background** — month-cell chips, the week
and day timeline blocks, all-day pills. The slim accent bars in the agenda and on the
Today dashboard, and the dots in a month cell, take the event's *color* but have no
fill to tint, so they look the same either way.

:::note
Upgrading an existing household? Solid is the default, so your calendar will look
bolder than it used to. Switch **Event style** to *Tinted* to get the old look back.
:::

### Person colors, and one for the whole family

Every member has a color (**Settings → Family & People →** tap a person **→ Color**).
Beyond the eight presets there's a ninth **custom** swatch that opens your device's
color picker, so you're not stuck with the palette. To change **your own** color
without being an admin, use **My Profile** on the web, or **Settings → Households**
on iPhone/iPad.

An event is colored by **who it belongs to**:

| The event involves | Its color |
| --- | --- |
| One person (or some of the family) | That person's color — the owner's, when several people are on it |
| **Everyone in the household** | The **family color** |
| Nobody yet | A neutral grey |

The **family color** is set once for the household (**Settings → Family & People →
Family color**) and starts as a warm orange, deliberately outside the member palette.
Before this existed, a whole-family dinner just borrowed whichever member owned it,
which made the calendar read as "Dad's dinner" instead of "our dinner". A household
with only one member never uses it — there's no whole-vs-part distinction to draw.

Member **avatars** always stay the person's own color, on every surface: the family
color describes the *event*, not the people on it.

## Calendar feeds (ICS)

The third calendar source next to [Google](/administration/google-calendar/) and
[Outlook](/administration/outlook-calendar/): **subscribe to any published calendar
link** — a school schedule, a sports team, a work calendar published from Outlook —
and its events appear on the family calendar. Feeds are read-only and need **no
sign-in or OAuth setup**; the URL is the whole credential, which makes them the
plan B when a workplace won't approve calendar OAuth access.

- **Add one in Settings → Calendars → Calendar feeds** (admins), on **web, iPhone or
  iPad**: paste an `.ics`
  or `webcal://` URL (webcal links are fetched over HTTPS) and optionally name it.
  The first refresh runs as soon as you add the feed; after that every feed is
  polled **every 15 minutes** (`ICS_SYNC_INTERVAL_MS`, `0` disables), and each
  feed row has an **↻ Sync** button when you don't want to wait for the cycle.
- **Person mapping & privacy** — map a feed to a person to color its events, and
  tick the row's **Private** checkbox to keep its events visible only to that
  person (the same family/personal visibility model as synced calendars). Private
  is offered only once the feed belongs to someone: "private to nobody" would hide
  the feed from everyone, including you, so unassigning a private feed shares it
  back with the family.
- **Feed events are read-only, everywhere.** A feed is a mirror of someone else's
  calendar and there's no way to write back to it, so Waffled won't let you edit or
  delete an imported event. Web and the iPhone/iPad apps hide the Edit and Delete
  actions and say where the event comes from; the API refuses the change whichever
  route it arrives by — the REST endpoints, an offline edit queued on a phone, or
  quick-add ("move the dentist appointment to Friday"). (Allowing it would be a lie:
  the next refresh restamps the event from the feed.) Change it at the source, or
  remove the feed. You *can* still set a local **reminder** on a feed event.
- **Recurring events** expand like any native series. One known limitation: a
  single moved/edited occurrence in the feed (an ICS `RECURRENCE-ID` exception)
  isn't applied — the base series renders as published.
- **Events that leave the feed leave the calendar** — they're soft-deleted on the
  next refresh, and come back if the feed publishes them again. Removing a feed
  removes its imported events too.
- Each feed shows its **last-synced time** and any fetch/parse **error** in the
  Calendars panel (admins only); one broken feed never blocks the others.
- **Feeds must be on the public internet.** Waffled won't fetch a feed (or follow a
  redirect) to a private, loopback or link-local address such as `192.168.x.x`,
  `localhost` or `169.254.169.254`, and a feed larger than 5 MB is refused. This stops
  the feed form being used to probe the server's own network.
- **Feed links are only shown to admins.** A published calendar link is a secret for
  whoever's calendar it is, so other members see the feed's name but not its URL.
- A repeat rule that fires more than once an hour or more than 1,000 times, or an hourly,
  daily or weekly rule that matches less than once a year, is ignored: the event shows
  once, and the feed's error line says so.

## Settings
- **Settings → Calendars** — connect Google or Outlook, add calendar feeds, set
  each person's **write-target** calendar, and **"sync now"**.
- **Household settings** — **week start**, timezone, and location (which also feeds
  weather). Provider sync and feed polling run **server-side**, on a schedule. Set the
  week to start on Monday and the calendar follows: the month grid leads with Monday,
  the week view runs Mon–Sun, and the mini-month and "whose week is busy" summary are
  cut the same way.

## Module
None — Calendar is **core** and never gated. See [Modules](/administration/modules/)
for what can be toggled.

## Notes
- Calendar sync executes **on the server**, not on the device — for Google, Outlook and
  feeds alike — so a device with no network still reads and queues writes through
  PowerSync, and the server reconciles when it next polls.
- The **events** domain is the only one with offline write queueing; every other
  domain (chores, lists, rewards, goals, meals, photos) is REST-backed and needs a
  connection.
