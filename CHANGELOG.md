# Changelog

All notable changes to **Waffled** (the self-hosted family hub) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

<!--
  RELEASING: add bullets under [Unreleased] as work lands, then cut a release with
  `./waffled release X.Y.Z` — it dates this section, bumps every version, commits, tags,
  and pushes (see "Release process" at the bottom). The `v*` tag publishes the GHCR images.
-->

## [Unreleased]

### Added

- **Waffled on Android.** A native Android app for phones and tablets, built with Kotlin
  and Jetpack Compose to match the iPhone and iPad apps. On a phone you get Today, the
  calendar (month, week, day and agenda), lists and the grocery board, chores and rewards,
  photos, meal planning, the Cookbook with Cook Mode and timers that ring with the app closed,
  the pantry with a barcode scanner, goals with charts, rhythms,
  Weekly Planning, the family hub with approvals, "Add anything" capture with dictation,
  Waffled-Bites and Family Night, plus event reminders that fire on the device. On a tablet
  it can also run as a shared kiosk, with the rail, the kiosk Today and calendar, the
  profile picker with PIN, pairing, and the screensaver. It talks to the same self-hosted
  server and keeps working offline, including adding or changing a one-off event; point it at your server's address, and it accepts a
  plain `http://` address only on your home network. Health Connect auto-fill for goals
  is not included yet.

### Changed

### Fixed

- **Changing "this and all following" keeps an event's rhythm.** Editing the later part of a
  repeating event used to drop its link to the rhythm it was booked for, so the rhythm asked
  you to schedule it again.
- **A recipe with a malformed tag edit opens again.** An empty value in a recipe's added or
  removed tags, sent through the API, could stop that recipe, or the
  whole Cookbook, from loading.
- **A reward can't be asked for twice while the first request is waiting.** The second request
  is refused until a parent decides on the first, and the web shop now says why when a redeem
  is refused.
- **iPhone and iPad: rewards.** A person's page and the reward shop show "Waiting for a
  parent's OK" while a request is open, a double tap asks only once, and a refused reward tells
  you why. Trade is hidden on balances you may not spend, and approvals say "a parent" rather
  than "Mom & Dad".
- **iPhone and iPad: people and chores.** A birthday no longer shows or saves a day off, and
  turning it off removes it. A chore day that can't load shows an error, not the previous day's
  chores, and saving a chore without permission to set rewards leaves its reward alone.
- **iPhone and iPad: calendar and goals.** Deleting an event from its editor closes its details,
  and goals update after you delete an event that counted toward one. Goal wording reads
  properly ("1 hour", no "Goals goals"), and a new habit's preview shows its real target.
- **iPhone and iPad: Add anything.** A meal for a named day lands on that day instead of today,
  and dictation keeps text you type while it is listening.
- **iPhone and iPad: planning meals.** Moving or swapping nights keeps leftovers, eating-out
  notes and who's cooking, and a failed swap puts both nights back. Plan my week and Plan my
  month tell you which nights didn't save, leave locked nights alone, and no longer clear a
  dinner you had skipped.
- **iPhone and iPad: cooking.** Finishing a recipe that was already open, or opened from its
  timer, marks its planned night cooked. Opening one offline says it couldn't load instead of
  "no steps", and a half-finished recipe change shows what was really saved.
- **iPhone and iPad: recipes.** Edit waits until the whole recipe has loaded, so saving can't
  wipe it. Save waits for a photo that is still uploading, a pasted image link replaces an
  uploaded photo, and imported recipes keep their step timers. The page updates after cooking
  and shows the year for older cooks.
- **iPhone and iPad: Cookbook.** Pickers are never blank or wrongly say "Nothing matches", a
  recipe made while filling a collection joins it, eating-out nights ask their question, and
  Keep and collection changes tell you when they fail.
- **iPad kiosk.** The calendar moves to the new day at midnight, the Weekly Planning card opens
  the session, and editing the rail keeps pins for modules that are off.
- **iPhone and iPad: dark mode and Today.** The offline strip, reward prices and savings jar are
  readable in dark mode, and Customize Today stays open when saving fails.

## [0.18.3] - 2026-12-11

### Added

- **API keys can be set to never expire.** When an admin creates a key in Settings → API Keys,
  a new **Never expires** box makes a key that lasts until you revoke it, for an agent or
  integration you don't want to renew every year. It is never the default: a key still
  expires after 90 days unless you pick a date (up to a year out) or tick the box, and only
  admins can create keys. The key list shows "Never expires" for these keys. If the person
  who made one stops being an admin, their never-expiring keys are revoked, and removing a
  member's login now revokes all of their API keys.

### Changed

### Fixed

## [0.18.2] - 2026-12-11

### Added

- **Claude can manage rhythms and run weekly planning.** The MCP server gains tools for
  rhythms (list, see what is due or still to book, add, edit, pause, complete, skip, book on
  the calendar, retire) and for the weekly planning session, step by step in the kiosk's
  order: loose ends, the week's calendar, goal focus and targets, filling empty dinners and
  the shopping trip, each kid's week, and saving the week. Two new connection permissions,
  Rhythms and Weekly planning, appear on the consent screen; a step that changes goals, meals
  or chores also needs that permission. Claude can also clear a planned meal now.
- **Claude can do the parent jobs too.** Through the MCP server, Claude can now delete a
  chore, undo a completion and send a submitted chore back; add, edit, archive and restore
  rewards, approve or deny redemptions, award stars, set what someone is saving toward and
  apply a currency conversion; and create, edit and delete goals and goal lists, tick a
  checklist step, fix or remove a logged entry, and answer the goal-calendar recap. Each one
  needs the same permission it needs in the app.
- **Claude can look after lists, the pantry, recipes, countdowns and family night.** Through
  the MCP server it can now delete a list, clear checked items, start the grocery list over
  or rebuild it from the meal plan, take a recipe's ingredients back off it, use list
  templates and pantry staples, and edit several items at once. It can see, add, edit, use
  up and remove pantry items and say what you can cook from them; edit and delete recipes,
  saved meals and collections; log a cook or mark a planned night cooked; draft a week or
  month of dinners from your own recipes; reroll or swap a saved meal's side dishes; manage
  countdowns; and plan the next family night. Family night is a new permission on the
  consent screen; deleting a list, recipe, meal or collection is marked as destructive so
  Claude asks first.

### Changed

- **Tighter rules for undo, saving-toward and self-approval.** Undoing a completed chore is
  now for the chore's own person or a parent (anyone with approve rights). A kid or teen can
  set what they are saving toward, but not a sibling's; adults can set anyone's. A kid or
  teen can no longer approve their own redemption or chore, or award themselves stars, even
  when granted that permission. The rules are the same in the apps and through Claude.
- **Stored chore photos scroll smoothly on iPhone.** The "Stored photos" sheet of chore proof photos now keeps
  decoded photos in memory, so scrolling the grid or opening a photo no longer downloads and
  decodes it again.

### Fixed

- **Spending the same balance twice at once can't overspend.** Two approvals, an approval
  and a currency trade, or two instant redemptions arriving together are now handled one at
  a time, so two spends can't both use the same stars.
- **Only a parent can pin someone else's goal in weekly planning.** Setting a goal list's
  focus or a goal's week target now needs permission to manage goals unless the goal is
  yours alone, in the app and through Claude, the same rule as editing the goal.
- **iPhone goal cards read properly in dark mode.** The "Log" button on the green and orange
  goal cards kept its white fill but its label turned pale in dark mode, making it hard to
  read; it now stays dark green or orange. The goal cards, the progress chart and the
  "Tonight" dinner card on Today also deepen to match the dark theme instead of staying
  light-mode bright.
- **A bad update link can't crash the iPhone app.** If the server's "update available" notice
  or the App Store check returns a missing or malformed link, the app now hides that button
  instead of crashing, and it only opens web links from them.
- **The goals list hides goals in private lists you aren't in.** The goals list the apps
  load now leaves out goals in a private goal list you aren't a member of, the same rule the
  AI assistant, the capture bar and weekly planning already followed.
- **Rescheduling Family Night no longer leaves a stray calendar event.** If the old Family
  Night event couldn't be removed, Waffled used to add the new one anyway and lose track of
  the old one. It now stops and reports the error, so nothing is left behind.
- **Pantry and the Waffled-Bite page show load errors as errors.** A failed Pantry load used
  to look like "Pantry isn't enabled", and a failed device load like "No Waffled-Bite paired
  yet". Both now say they couldn't load, with a Try again button; failed Pantry quantity,
  used-up and remove actions show an error instead of failing silently.
- **Confirmations use Waffled's own dialog.** Removing a calendar feed, disconnecting a
  calendar account and unpairing a Waffled-Bite now ask in the app's own dialog instead of the
  browser's plain confirm box.
- **Switches work from the keyboard.** The on/off switches in Settings, the new-goal form,
  the family member editor, the Waffled-Bite page and the AI-app consent screen are now one
  shared control you can focus with Tab and flip with Space or Enter, and screen readers
  announce whether it is on.
- **Waffled-Bite reports a pairing it couldn't save.** If the device can't write its pairing,
  server address or Wi-Fi details to storage, it now logs a warning instead of silently
  forgetting them at the next restart, and it reports an audio task that fails to start.
- **The Mac runtime's `doctor` says when it can't check the backup schedule.** It used to
  report "no nightly backup is scheduled" when it simply couldn't read the schedule.
- **`./waffled` keeps `.env` values intact.** Setting a value that contains `&`, `\` or `/`
  (a password or URL, say) used to corrupt that line of `.env`; it is now written as-is.

### Security

- **Private goals and personal events stay private everywhere.** A goal in a private goal
  list you aren't in no longer opens, takes logs or edits, or shows up on the Goals
  sidebar, a person's profile, the family overview, or the "did this happen?" calendar
  recap and suggestions. Someone else's personal calendar event can't be renamed, deleted,
  linked, dismissed or have people added through the API or an offline sync upload, an event
  can't be linked to a goal you can't see, and its title is no longer sent to the AI matcher on your behalf.

- **Chore rewards can't be minted or drained by kids.** Setting a reward on a chore now
  takes the "manage chores" permission (even on your own chore), and rewards are a whole
  number from 0 to 1,000. Claiming an up-for-grabs chore for someone else needs that permission
  too (the "who did it?" picker now offers just you). A proof photo can no longer point at a
  family photo, a recipe image or another chore's proof, so undoing a chore only ever deletes its own photo. The chore form, quick capture and
  Weekly Planning hide the reward for members who can't set one, on web and iPhone.

- **One bad entry can't break a shared screen.** A goal with a blank or unknown habit period,
  goal type or tracking mode is now refused instead of saved, and a goal saved that way before
  this update no longer stops the Goals tab loading for the whole family (it is logged for the
  operator instead). Rhythms refuse a cadence over 10 years or a start date more than 50 years
  back, and their look-ahead and skip dates are bounded everywhere, including the AI
  assistant's tools and Weekly Planning, which now plans at most 100 weeks ahead. Recipes and saved meals created
  through the app now have the same size limits as the AI assistant's tools (100 ingredients,
  100 steps, 20 tags, 12 dishes a meal), the "heads up" digest covers at most 31 days, and a
  household timezone must be a named zone such as "America/Chicago" (not an offset or an
  abbreviation like "PST"); one stored earlier that isn't is reset to UTC on upgrade.

- **A household can't lock itself out.** The household owner always stays an admin, and the
  last admin can't be demoted or removed, even by a malformed request (the admin and kiosk
  switches only accept true or false). The member editor says why when that's refused.
  Invites now accept only adult, teen or kid as the member type, and only the installation
  owner can create an additional household.

- **Login emails and PIN status are for admins.** The household settings list now shows a
  member's login email and whether they have a password or kiosk PIN only to admins and to
  that member, so a child can't read the adults' sign-in emails or see which profiles have
  no PIN.

- **A repeat rule can no longer take the server down.** Events (and chores and rhythms)
  refuse rules that repeat every second or minute (including `BYMINUTE`/`BYSECOND` lists
  that fire more than 4 times an hour), or that set `COUNT` above 1,000 or an
  `INTERVAL` outside 1–1,000. Hourly, daily and weekly rules that would match less than
  once a year (use a yearly rule for those), that use `BYSETPOS`, or whose `COUNT` would
  take centuries to use up are refused too. Series saved before this update keep working.
  Expanding a series now stops at a fixed limit instead of working out every slot first,
  and costs the same however long ago the series began. A subscribed calendar feed with such a rule shows that
  event once and says so in the feed's error line, instead of crashing every sync.
- **"SSO only" now really turns passwords off.** With password login disabled, signing in
  with a password, changing your password and an admin setting a member's password are all
  refused. `AUTH_FORCE_PASSWORD=1` on the server stays the operator's way back in.
- **Changing your password or email signs you out everywhere else.** Every other session
  for your login ends; the device you changed it on stays signed in. API keys and
  connected apps (Claude) keep working; revoke those in Settings if they might be
  compromised. A shared kiosk can't make these changes. A refresh token can also no longer
  be spent twice by two requests racing.
- **Only admins can create API keys, and new keys expire.** A key now lasts 90 days unless
  you pick a date (up to a year out) when creating it. **Existing keys are untouched**: keys made before this
  update, including any made by non-admin members, keep working until revoked or expired —
  review Settings → API Keys if that matters to you.
- **Calendar feeds can no longer reach your private network.** Waffled won't fetch a feed,
  or follow a redirect, to a private, loopback or link-local address, refuses feeds over
  5 MB, and reports a plain error instead of the network or parser message. A feed on your
  LAN (for example a self-hosted Nextcloud calendar) can no longer be subscribed to. Feed
  links and errors are now shown to admins only, since a published link is a secret.
- **Rate limits can't be skipped with a trailing slash**, and now also cover Waffled Bite
  pairing and sign-in and the password and email changes in My Account
  (`RATE_LIMIT_BITE_PAIR_MAX`, `RATE_LIMIT_BITE_TOKEN_MAX`,
  `RATE_LIMIT_ACCOUNT_CREDENTIAL_MAX`).
- **Server errors no longer reveal internals.** A 500 now says only that something went
  wrong, with a request id to look up in the server log, and a bad sign-in token is just
  "Invalid token".
- **The web app sends standard security headers**: `X-Content-Type-Options: nosniff`,
  `Referrer-Policy`, `X-Frame-Options: DENY` and a `Permissions-Policy`, on Docker and on
  the Mac app.
- **Secrets and backups are owner-only on disk.** `./waffled` keeps `infra/compose/.env` at
  mode 600, backup dumps are written 600, and uploads to AWS S3 use server-side encryption
  (`BACKUP_S3_SSE` to change or turn off).
- **Docs and home site dependencies updated** to clear the critical and high npm advisories.

## [0.18.1] - 2026-12-10

### Added

### Changed

### Fixed

### Security

- **The Mac app's web server no longer takes configuration from other programs.** Caddy's
  admin endpoint on `localhost:2019` is now switched off, so another program or user account
  on the Mac can no longer reconfigure it to serve the Waffled data folder and its secrets.
- **Profile PINs no longer sync to every device.** Offline sync sent each family member's
  hashed kiosk PIN and account id to every signed-in device, where a short PIN could be
  guessed from its hash. Sync now carries only the profile fields the apps show. **Operators:
  ask everyone with a kiosk PIN to set a new one** (open the person on the Family page → Kiosk PIN),
  because the old hashes are already stored on devices that synced before this update.
- **Admins can no longer take over a member's own login.** Setting a member's email or
  password from the Family page now works only for logins your household created that belong
  to no other household, such as a child's. Anyone who signs in elsewhere keeps control of
  their own login and changes it in their account settings. Changing a login also ends
  that person's sessions, API keys and connected AI apps. Removing a login someone owns no
  longer deletes it; invite them to bring them back. **On upgrade**, a login counts as your
  household's only if it was given out from the Family page to someone who isn't an admin
  and belongs to no other household. That includes adults: a non-admin adult whose login an
  admin set up stays resettable by that household until they join another one or sign in
  with single sign-on.
- **Changing your email no longer lets you pick up someone else's invite.** Waffled can't
  send a confirmation email, so an address changed in account settings (or by an admin) is
  now treated as unconfirmed: it can't accept a household invite and isn't matched to a
  single sign-on login. You also can't change your email to an address that has a pending
  invite. A login an admin creates also starts unconfirmed: an email-only login is
  confirmed by the person's first single sign-on, but one the admin set a password on never
  links to single sign-on or accepts an invite. Household invites now expire after 14 days;
  invites already pending get 14 days from this update. **On upgrade**, logins a household
  gave out from the Family page are treated as unconfirmed, like new ones; every other
  existing login is treated as confirmed, including any whose email was changed before this
  update.
- **A profile tapped on a shared kiosk stays a kiosk session.** It no longer turns into a
  full sign-in after its first token refresh, and it can't switch households, create API
  keys, see or accept household invites, or approve an AI app connection. Revoking a kiosk,
  setting a new PIN on a person, or hiding them from the kiosk now signs out the profile
  sessions it affects. **On upgrade, everyone who has ever tapped their profile on a kiosk is
  signed out once, on every device**: older kiosk sessions turned into ordinary sign-ins and
  can't be told apart from a phone's, so they're all ended. Kiosks show the profile picker
  again.

## [0.18.0] - 2026-12-10

### Added

- **AI agents can create and edit lists, edit events, approve chores and read recipes.** A
  connected agent (Claude or any MCP client) can now start a new list (`create_list`), rename
  a list or change its emoji (`update_list`), and edit any list item: rename it, change its
  quantity, section, store, priority or assignee, or put a checked-off item back
  (`update_list_item`). It can also edit a calendar event or a whole repeating series: title,
  times, place, notes, people or repeat (`update_event`). A parent's agent can approve a chore
  a kid submitted, which pays the stars (`approve_chore`). And an agent can now read the
  reward catalog with costs (`list_rewards`) and a full recipe with its ingredients and steps
  (`get_recipe`). Each tool follows the same rules and permissions as the app.
- **Failed actions now say so.** When saving something doesn't go through — editing a
  currency, claiming or approving a chore, pinning a goal, deleting a list, changing pantry
  settings and the like — a short message pops up at the bottom of the screen instead of the
  tap silently doing nothing. Changes that were shown optimistically are put back.

### Changed

- **The server image runs Node 24.** The API container moves from Node 20, which is past
  its end of life, to Node 24 — the same version the app is built and tested on.

### Fixed

- **Claiming an up-for-grabs chore no longer marks it done when the claim fails.** If
  someone else got there first, the chore is left alone and you're told it didn't go through.
- **An impossible date is rejected cleanly.** A date like February 31 sent to the server now
  gets a clear "bad request" answer instead of a server error.
- **Moving the Mac app's data folder no longer misses a server run by another user.** The
  native runtime now treats a server it isn't allowed to signal as still running, so the
  move refuses instead of copying files out from under it.

### Security

- **Calendar connect pages can no longer run injected script.** The page shown after
  connecting Google or Outlook printed the provider's error text as raw HTML, so a crafted
  link could run script on your Waffled address and steal a signed-in session. That text is
  now escaped, and the calendar and sign-in result pages now block scripts outright and are
  never cached.

## [0.17.2] - 2026-12-09

### Added

- **AI agents can edit chores.** A connected agent (Claude or any MCP client) can now change an
  existing chore with the new `update_chore` tool — rename it, reassign it or put it up for
  grabs, change its stars, time or repeat — for the whole chore or just one day of a
  recurring one. It follows the same rules as editing in the app, so it needs a parent's
  permission.

### Changed

### Fixed

### Security

- **Server dependency patched against a newly published advisory.** `protobufjs`, used by
  the OpenTelemetry trace exporter, moves to 7.6.6, which fixes unbounded recursion and
  malformed input being decoded across message boundaries.

## [0.17.1] - 2026-12-09

### Added

### Changed

### Fixed

- **Checked-off grocery items no longer pile up forever.** Items you type onto the grocery list
  show on every week, and once checked off they stayed there for good, so a list could carry
  hundreds of long-bought items. A hand-added item you check off now clears when the next
  household week starts; items built from the meal plan stay with their own week as before.
- **Asking an AI agent "what's on my grocery list" gets the answer.** The MCP `get_grocery_list`
  tool returned every item on the week's list, checked ones included, so a long list came back
  too big for the agent to read and the few items still to buy got lost. It now returns what is
  left to buy (checked items only when asked for) and names them in its one-line summary, which
  every tool result now puts first. `list_lists` gives the grocery list the same count, for this
  week, instead of a total across every week.
- **An AI agent can say how many recipes you have.** The MCP `search_recipes` tool needed a
  search word and only counted matches, so "how many recipes do I have" got a guess. It now
  lists the library A–Z when no search word is given, and both `search_recipes` and
  `search_meals` report how many recipes or saved meals there are in all.

## [0.17.0] - 2026-12-08

### Added

- **Cookbook foundations: cook log, collections, pairings and To try.** Marking a recipe cooked
  can now record the date, a note and taste / filling / cost ratings, and the recipe shows your
  latest ratings and its cook history. Recipes can be grouped into collections (a recipe can be in
  several; existing recipe folders become collections automatically), note what they pair well
  with, carry a course (main, side, dessert, snack), and wait in a To try shelf until you decide to
  keep them.
- **Meals that change a little every week.** A saved meal can have "pick one from a pool" slots,
  such as one green veg from a tag or a collection, beside its fixed dishes. The pick is made when
  the meal is planned, can be rerolled or locked for that night, and the grocery list follows it.
  Plan entries also know whether a night is leftovers, eating out or a note.
- **A Cookbook to browse, beside the Plan.** Meals now opens on a Plan | Cookbook switch (web,
  iPad and iPhone). The Cookbook home opens on tonight's planned meal with Start cooking and a
  reroll for its shuffled side; swipe it to see every dinner planned this week. Then come rows
  of big photo cards: Recently viewed, your saved meals, To try, one row per collection,
  Haven't made lately and Never cooked. Filters (recipes or meals,
  course, cuisine, tag, rating) narrow every row at once, Edit rows reorders or hides rows for the
  whole household, and See all / Browse all open the same set as a searchable, sortable grid whose
  title switches between every shelf and collection. Search finds recipes and meals together.
  New collections are made right on the page, and **Add to collection** opens the Cookbook
  itself: pull from any shelf, another collection or a search, each tap adds (✓ Added), and
  Done closes it.
- **A redesigned recipe page.** A full-width photo, then a title band with the recipe's tags,
  how often it's been cooked and its latest taste / filling / cost ratings, and three buttons:
  Mark cooked (now with a date, a note and ratings), Add to collection and Start cooking. The
  servings stepper scales the amounts on the steps too, a US / Metric switch converts the
  ingredients, and your notes sit with an editable cook log. Below the method, **Pairs well
  with** lists what goes with the recipe (edit it from a sheet, with suggestions from nights
  you actually cooked them together), and **Meals that include this** ends in "Build a meal
  around this". Recipes on the To try shelf can be kept or discarded right from the page.
- **A redesigned meal plan.** Planned dinners are white photo cards that show the whole meal:
  its recipes, plus this week's pick for any "one from a pool" dish with **reroll** and
  **lock**. Today's dinner is outlined with **Start cooking**; a past night shows **Cooked**
  or offers **Mark cooked** (with a note and ratings). Leftovers and eating out are quiet
  tinted cells. The header is one row of controls: the Plan | Cookbook switch, the dates (tap
  them to jump back to this week), a Week / Month menu, **Plan my week** with **Reroll unlocked
  picks** in its menu, and a **Grocery list** button that shows how much is left to buy. Dinner
  always shows; breakfast, lunch and snack rows appear once the week has one, and **＋ Breakfast**,
  **＋ Lunch** or **＋ Snack** under the grid puts one up to fill (a day's ＋ adds one to that day).
  Tapping an empty night opens the Cookbook's own rows, filters and search to pick from, with
  Eating out, Leftovers and Try something new at the top; each asks one optional line (where
  you're going, what's left over, what you'll try) and the card shows it. Type a dish that isn't
  in a recipe and plan it as typed, or (changing a night) **Clear this night**. Weekly
  Planning's Meals step opens this same picker, on the web, iPhone and iPad, and so does
  **Choose a recipe or meal yourself** on a night in Plan my week, Plan my month and Weekly
  Planning's **Plan the rest**: a night picked there as Eating out (with where) or a typed dish
  is saved that way. Each planned card has a
  ⋯ menu (Open, Change, Remove), and its pick box offers **Swap once**. The month view shows
  each night's dinner, its pick and whether it was cooked; on iPhone it's a compact calendar
  with the chosen day's dinner below.
- **Meals that change a little every week.** In the Meal Builder each dish is **Fixed** or
  **Shuffle**: a shuffled slot picks from a tag, a collection or your own short list, and
  avoids last time's pick. The builder suggests dishes from the main's pairings, lists the
  nights you've planned the meal, and adds an Extras group. Edit pool's tag and collection
  lists are searchable. **Swap once** changes one night's pick without touching the meal.
  Swap once and changing a dish open the Cookbook held to recipes, with its shelves, filters
  and search.
- **Cook mode ends with a note.** The last step's **Mark cooked** asks for a note and
  taste / filling / cost ratings, and a night started from the Plan is logged once, whole.
  The first step shows your note from last time, and each dish's tab shows how far along it
  is and any timer running.
- **A To try page.** Capture a recipe (photo, describe it, or type it in), then once you've
  cooked it choose **Keep**, **Edit, then keep** or **Discard**. Recipes you add now land in
  To try unless you switch that off.
- **Grocery items say where they come from** — the recipe, or "Shrimp night · shuffled side",
  or "Combined from 2 recipes" — and the list says how many planned meals it was built from.
- **Edit recipe covers every field.** The recipe editor sets the course (Main / Side / Dessert /
  Snack), the collections a recipe is in (or a new one), where it came from, and whether it sits
  on To try, on web, iPad and iPhone. The free-text Meal type and Collection fields are gone.

### Changed

- **Shuffle and Plan my week fill a dinner with a main** before reaching for sides or desserts.

### Fixed

- **Edited tags and details stick.** Removing or restoring a tag, or changing the cuisine or
  other details, on a recipe you'd already adjusted now shows the same on the recipe page, in
  the editor and in the Cookbook's filters.

## [0.16.1] - 2026-12-01

### Added

- **Pick a saved meal anywhere you can pick a recipe.** The iPhone and iPad meal calendar's
  week and month "plan a dinner" sheet now lists your saved meals beside your recipes (with
  ＋ New meal), and so does **Choose a recipe or meal yourself** in Plan my week and Plan my
  month on the web and on iOS. Weekly Planning's "Plan the rest" fills a picked meal too. A
  meal picked for a night is scheduled as its own copy, so changing that night never edits
  the meal in your library.

### Changed

### Fixed

- **A planned meal stays a meal.** On the web, dragging a meal night to another day used to
  leave a bare title behind, and a meal planned without a title showed as "Planned". Plan my
  month also listed nights already planned with a meal as plain text and saved them that
  way. All three now keep the meal and show its name.

## [0.16.0] - 2026-11-30

### Added

- **MCP endpoint (preview).** The api now answers the Model Context Protocol at `/mcp`, so an
  AI agent such as Claude Code can connect to your Waffled server with an API key (sent as
  `x-api-key` or `Authorization: Bearer waffled_…`) and work with your household. It can
  read today's overview, the calendar, chores, the grocery list and other lists, the meal
  plan, goals (counted the way the Goals page counts them), reward balances, the family and
  the recipe library; and it can add an event, a list item, a chore or a planned meal,
  write a new recipe into the library, combine recipes you already have into a saved meal
  (and plan that meal on a day), put a recipe's or a meal's ingredients on the grocery list,
  complete or reassign a chore, check off or remove a list item, move or cancel an event
  (one occurrence of a repeating event, never the series), log goal progress and redeem a
  reward. Each tool needs the matching API-key scope, is hidden when its module is off, and
  is held to the same permissions as the person who made the key, so a kid's key can't do
  what the kid can't. Every change an agent makes is recorded with the key that made it.
- **Connect Claude with your Waffled login.** Waffled can now be added as a custom connector
  in claude.ai, Claude Desktop and the Claude mobile app: Claude sends you to Waffled to sign
  in the usual way (password or SSO), then a consent screen shows which app is asking, where
  it will send you back to, which household it gets, and what it may do — reading is on,
  changing things is off until you switch it on. Settings → Connected apps lists every app
  you approved and revokes one, effective on its next request. A new **Connect AI apps**
  permission decides who may connect one (adults yes, teens and kids no, adjustable per
  role). Connectors need Waffled on public HTTPS with an IPv4 address; LAN-only installs can
  keep using Claude Code with an API key. See "Connect Claude to Waffled" in the docs.
- **AI agents that call too fast are told to slow down.** An agent connected over MCP may
  make up to 120 tool calls a minute per API key or connection; past that it gets a "too
  many requests, retry in N seconds" answer instead of a result, and the connector sign-in
  endpoint is throttled the same way. Operators can change the limits with
  `RATE_LIMIT_MCP_CALL_MAX`, `RATE_LIMIT_OAUTH_TOKEN_MAX` and `RATE_LIMIT_OAUTH_TOKEN_IP_MAX`,
  in `.env` or, on a Mac, in `config.env`.
- **"What's new" for AI agents.** A connected agent can ask what changed in the household
  since a time (up to two weeks back): events added, moved or cancelled, chores finished and
  by whom, list items added, checked off or removed, goal progress, stars earned or spent,
  and meal plan changes. It is made for agents that check in on their own every few hours,
  like Claude Duet, and only ever shows what that person could already see: someone else's
  personal events and goals in private lists stay out, and each part needs the matching
  permission granted at sign-in.

### Changed

- **Signing in with SSO returns you to the page you started from** instead of the home
  screen.

### Fixed

- **Quick-add no longer offers goals from a private goal list you aren't in.** "Log 20
  minutes on my reading goal" could match a goal in another member's private list; those
  goals are now left out of the matches, as they are everywhere else.
### Security

- **Server dependencies patched against newly published advisories.** The migration
  runner (`node-pg-migrate`) moves to version 9 and the `minimatch` and `glob` copies it
  uses are pinned to fixed releases, and `systeminformation` and the Google client libraries'
  file helpers are updated. Nothing changes in how migrations run.
- **Web app's router updated.** `react-router` moves to 8.5.3, which closes three advisories
  published against 8.0–8.5.0.

## [0.15.3] - 2026-10-07

### Added

### Changed

### Fixed

- **A quick tap on a Weekly Planning goals tab is no longer undone.** Tapping a different
  goal list's tab as the Goals step first opened could snap straight back to the default tab,
  so you had to tap it again. The tab you pick now stays picked.

## [0.15.2] - 2026-10-07

### Added

### Changed

- **Cook Mode on the web puts each step's ingredients in a column on the left.** It now matches
  the iPad: each ingredient is its own row you tick off, and long names wrap instead of being
  cut off. On a phone-width screen the column sits under the step.

### Fixed

- **Weekly Planning's Horizon scan shows the next four weeks.** It used to show the calendar
  month the planned week fell in, so near the end of a month most of what it showed had
  already happened. It now starts on the week you're planning and the arrows step four weeks
  at a time, on web and iOS.
- **Cook Mode's ingredient checklist shows how much.** A step ingredient picked in the recipe
  editor without its own amount used to show just the name ("onion"). It now shows that
  ingredient's amount and unit from the recipe ("2 onion"). An imported line with no parsed
  amount shows its full original text in the ingredient list. Web and iOS.
- **Adding groceries in Weekly Planning keeps the cursor in the field.** After each item the
  Meals step's "Add to groceries" field is ready for the next one, so you no longer tap back
  into it (or reopen the keyboard on iPhone) between items.
- **You can park a Weekly Planning note between sessions.** The saved week, "Left for now"
  and the lobby each have **📌 Park a note**, so a thought that comes up mid-week doesn't
  wait for Sunday. The note shows in the saved week's last call right away and comes back at
  the next session's Loose ends. Web and iOS.
- **An event with nobody on it moves to Google once you add someone.** An event made with no
  one selected is saved in Waffled only. Adding a person with a connected Google or Outlook
  calendar now moves it to that person's calendar and creates it there, whether the edit
  came from the web, iPhone or iPad. An event you chose to keep "Waffled only" stays put.

### Security

- **Server dependencies patched against newly published advisories.** OpenTelemetry tracing
  no longer records the database username on spans, `@grpc/grpc-js` is updated, and the
  `brace-expansion` copy used by the migration runner is pinned to a release that fixes
  three denial-of-service bugs.

## [0.15.1] - 2026-09-15

### Added

- **Set when an event ends, on web, iPhone and iPad.** The event editor's all-day toggle now
  comes with an **Ends** date, so a trip can span several days, and a timed event has an **Ends**
  date and time in place of the duration menu — including an end on a later day. Moving the start
  keeps the event's length. All day, Starts and Ends sit together in one card that looks the same
  on every screen, and every date and time reads the same way ("Sep 14, 2026", "5:00 PM"); tap one
  to pick it from a calendar or a list of times.
- **Tell goal suggestions to ignore an event for good.** When Review events keeps offering
  the same kind of event for a goal, pick a word from its title (web: **Ignore…**, iPhone and
  iPad: **Dismiss → Ignore events like this…**) and events containing it are never suggested for
  that goal again — other goals still see them. The words are listed, and removable, in
  **Settings → AI & Capture → Ignored for suggestions** on web, iPhone and iPad.
- **Your chores, ticked off from the iPhone's Today.** The chores card now opens on whoever
  is signed in and lists their chores for today, each with a tick. Tap the card's title to
  see someone else's list or go back to the family summary — the phone remembers which.
  Chores that need a parent's OK wait for one, and a chore that needs a photo opens the
  Tasks board to take it.

### Changed

- **Undo the one you meant in Loose ends.** Everything you've sent ahead to a later step is
  listed newest first, each with its own **Undo**; past three, **Show all** opens the rest.
- **Weekly Planning's saved week gets to the point.** **Plan another week** is at the top,
  and the step-by-step list under the read-back is gone — the read-back already names
  anything that was skipped.
- **Loose ends leaves goals to the Goals step.** It no longer asks about weekly habits that are
  behind; it reads overdue chores, unchecked list items and late rhythms.

### Added

- **Park a note from any Weekly Planning step.** The session footer has **📌 Park a note** (a
  pin on iPhone): write the thought down, tag it for a step still ahead or leave it untagged for
  the recap, and carry on with the step you're on.
- **Set a goal's target for just this week.** In Weekly Planning's Goals step, a running count
  or total goal takes a target for the week you're planning — 10 hours this week toward 750 for
  the year — with what's been logged that week beside it. The goal's card on the Goals page
  and Today shows it all week ("This week: 3 of 10 hours"), the goal's own page lists it with the
  weeks planned after it, the recap lists it, and next week's
  recap reads it back: "7 of 10 hours", met or short.
- **Act on a parked note from Weekly Planning's recap.** A note still on the board can become
  a task or a calendar event right there, in the usual editors with the note's words filled
  in; the note is settled once it's saved, and stays put if you back out.
- **Edit events from Weekly Planning's Calendar step.** Tap an event on the week to open it
  in the usual event editor and change it, without leaving the session.
- **Busy days open up in the Weekly Planning recap.** A day with more than four events
  shows "+N more"; tap it to see the rest of that day in place.
- **Add to the grocery list from Weekly Planning's Meals step.** Type an item under the
  grocery line and it goes straight onto the list, without leaving the session; tap the "to buy"
  count to open the week's list and tick things off.
- **Mark tasks done in Weekly Planning's Tasks step.** A one-off task has a **✓ Done**
  button, even one due later in the week; one that needs a parent's OK says it's waiting for one. Repeating chores are
  still done day by day on the Tasks board. Tasks that need
  a photo are still finished from the Tasks board.
- **Rhythms due this week show up in Weekly Planning.** The Tasks step lists every rhythm
  that needs attention in the week you're planning, not just the late ones, with **✓ Done**
  for the ones you do yourself.

### Fixed

- **Weekly Planning's Horizon scan on iPhone draws the Calendar tab's month view.** Event chips,
  countdowns and "+N more" match the calendar, and a change to that view shows up here too.
- **Weekly Planning shows events as the calendar's chips.** On iPhone and iPad the Calendar step's
  events wrap as chips instead of full-width rows, and Family night's "Link an event" list groups
  the week's events by day with their time and colour, on the web too.
- **A parked note in Weekly Planning's Loose ends can go to any later step.** Its buttons name
  the step — Tasks, Calendar, Family night, Connection, Goals, Meals or Kids — beside Talk about
  it now and Drop it, and the sent list names that step too.
- **Weekly Planning's week arrows no longer jump back to this week's session.** On iPhone and
  iPad, tapping › could land you on the current week's step when a background refresh answered
  late; a week that won't load now says so and stays where you were.
- **Weekly Planning has its own tile in the iPad's More menu.** It showed a bare dot instead
  of an icon and a line saying what it is.
- **Family Night's weekly calendar event starts at the time you set.** Putting Family Night on
  the calendar in Settings made the weekly event hours off from your household's time. A series
  made before this fix keeps the old time until you take it off the calendar and put it back.
- **Family night's Add to calendar lets you check the event first.** In Weekly Planning it opens
  a short form with the title, time and length before the event is made, and the event now lands
  at your household's local time rather than hours off.
- **Editing a task from Weekly Planning on iPhone saves again.** The Tasks step's editor
  failed with "Couldn't save this task"; it now saves the task itself, and a one-off's new date
  moves its open day.
- **Weekly Planning's Loose ends no longer lists months of missed repeating chores.** A
  repeating chore counts only the days it was missed in the past week; a one-off still counts
  however late it is.
- **Weekly Planning stays readable in dark mode.** **＋ Add an event** on the Calendar step and a
  chosen tag chip when parking a note no longer put white text on a near-white button.
- **Weekly Planning's recap says times the way people do.** Family night and the
  shopping trip read "Thursday 6:30 PM", not "Thursday 18:30".
- **Weekly Planning's grocery count is what's left to buy.** The Meals step and the recap
  counted ticked items too; they now say "12 to buy · 3 done".
- **Making a pairing in Weekly Planning's Connection step now looks like it worked.** Once
  the event is saved the pairing bar closes and a line says what was added ("Added to the
  calendar — Kevin and Lottie"), instead of sitting there with the same people still picked.
- **Weekly Planning's Loose ends keeps its place.** Marking a card done no longer
  reshuffles the deck or resets the count, and a card you've answered doesn't come back
  to the top.
- **Purple, blue, green, red and pink events are easier to read.** Solid event chips on
  those colors now use white text instead of black, on the calendar, Today and the
  Weekly Planning recap. Gold and teal keep black, where white would wash out.
- **A new iPhone calendar: Month, Week and Day.** Month now fills the screen, with week
  numbers down the side and each day's event titles (a countdown shows as a small pill).
  Tapping a day opens a full Day timeline you can swipe back from, and Week is a row of day
  cards where tapping an event opens it for editing — swipe past the last day, or swipe the
  day strip, to move to the next week. Planned dinners show in amber, thaw reminders stay
  in the background, and each week card ends with that night's dinner. Switch views from the
  header's view button (its icon shows where you are) or pinch; Agenda and the per-person
  filter are in that menu too.

### Fixed

- **The iPhone and iPad calendar redraws less.** Every background sync pass rebuilt the
  calendar's day index and redrew the tab even when no event had changed, and filtering to one
  person re-sorted every event on each redraw. Unchanged syncs are now skipped and the person
  filter narrows the index that's already built, which should make opening and scrolling the
  calendar smoother.
- **Multi-day all-day events show on every day they cover.** A trip synced from Google as a
  several-day all-day event appeared only on its first day; it now draws as one bar across its
  days in the month view on iPhone, iPad and web and across the web week view's all-day strip
  (like Google's), and on web the month's day panel, Day view and Agenda list it on each of those
  days — including a trip that began before the week or month on screen, or before today. On iPhone and iPad it also appears on each day of the
  week cards, day view and agenda, shows on Today and a person's day while it's on, and only
  fades as past once its last day is over.
- **The web calendar's round ＋ buttons are centred.** The add button beside the month view's day
  panel, and on each agenda day, drew its plus a little right of centre.
- **A habit's Log sheet says when today is already submitted.** On iPhone and iPad a habit
  with no one to pick (a family habit) never showed that today was done, and a sheet opened from
  an older list could still offer "Mark done for today" after someone had logged it — the tap
  looked like it worked but added nothing. The sheet now checks today's log when it opens and
  shows **Already submitted today ✓**; you can still pick another day to catch one up.
- **Thaw reminders are no longer suggested as goal events.** Review events skipped planned
  meals but still offered each week's "Thaw for Dinner" reminder for a goal; Waffled's own meal
  and thaw reminders are now never suggested.
- **Goal charts on iPad no longer lock you into Month, and fit on narrow screens.** Picking
  Month on a goal's detail page could draw the calendar over its own card and hide the menu
  you use to switch views, leaving no way back. The view menu now has its own row at the top
  of the Progress card, the month grid sizes correctly the first time, and the other charts
  rearrange instead of squeezing: the year ring's month labels are no longer cut off and its
  list moves below the ring on iPhone, and Pace and Year stack their badges and stats when
  there isn't room for one row.
- **`./waffled upgrade` keeps your `--override` file when it restarts itself.** When an
  upgrade pulls a newer copy of `./waffled`, the upgrade hands off to that new copy — and the
  hand-off used to drop any `--override` you passed, so the rest of the upgrade recreated
  containers from the base compose file alone. On the Oracle Cloud deploy that cost Caddy its
  HTTPS port. The override now carries through the restart. The hand-off is run by the copy
  you started, so the upgrade *onto* this release can still drop it once: finish with
  `./waffled --override <file> up` if you use one.
- **Migrations give up on a blocked table lock instead of hanging the upgrade.** The migrate step
  runs while the previous api and PowerSync are still connected, and a migration that needed a
  table another session was holding would wait forever, leaving `waffled-migrate` stuck with
  nothing in its logs. It now waits up to 10 seconds per lock, retries three times, and if the
  table is still busy it stops and names the sessions holding it, with the fix: stop `api` and
  `powersync`, then bring the stack back up. Set `MIGRATE_LOCK_TIMEOUT` in `.env` (for example
  `30s`, or `0` to wait indefinitely) to change the wait.
- **Ticking a photo chore on someone's Family profile** now opens the Tasks board to take
  the photo, instead of failing quietly.

## [0.15.0] - 2026-09-11

### Added

- **Waffled for Mac — download it, drag it to Applications, and you have a family server.**
  A Mac with Apple silicon and macOS 14 or later can now run the whole of Waffled from one
  download: no Docker, no Terminal, no Homebrew. Open it and a setup window walks you
  through a first run — database, migrations, everything — and ends on the address to type
  into the kitchen tablet, with a QR code to point a phone at. **Where things go** lets you
  settle the details before anything is set up: which folder Waffled keeps your family's
  data in — it makes a **Waffled** folder inside whatever you pick, so choosing Documents
  does not scatter a database through Documents, and it says so rather than failing later
  if it cannot write there — what time it backs up each night, how the house reaches it
  (its IP address unless you choose this Mac's `.local` name or a name you've set up
  yourself) and on which port
  (1024 or above: below that needs an administrator), whether it starts when the Mac does,
  and — optionally — who powers meal and week suggestions: Claude, any OpenAI-compatible
  server, or Ollama, which the window checks is running on the Mac and lists the models of.
  Its **Advanced** and **Diagnostics** tabs — the same ones Settings has — set sign-in,
  calendar sync, AI limits, rate limits and logging before the first start, too.
  The menu keeps it running: start at login, the server
  address to type into the kitchen tablet or a phone, a backup on demand, **Settings…**,
  which brings that same screen back whenever you want to change your mind, and
  **Check for updates…**, which stops the server, replaces the
  app and brings your household back up on the new version. The download is signed and
  notarized by Apple, so it opens with no Gatekeeper warning, and
  `https://github.com/kevinpsites/waffled/releases/latest/download/Waffled.dmg` is always
  the newest one — the link waffled.app's **Download for Mac** uses. Self-hosting with Docker
  Compose is unchanged and remains the way to run Waffled on Linux, a NAS, a Pi or a VPS —
  same api, same data, same web app. See [Mac install](https://docs.waffled.app/install/mac/).

- **Change your mind about any of it later, and move Waffled's files to another disk.**
  **Settings…** in the Mac app's menu reopens the setup screen on a Mac where Waffled is
  already running, in three tabs. **Basic** has the nightly backup time and how many
  backups to keep (7, 14, 30 or 90 — "Back up now" keeps the same number), how the house
  reaches this Mac, the suggestions provider, and whether Waffled starts when the Mac does.
  **Advanced** covers households running their own AI, calendar sync or sign-in: default
  models and timeouts, Google and Microsoft OAuth apps, how long people stay signed in, and
  the rate limits on sign-in, pairing and uploads. **Diagnostics** sets how much the server
  logs, and in JSON or readable text. Only what you actually changed is applied, and
  anything that waits for a restart says so — and turns Apply into **Restart Waffled** —
  instead of looking like it did not work. **Move…** takes the whole household — database, photos and
  every backup — to another folder, which is how you get Waffled off a full startup disk.
  Like everything else on the screen it waits for **Apply**, which then stops the server,
  copies, and starts it again — saying **Moving…** while it works and "Moved, and Waffled
  restarted." when it is done — and nothing is deleted until the copy has arrived. The
  nightly backup moves with it, keeping its time and how many it keeps; if it cannot, or the
  old folder cannot be removed, the window says so. A folder with anything in it is refused
  as soon as you choose it, before the server stops. **Move to the
  default folder** chooses `~/Library/Application Support/Waffled`, which the folder window
  cannot show, and says that path under the button. **Restart Waffled** says so while it
  restarts, too. From Terminal
  it is `waffled-runtime move --to DIR`, which refuses a
  destination that is not empty, is on a drive that could be unplugged, or has no room for
  it — and refuses to move a server that is still running.

- **`waffled-runtime` now takes the address, the port and the nightly backup hour from
  you.** A Mac install's settings live in `config.env`, and
  `waffled-runtime config set KEY=VALUE` writes one of them — creating the file if you are
  setting up before the first start, and never echoing the value back, since these are
  where provider keys go. Two settings are new: `WAFFLED_PUBLIC_HOST` decides what the rest
  of the house is told (this Mac's IP address, its own `.local` name, or a name you have
  pointed at this Mac yourself), and `HTTP_PORT` names the public port you would rather
  have — still falling forward to the next free one when something else already answers
  there. `backup --install-schedule --at HH:MM --keep N` puts the nightly backup at an hour
  that suits the household rather than 03:00 and keeps the last N rather than 14 — leaving
  either flag out keeps what the schedule already says, and a `backup` run with no `--keep`
  keeps what the nightly one does. `status --json` now reports the time it will run
  (`backups.scheduleAt`), how many it keeps (`backups.keep`) and the address in its
  always-dependable IP form (`urls.lanIp`). The api on a Mac now also reads `LOG_LEVEL`,
  `LOG_FORMAT`, `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `OIDC_NATIVE_REDIRECT_URI` and the
  `RATE_LIMIT_*_MAX` throttles from `config.env`, as it does from a Docker `.env`.

- **A Mac install can let you back in when nobody can sign in.** `waffled-runtime admin`
  is the break-glass operator CLI a Docker install has had as `./waffled admin`, and it is
  now there on a Mac too — `admin reset-password`, `make-admin`, `list-members`,
  `prune-sessions` and the rest, run from Terminal with no login and no web UI. It reaches
  the database directly, so a household locked out of its owner account can recover it. The
  server does not even have to be running: with Waffled stopped, it starts the database for
  the command and shuts it down again afterwards. `waffled-runtime admin help` lists
  everything it can do.

- **Weekly Planning is on iPhone and iPad.** The whole guided session — the lobby, all ten
  steps, the agenda sheet, the parked-note handoff, the recap and the saved record — now
  runs in the app, not just in the browser. On the phone it opens from a **Weekly
  Planning** tile in the Family tab; on the family display, from a Today card or a
  **Planning** page you can pin to the rail. (Settings → Weekly Planning configures the session —
  its day, time and which steps run — rather than starting one.) Leaving a session part-way
  keeps it exactly where it was on that device, and another device can still pick it up.

- **Habit goals on iPhone now show this period's count, not their lifetime total.** A habit
  resets each period, so a goal with 340 reps against a target of 5 had been reading as
  long-since-done everywhere on iOS — the goals list, the hero card, the Today card and a
  goal's own screen — when the week's honest answer was "2 of 5". Checklist goals likewise
  now read as steps done out of steps total.

- **The planning session no longer spends half the phone on its own chrome.** The header
  and the bottom action bar together had taken over 45% of even a 17 Pro's screen, so the
  week you were planning got less room than the furniture around it. The navigation bar is
  gone (it was rendering a second, redundant title above the step's own name), the header
  reads as one block — step name and week, then the counter, the way out and the progress
  bar — and the footer sits flush above the tab bar instead of floating ~46pt above it. The
  affirmative button no longer wraps onto two lines on a phone.

- **The bottom tab bar now gets out of the way while you're typing.** The bar and the
  capture button sat between the content and the keyboard, unreachable, on every screen
  with a text field; they now hide with the keyboard and come back with it. The iPad's
  floating keyboard is left alone, since it hovers rather than docking.

- **Weekly Planning has a visible way out, and it takes you somewhere useful.** Every step
  shows **Leave for now** in the header, so you can stop part-way without hunting through
  the agenda sheet. It puts you back on the Planning lobby — what is part-planned, a button
  to resume, and the week stepper for planning a different week — instead of dropping you
  on Today and pulling you straight back into the session the next time you open Planning.
  Leaving keeps the session and everything it decided; it is not the same as starting the
  week over, which still asks first.

- **An event you add for a pairing is that pairing's answer.** Making time for two people
  from Connection's own ＋ now counts it for them straight away, named by its title, rather
  than leaving you to tell the step that the thing you just did counts.

- **Connection can point at time you already share.** A pairing used to count only an
  event that was *exactly* those two people; an evening where you're both there alongside
  everyone else could only be described ("you're both there, and it still isn't that").
  Now **Link a time** lists every event on the week with both of you on it and lets you
  say that one *is* your time together. Nothing is written to the calendar — nobody's
  event is edited — and the choice is remembered rather than forgotten when you move on.

- **A parked note can be edited after you park it.** Fix the wording or change which step
  should look at it — **Edit** on the "Parked in this session" board and in the gold box
  that hands the note back at its step, on both the browser and the app. Until now a note
  was written once and then only answered, so a typo or the wrong tag could be cleared only
  by dropping the note and typing it again. Re-tagging moves the note's whole trail with
  it, so the badge on the note and the receipt under Loose ends never disagree.

- **A parked note can be turned into the thing it was asking for.** The banner that hands
  a note back to the step it was tagged for now offers that step's own verb — **Make a
  task** on Tasks, **Make an event** on Calendar — which opens the same composer the step
  already uses, with the note's words filled in. Cancel and the note stays put; only a
  real save ticks it off.

- **A kid's "one thing" from planning night now shows on their profile.** Whatever they
  picked at Weekly Planning's Kids step — a goal they're behind on, an overdue chore, or
  something in their own words — appears on their Family profile as **This week's one
  thing**, alongside their goals and streak, so they see it during the week rather than
  only on the night they said it. It's read from the planning session rather than copied,
  so changing the answer changes both screens at once, and the card is simply absent when
  there's nothing to show.

- **Family Night can say what each part actually is, and put this week on the calendar.**
  Activity, Treat and Check-in each get their own line to write what it's going to be —
  "charades, kids vs parents", "the good ice cream" — beside the person whose turn it is.
  Naming a part doesn't claim it: whoever the rotation suggested still stands until you tap
  a face. And a planning session can now get *this week's* gathering onto the calendar,
  either as a new event on the night (named after your theme) or by pointing at something
  already on the week — "this week it's the movie night that's already on Friday". That's
  separate from the standing weekly event in Settings, so you can have one, the other, or
  both.

- **The recipe picker can build a whole meal, not just write a new recipe.** Wherever you
  pick a dish for a night and that night can hold a whole meal — the meal planner on the
  web, Weekly Planning's Meals step on web and in the app — there's now a **＋ New meal**
  button beside ＋ New recipe. It opens the real Meal Builder over the picker, so you can
  name a plate, add a main and its sides, set servings and assign a cook per dish, then put
  the finished plate straight on the night you were filling. The plate is saved to your
  library on the way past, so it's there to pick again next month. Previously a plate could
  only be built on the Meal Builder screen, which meant abandoning the night you were
  planning to go and make one.

- **A new Weekly Planning module (opt-in) that walks the family through deciding the week
  ahead.** Turn it on in Settings → Modules and a **Planning** page appears: pick a day and
  time for the session, choose which of its ten steps your family actually runs, and start
  it. The session shows one step at a time — the step's name, the single question it asks,
  and one button to answer it — with the full ten-step agenda tucked behind the step counter
  so you can jump anywhere or leave whenever the week is decided. Skipping a step is a real
  answer, and finishing writes a record of what the week decided that you can reopen. The
  session defaults to the week ahead, but you can step forward and plan any later week — each
  week keeps its own session and its own record — and every step has its own web address, so
  leaving mid-session and coming back (or refreshing, or using the back button) puts you exactly
  where you were. You can also leave a session for now and pick it up later, or start a week over
  from scratch — starting over throws away the session only; anything it already decided (an
  event you added, a chore you handed out) stays where it is.

  **All ten steps are in, and none of them ask you to type anything twice:**

  - **Loose ends** gathers what's still open — overdue chores, unchecked list items, rhythms past
    due, goals short for the week — alongside anything somebody parked during the week, and hands
    each one to the step that will deal with it. Every row says where it came from and who already
    has it, so an unowned one reads as up for grabs. Sending a chore to Tasks changes nothing yet;
    it just decides who's asked about it later. Dropping a parked note, or marking something
    already done, are the two answers that act immediately. **Which of your lists it asks about is
    yours to choose:** **Which lists?** in the step itself gives you a switch per list, so a list
    meant to stay open — a someday list, a wishlist — stops surfacing every single week, while
    overdue chores, late rhythms and short habits always count. A list you say nothing about keeps
    counting, and the grocery list is never asked about because it rebuilds itself from the meal
    plan. Any adult can set this while running a session; the same switches live in
    Settings → Modules → Weekly Planning for setting it up beforehand.
  - **Calendar** shows the week as it really is and lets you add what's missing on the day you
    tapped — a line, a time, and everyone it's for. It's a real calendar event, and the later
    steps plan around it.
  - **Goals** gives each group — the family's list, a private one, one per person — a tab, and
    asks which goal that group's week is about. Picking one features it, so it turns up on Today
    and the Goals page; picking nothing is a real answer, and a goal you'd pinned yourself is
    never quietly un-pinned.
  - **Meals** puts the week's dinners in the same seven columns, with each night's events above
    the dish so you can see why Thursday is a bad night to cook. It fills only the empty nights
    when you ask it to, marks what it filled so you can undo it, and lets you hand the shopping
    trip to somebody — which becomes a real chore on the Tasks board.
  - **Tasks** lays the week out per person, with everything nobody has taken in a strip across the
    top; tap a face to hand it over, drag it to a column, or leave it up for grabs, which is also
    a real answer. Tap a task's name — or the day beside it — to open the chore editor and fix a
    typo, change the stars or move it to another day, without leaving the session. Each column
    says what that person already carries, so fairness is visible without anyone keeping score.
  - **Horizon scan** is the month you already have — the real calendar, not a copy of it — so you
    can see what's coming before it arrives. Two different things sit on it: ＋ on a day adds a
    genuine event, and the bar underneath *parks a note* that isn't an event yet ("we're going
    camping, we need to pack"), optionally tagged for the step that should deal with it.
  - **Family night** shows the week's gathering and who the rotation says has each part. Most weeks
    you read it and move on. Tap a face to pin that part for this week only, set an optional theme,
    or call the week off — which leaves the recurring calendar event alone.
  - **Connection** asks who gets time with whom. It shows the pairings the app can already see,
    with the honest answer included: if Saturday's yard work is already two hours of the two of you,
    that counts, and it says so instead of inventing a new commitment. Any pairing you like can be
    made from scratch, and the times offered are the gaps your week actually left.
  - **Kids** is the one step the children can read — a card each with their own week, their stars,
    and two questions: one thing to focus on, and one thing to look forward to. Both are answered
    from what already exists (a goal they're behind on, an overdue chore, something already on their
    calendar), and the last screen reads their answers back to them.
  - **Recap** reads the week back one last time and lists what the session changed, grouped by
    where each decision actually lives — Calendar, Meals, Chores, Goals, Family Night, Kids — with
    a link through to the step that owns it. Two things it is careful to show: a last call on notes
    nobody has picked up yet (including how long they have been waiting), and a column for what you
    left alone **on purpose**, because deciding something needs nothing is still a decision. Every
    line points at live data rather than copying it, so the record can never quietly disagree with
    your calendar.
### Changed

- **Cutting a release on the signing Mac is now one command.** After `./waffled release
  X.Y.Z` pushes the tag, it offers to run the Mac half — the signed, notarized DMG and the
  Sparkle appcast — and does it on Enter, so the two-step release is only two steps where
  the second one could not have run anyway. It asks first and says why it is slow (it waits
  for the GitHub Release the tag creates, then builds and notarizes a 670 MB app), skips the
  offer on any machine that cannot sign or with nothing on stdin to ask, and takes
  `--no-mac` from anyone who would rather do it later. A failed DMG build no longer looks
  like a failed release: the tag is pushed either way, and the Mac half can simply be run
  again.

- **API bind address is configurable.** Set `HOST` to pin the API to one interface (the
  native Mac runtime uses `127.0.0.1`, since without Docker's private network nothing else
  keeps the API off the LAN); unset keeps today's bind-all-interfaces behaviour, so Compose
  and the demo box are unaffected. The startup log line now includes the bound address.

### Fixed

- **The web app now says when it can't reach your server, instead of showing empty
  screens.** With Waffled stopped — the Mac app quit, or the Docker stack down — the page
  still loaded from its offline cache and then sat there with every list blank and no
  explanation, because the device itself was online. A strip along the top now says the
  server isn't answering, tells you how to start it again (the menu-bar waffle on a Mac,
  `./waffled status` on Docker), and offers a Retry; the sign-in screen says the same thing
  rather than offering a login nobody could complete. Everything refreshes itself the
  moment the server is back. An error Waffled itself sent you — a recipe import that
  failed, a barcode lookup that timed out — is proof it's running, so it never raises the
  notice; and when it's your device that's offline, you're told that instead of being sent
  to go and start a server that was never down.

- **Redeeming a reward on iPhone or iPad no longer celebrates a reward you didn't get.**
  The shop played its confetti as soon as you confirmed, whether or not the server
  actually granted the reward — so a redemption refused for any reason still looked like
  a win until the balance failed to move. The "Saving toward" jar had the opposite
  problem — a refused redeem there did nothing at all, with no message. Both now only
  celebrate a redemption that went through, and say so when one doesn't. Rewards you
  can't spend toward show who to ask instead of a button that would be turned down.

- **Rewards that need a parent's OK are no longer auto-approved on iPhone or iPad.**
  Redeeming on iOS immediately approved its own request, so a reward the household had
  set to require approval skipped the approvals queue entirely. It now waits for a
  parent, the same way the web shop always has.

- **An impossible chore date is refused instead of erroring.** Saving a chore dated to a day
  that doesn't exist (a 31st of February, say) reached the database and came back as a bare
  server error. It is now turned away with a clear message, and a real date still saves.
- **A session whose household is gone now signs you out instead of getting stuck.** If the
  household your device is signed in to disappears — a restored backup, a deleted
  household, a rebuilt server — the app used to sit there looking signed in while every
  screen failed, and the only way out was clearing your browser's site data by hand. Web
  and iPhone/iPad now end that session and return you to the login screen (a paired
  family display drops to its profile picker and stays paired). An ordinary "you don't
  have permission for that" is untouched and still keeps you signed in.

- **API keys can now reach chore instances, chore proofs, goal lists, pantry staples and
  currency conversions.** Those endpoint families were refused for every key — "This endpoint
  is not available to API keys" — no matter which scopes the key held. They now answer to the
  `chores`, `goals`, `lists` and `rewards` scopes, so an integration or a headless client can
  drive the whole of each resource rather than most of it. Pantry staples count as `lists`
  (they live on the grocery board), not `pantry`.

- **A failed refresh no longer makes a saved change look lost.** The web event editor
  now offers Retry when recurring-event details cannot load, and iPhone/iPad Countdowns
  and Family Night say when the server accepted a change but the screen could not
  refresh, avoiding a duplicate retry against a write that already succeeded.

- **Failed calendar and settings changes no longer look successful on iPhone or iPad.**
  Waffled keeps an event, countdown, Family Night assignment, or calendar preference in
  its last confirmed state when the server rejects a change, preserves work that can be
  retried, and explains what happened. Fast Family Night schedule changes are saved in
  order, and retrying Calendar settings clears an old connection error once it succeeds.

- **Today, Family, approvals, and Photos no longer mistake a connection failure for
  “nothing here.”** The iPhone and iPad Today and Family dashboards, plus shared Approvals
  and Photos screens, keep their last confirmed information and show an in-place loading, offline,
  stale-data, or error notice; empty messages such as “All caught up” now appear only
  after a successful empty response. Offline sections also report only their own
  saved-data time instead of borrowing one from another tile. Hidden household modules
  are excluded from loading, and saved REST values are cleared when the active account
  or server changes so one household’s data cannot appear in another. Both Today approvals
  entry points stay visible after a failed fetch. Unreachable-server notices account for
  self-hosting; expired sessions ask for sign-in instead of offering a fruitless retry.

### Security

- **One household can no longer touch or see another household's people.** On a server
  shared by more than one family, a handful of write paths — spot-awarding stars,
  redeeming a reward, attributing a photo, assigning a calendar feed or a Family Night
  slot — accepted a person from a different household, and the screens that read those
  rows back showed that person's name, emoji and colour. Worst of all, a stray star award
  landed on the other family's own Today board and kiosk. Every one of those paths now
  refuses a person who isn't a member, and the reads are scoped too, so a stray row can
  never resolve a stranger. System Health also stops reporting instance-wide calendar
  counts to a single household's admin.

- **Spending someone else's stars needs permission.** Redeeming a reward on behalf of
  another family member now requires the same "manage rewards" permission that trading
  currencies already asked for — a kid can still redeem their own stars, but not a
  sibling's. The rule holds wherever you redeem: the reward shop only offers **Get it**
  on a wallet you may spend, and typing "Sam spent 3 stars on ice cream" into the capture
  bar is refused the same way rather than quietly emptying Sam's jar.

- **The database now refuses to attach one household's person to another household's
  data.** Every chore, list item, goal log, photo, calendar feed, reward, planning note
  and ledger entry that names a person now proves in Postgres itself that the person
  belongs to the same household as the row — 53 references across 40 tables were tightened
  from "this person exists" to "this person is one of ours". Until now that was guaranteed
  only by the API remembering to check, and the write paths above had forgotten to, which
  is how one household could nudge a number on another household's kiosk. Fixing those
  paths closes the holes we found; this makes the whole class impossible rather than
  merely unlikely. On
  upgrade, any rows a missed check had already let through are cleaned up first: a
  stranger's name is simply dropped from a chore or list item you keep, while fabricated
  star awards and redemptions filed against someone outside the household are removed, so
  balances go back to what the household actually earned.

## [0.14.3] - 2026-09-02

### Added

- **Search a list on the web — including the grocery board.** A long packing list or a
  week's groceries is now searchable from its header: type and it filters down to
  matching items by name, section or aisle, quantity, and the store a grocery row is
  tagged with — the same match the phone app has always done, so a search means the same
  thing wherever you run it. On the grocery board it works the same in By aisle, By store
  and By meal. Matches hiding inside a section you'd collapsed, or in the Completed group,
  are surfaced while you're searching and tuck back exactly the way you left them once you
  clear it. The header count, Share list and Clear still act on the whole list, not
  whatever you happened to have typed.

### Changed

### Fixed

## [0.14.2] - 2026-09-02

### Added

- **A rhythm can now ask for a booking window narrower than its cadence.** "Date night,
  in the first week of the month" used to be unsayable: a rhythm's cadence was both how
  often it should happen and how wide a span a booking could land in, and the nudge could
  only be set counting backwards from the end of the period. You can now say that only
  the first N days of each period count — Waffled asks you at the start of the window,
  the date picker offers only the days that settle the period, and a booking later in the
  month leaves it still asking. Leave it blank and a booking anywhere in the period
  counts, exactly as before.
- **A rhythm that's on the calendar can now nudge you from the first day of its period.**
  Some things need *planning* rather than a fixed slot — "remind me at the start of the
  month to sort out a family outing, and I'll book it for whenever suits." That couldn't be
  asked for: the reminder counted backwards from the end of the period and was capped at
  half the cadence, so a monthly rhythm could never speak up before the 16th. You can now
  ask to be nudged for the whole cycle. Rhythms you mark done are unchanged — they keep
  asking however late they are, so they'd never go quiet with a runway that long.
- **Calendar events you booked yourself can now be tied to a rhythm.** Plenty of family
  outings get planned in the Calendar screen rather than from the rhythms register, and
  the rhythm went on asking you to book the thing already sitting on the calendar. The
  event editor on both phone and web now has a "Keeps a rhythm" picker, so an event you
  made any other way can settle the period it belongs to.
- **A privacy policy and terms of service on waffled.app.** Two new pages —
  [waffled.app/privacy](https://waffled.app/privacy) and
  [waffled.app/terms](https://waffled.app/terms) — spelling out what a self-hosted install
  actually stores, that none of it ever reaches the maintainers, and exactly which Google
  account data the optional calendar integration reads, why it needs write access, how the
  tokens are encrypted, and how to revoke it. Linked from the site footer. Google requires
  both before it will verify the OAuth consent screen's branding.

### Changed

- **A one-off chore can be moved to another day from the chore editor.** Opening a one-off on
  the Chores screen (or in Weekly Planning's Tasks step) now shows the day it lands on, and
  changing it moves the task — previously the day could only be chosen when the chore was
  created, so a task that needed to slip a day had to be deleted and re-added. Recurring chores
  are unchanged: their days come from the repeat schedule, which is the only thing that can
  honestly set them.

### Fixed

- **A note you park for a later step now turns up in that step.** Tagging a parked note for
  Meals, Tasks, Calendar, Goals, Family Night or Connection recorded the tag but never
  showed it again — the note only reappeared in the Recap, after the step that could have
  acted on it had gone by. Every step now opens with what you parked for it, with
  **Handled** and **Drop it** beside each one; walking past a note leaves it parked, same
  as before. Notes nobody tagged still wait for the Recap's last call, and Loose ends is
  unchanged since it already lists everything.

- **The Connection step no longer hides a pairing you just gave time to.** Only three
  pairings were ever drawn, ranked by how long it had been since it was just those two —
  and that ranking only looks at the weeks *before* the one you're planning, so making a
  pairing didn't move it up. On a household with four or more people the event saved to
  your calendar and the row stayed invisible, which looked exactly like a failed save. Any
  pairing with time already on the week is now always shown.

- **The Horizon scan's month stops shrinking as you park more notes.** The parked list took
  its height straight out of the calendar, squeezing six weeks into a strip. It now lays
  out in columns and scrolls once it's a few rows deep, so the month keeps its size however
  much you park. The note explaining the difference between adding an event and parking a
  note has been rewritten, too.

- **Every loose end now says where it came from and who already has it.** The session's
  first step listed eleven bare titles: a chore called "Groceries" sat next to an unchecked
  item on a list with nothing to tell them apart, and anything already assigned to somebody
  gave no hint who. Each row now carries its source — **CHORE**, **LIST**, **RHYTHM**,
  **GOAL** — and, where something has an owner, that person's name and face. A row with no
  owner reads as exactly that: nobody has picked it up, which is usually the one worth
  handing to somebody. An unchecked list item never shows an owner, because a list doesn't
  have one.

- **You choose which of your lists the planning session asks about — in the session.** The
  first step gathers what's still open — overdue chores, late rhythms, short habits and
  anything left unchecked on your lists — but a list that is *meant* to stay open, a someday
  list or a wishlist, isn't a loose end, and the same items came back every single week.
  **Which lists?** in that step opens a switch per list: turn one off and it stops coming up,
  and the deck re-reads on the spot so its cards go with it. **Any adult can do it** — you
  don't have to be an admin, because whoever sat down to run the session is who needs it
  (an admin can grant the same to a teen under Settings → Family & People → Permissions).
  Lists you say nothing about keep counting exactly as before, chores and rhythms are never
  affected (they are late by definition), and your grocery list was never asked about
  anyway — it rebuilds itself from the meal plan. The same switches are in Settings →
  Modules → Weekly Planning for setting it up outside a session.

- **A finished week reads the week back, instead of ticking off the steps.** Saving a
  planning session used to leave you looking at ten green ticks against ten step names —
  which told you the session had finished and nothing at all about the week it decided. It
  now opens with the week itself: each day with its meal and events, what the session
  changed grouped by where that change lives, the notes nobody tagged, and what was left
  alone on purpose. The per-step list is still there underneath, because it's the only
  place that records which steps you skipped on purpose. Following a line in the read-back
  takes you back into the step that owns it — on a finished week, straight to the module
  the decision lives in. **This now reads the same in the browser as it does on the
  phone**, where the browser had still been showing the tick-list; and a week you open on
  Thursday no longer describes itself as though it were still Sunday evening waiting to be
  saved.

- **Two planning steps were narrower than the other eight.** Family night and Tasks each
  inset their content twice, so their cards sat 32pt narrower than the calendar's on every
  device. They now match.

- **The planning session's buttons no longer float above the keyboard.** Typing on a step
  left a band of empty space between the step's own action bar and the keys — roughly 80pt
  of it on an iPhone 17 Pro, taken up by a keyboard toolbar holding a single "Done" button
  that the session never needed (its fields all have a return key, and dragging the page
  now dismisses the keyboard). The action bar sits directly on the keyboard.

- **Everything sent to a planning step now turns up in the same box at the top of it.**
  Notes you parked for a step appeared in a box at the top; things you routed to it from
  **Loose ends** were drawn in a separate list at the bottom, below the week — so where to
  look for something you'd sent ahead depended on which of two mechanisms had carried it.
  They now arrive together at the top, still labelled apart, because what you can do with
  them differs: a note you typed can be marked handled or dropped, while a routed chore is
  still genuinely open and only offers the step's own action. A note that was BOTH parked
  and routed used to appear twice; it now appears once.

- **"Plan the rest with AI" in the planning Meals step actually opens the planner.** The
  button did nothing visible: on iPhone and iPad it asked the server to fill the empty
  nights straight away, with no screen and nothing to approve, so a week you hadn't seen
  could be rewritten — and once every night was planned the button did nothing at all. It
  now opens the same "Plan my week" review the meal planner uses, narrowed to the nights
  still open, and only writes the nights you approve.

- **You can hand a planning task over by dragging it.** The Tasks step's cards can be
  dragged by their grip onto a person, or back onto the up-for-grabs strip; tapping a face
  still does exactly the same thing. Dropping a card back where it already was does
  nothing, rather than counting as a hand-over in the recap.

- **Goals on iPhone and iPad: you can make a new goal from inside the planning session.**
  The step asks each goal group what its focus for the week is, but only offered the goals
  that already existed — so a group with nothing worth the week was a dead end, and the
  only way out was to leave the session for the Goals screen, which lost your place.
  **＋ New goal for this week** now opens the app's real goal editor over the session,
  fixed to the group whose tab you're on and starting on the Pinned tier, so the goal you
  make comes straight back as that group's suggested focus — waiting for you to confirm
  it, since making a goal isn't the same as deciding it. (The web has worked this way all
  along.) Adding to a group that isn't just you still needs permission to manage goals,
  and the button says so instead of failing when you press it.

- **Kids: your own answer now looks like an answer.** Typing something under "＋ Something
  else" saved it, but the chip kept the dashed grey styling of the empty prompt, so it read
  as though nothing had happened — and tapping it again opened an empty box, throwing away
  what you'd written. It now shows as chosen like any other option, and reopening it lets
  you edit what's there. The text box also uses the app's own field styling instead of a
  bare browser input.

- **The Recap reads back in the calendar's colours.** Events in the week strip were plain
  grey text; they're now tinted per person exactly as the month and week views do, with
  whole-family events in your family colour. Hovering a decision row also has room around
  it now instead of hugging the text.
- **"Skip a period" is now "Mark handled".** The button always settled the period without
  putting anything on the calendar — but it was named for only one reason you'd press it
  ("this one isn't happening") and hid the commoner one ("it's sorted, just not as a
  calendar entry"). Same action, same result, clearer name; a settled period now reads
  *handled without a booking* rather than *skipped this one*. It still records nothing
  about whether the thing actually happened, because a scheduled rhythm never asks that.
- **The booking-window field asks its question as a sentence.** It read "Only the first …
  days of each period count", which stated the rule inside-out and leaned on a word the
  form never explains. It now reads *"It must be booked in the first ⟨7⟩ days of each
  month"*, naming the cadence you just chose.

### Fixed

- **A "third Saturday of the month" rhythm no longer nags forever.** Anchored on a date
  after the 15th, its periods and its repeating event drifted apart — some months ended
  up with two of the bookings and others with none, and a month with none could never be
  settled, so it asked to be booked while the outing sat right there on the calendar.
  Both apps now line these rhythms up with calendar months automatically, and the server
  refuses a repeat rule that would skip a period, explaining how to fix it.
- **Habit goals on iPhone/iPad now count the current week, not every log you have ever
  made.** A "5× a week" habit was showing its lifetime completions on the iOS goal cards,
  hero and detail — log once last week and once this week and it read "2 of 5" instead of
  resetting to "1 of 5". The count now rolls over with the habit's own period (day / week
  / month), the ring says which window it covers ("of 5 this week"), and the Log sheet
  shows where the cadence stands. The web app was already correct.
- **A weekly habit now resets on your household's own start-of-week day.** Habit periods
  were cut on Monday no matter what **Settings → Family & People → Week starts on** said —
  and that setting defaults to Sunday, so for most households Sunday's completion counted
  toward the week that was ending instead of the one beginning. Weekly habits (and the
  goal detail's "this week" total, which also ignored your timezone) now use the same
  week as the meal planner, the calendar and the goal heatmaps. Existing history re-reads
  itself against the new boundary — nothing to migrate, and changing the setting later
  fixes past weeks too.
- **iPhone/iPad now say when a habit is already done for today.** A habit counts once
  per day per person, and the server has always quietly dropped a second tap — but iOS
  gave no sign, so "Mark done for today" looked like it worked and did nothing. The
  button now reads "Done for today ✓" and steps aside, pointing you at the date picker
  if you meant to catch up a missed day. The web already behaved this way.
- **Milestones on iPhone/iPad count what the goal itself counts.** A habit's milestones
  are streak days ("🔥 7 days") and a checklist's are percent complete, but the iOS
  milestone track measured every goal by its lifetime total — so a habit with 99 logs and
  a 3-day streak claimed its 7-day milestone was long past. Each milestone now reads the
  same axis the server used to award it, and says so: "4-day streak to go", "15% to go".
- **"Each" goals on iPhone/iPad measure against everyone's target, not one person's.**
  A goal set as a per-person amount ("read 12 books each") compared the whole family's
  pooled progress to the single-person number, so four members who had read 30 between
  them showed "30 / 12". The target now grows with the household — "30 / 48" — as it
  always has on the web.
- **Checklist goals on iPhone/iPad show steps done, not an empty ring.** A checklist has
  no numeric target, so its iOS cards and detail hero were stuck at an empty ring with no
  figure to measure against; they now read steps done over steps total, matching the web.

### Security

- **Disconnecting a calendar account now destroys its stored tokens.** Disconnecting a Google
  or Outlook account hid it from the app but left the encrypted refresh token sitting in the
  database indefinitely — a working credential for an account you had explicitly disconnected.
  It's now wiped as part of the disconnect. Events already imported still stay on your family
  calendar, as before.

### Fixed

- **Weekly Planning's Horizon scan fits the month and the parked notes on one screen.**
  Giving every event chip its full height had pushed the parked-notes board off the bottom
  of the page. The month now takes whatever room is left rather than claiming a size — it
  shows two events a day and scrolls inside itself when six weeks don't fit — so the board
  keeps its place and the chips are still never compressed.

- **A connection row names the event instead of reciting a time.** It said "Tue 8:00 PM
  counts", which identifies nothing on a row that can carry three evenings, and it could
  show a different event from the sentence beside it. It names the event, and exactly one
  chip on the row reads as the answer.

- **A chosen chip stays readable when you hover it.** Selecting a tag on the Horizon scan
  and moving the pointer over it turned the label black on a black fill. Fixed there and
  on the Connection, Kids and Goals chips, which lost their selected colour the same way.

- **Weekly Planning's month grid no longer squashes the day's events.** On a busy week the
  event chips were being compressed until their labels sat on the chip edges; each chip now
  keeps its own height and a week row has the room for it.

- **Connection now shows an event the moment you add one.** Adding a time saved it to the
  calendar but the pairing underneath went on saying there was nothing there, which looked
  exactly like a failed save. The step now waits for the event to reach the server before
  it believes the answer.

- **A note parked during the Horizon scan can only be tagged for a step still ahead of
  you.** It used to offer Calendar — a step you'd already walked past — so the note
  couldn't come back until a later session. The tags are now the steps still to come, and
  the bar says in words where an untagged note ends up.

- **The Loose ends receipt says what it did.** Sending an item onward showed a title, an
  arrow and a step name; it now says that the item will come up at that step later in the
  same sitting.

- **Small things in Weekly Planning:** the park bar puts the cursor back after each note so
  you can empty your head in one go; a kid's typed-out "something else" survives changing
  their mind and picking an existing option; and a free day's Connection chip reads "free
  all day" rather than "open".

## [0.14.1] - 2026-09-01

### Added

### Changed

### Fixed

- **Notes can now be added to entries that counted themselves.** A goal entry that came
  from a checklist tick, a confirmed calendar event, or an Apple Health sync used to
  refuse every edit — on iPhone it failed with no explanation at all. You can now leave
  or change its note; its amount, date and who took part still belong to the thing that
  logged it, and both apps now say so instead of offering fields that can't be saved.
  iPhone also shows the server's reason when an entry edit or delete is refused.

## [0.14.0] - 2026-09-01

### Added

- **Rhythms — the things that should keep happening.** A new optional module for the
  standing intentions with a cadence: trash out weekly, the air filter every three months,
  a temple visit each quarter, a self-care day every other month, a family outing on the
  third weekend. It is deliberately neither a chore list (no stars, no approval, nobody
  earns anything for changing the furnace filter) nor a goal: with a goal you want to
  **follow through**, while a rhythm is about the **opportunity existing**. Each one is
  either something **you do** — where the clock restarts from when you *actually* did it,
  so being late shifts the next one instead of stacking up missed ones — or something that
  **gets scheduled**, where a calendar event existing for the period is the whole outcome
  and Waffled never asks whether it happened. Booking one puts a **real event** on the
  calendar (with its title and the right person already filled in), so it gets recurrence,
  colors, reminders and Google/Outlook sync like anything else, and wears a small 🔁 so you
  can tell it apart; a period you can't make can simply be **skipped** without inventing an
  entry for something that isn't happening. The register itself is sorted by **when, not by
  kind** — *Needs you now*, *Coming up*, *Steady*, with the paused ones named in a single
  line at the bottom — and every row is anchored by a countdown (*6 days late*, *3 months*,
  or **Booked**) above a hairline showing how much of the cycle is already spent, so the top
  of the page is always the thing most worth your attention. The **Today card** is a countdown block:
  *"3 want attention"* on one side and *"All 10 →"* on the other, so you see both what is
  being asked of you and how much isn't; each row leads with its countdown (*7 days late ·
  every 3 months*) and the filled button is kept for the things that are actually late,
  since a card where everything shouts says nothing. It stays invisible on the many quiet
  days, and the things you do yourself turn into countdowns ("18 days until the air
  filter"). Turning on **Put it on the calendar
  automatically** books the series there and then, so the thing is on the calendar from the
  moment you create it; the day it lands on is picked with the same weekday control the
  calendar uses, rather than by typing a repeat rule. When a self-booking rhythm does come up
  empty, the row now says which kind of empty it is: **nothing on the calendar this time**
  when the series is fine and one occurrence is missing, and **the series needs putting
  back** only when there is no recurrence left. Booking the first kind adds the one missing
  event — where it used to create a **second** series beside the live one and quietly double
  every occurrence from then on. Something you did but forgot to log
  can be recorded for **the day it actually happened**, which matters for the shapes whose
  clock restarts from that date. Making one is a **sentence you edit in place** — *Air
  filter every 3 months, counted when I mark it done, on Kevin* — with everything else
  folded away behind More options, and Waffled states the consequence underneath before you
  commit to it: the day the next one lands, the day it starts appearing on Today, and the
  promise that doing it late moves the next one instead of stacking a miss. A new rhythm is
  due **one full cadence out** rather than immediately, so it doesn't arrive already
  overdue, and the warning runway sizes itself to the cadence instead of always starting at
  a fortnight. Off by default — turn **Rhythms** on in Settings → Modules. Everything ships
  on web, kiosk, iPhone and iPad — the regrouped register, the new Today card, and making
  one by **saying it as a sentence**: *🌬 Air filter, every 3 months, counted when I mark
  it done, on Kevin*, with a card underneath naming the two dates that are the whole
  promise — when the first one lands, and when it starts asking. Both are the dates you
  will actually get rather than the ones you typed, so a weekly rhythm asked for a
  fortnight's notice says plainly that it is keeping three days. A new rhythm now starts
  one full cadence out instead of due today, so nothing you create arrives already
  overdue. And when something is asking and today isn't the day, **push it out a week** —
  in the row's ⋯ menu everywhere, and on a swipe on the phone. It moves the clock without
  claiming you did the thing, and it buys a full week of quiet even from something already
  late; doing it for real still restarts the count from the day you actually did it.
- **Write a new recipe without leaving the meal you're planning.** Filling a night on
  the weekly or monthly plan opens your recipe list — and if what you wanted to cook
  isn't in it yet, that used to be a dead end: back out of the planner, go to Recipes,
  write it, then find your way back to the same night. The picker now has a **New
  recipe** button of its own. Write it there and it goes straight into the slot you
  opened, with the plan behind it untouched. On the web and on iPhone/iPad.

### Changed

- **Tick ingredients off as you cook them.** Cook mode listed a step's ingredients,
  and the full list behind the **All ingredients** button, but they were only ever
  something to read — easy to lose your place in halfway through a recipe with flour on
  your hands. Every ingredient is now a checkbox: tap it as it goes in and it's struck
  through. A step's ingredient and its row in the full list are the same thing, so
  ticking either ticks both, and the list keeps a running "3 of 11" count of what you've
  gathered. Ticks stay put as you move between steps, and on a meal with several dishes
  each dish keeps its own. Starting a recipe fresh starts with a clean list.

- **Opening the web app downloads about a third of what it used to.** Waffled handed
  your browser the entire app up front — every screen, the barcode scanner, the sync
  engine — before it could paint anything: about 510 KB of compressed code even if all
  you wanted was the Today board, which is felt most on a phone joining over patchy wifi
  or a hub reached from outside the house. Now each screen is fetched the moment you
  first open it, and the two heavyweights load only when they're genuinely needed — the
  barcode scanner when you tap **Scan** in the pantry, the live-sync engine in the
  background once the app is already on screen. A first load is down to about 175 KB.
  Nothing about how the app behaves changes: screens you've visited stay instant, the
  kiosk still caches everything for offline use (now including screens nobody has opened
  yet), and a screen that can't be fetched says so and leaves the rest of the app usable
  instead of blanking the display.

### Fixed

- **A monthly rhythm anchored at the end of a month stays at the end of the month.** One
  starting on the 31st drifted to the 28th after its first February and stayed there for
  good — so "the last day of the month" quietly became "the 28th", and nothing said so.
- **A skipped period no longer claims to be on the calendar.** Skipping exists to send one
  period quiet *without* inventing an entry for something that isn't going to happen — and
  the row then reported it as booked anyway, which was the one thing the choice was made to
  avoid saying. A skipped period now reads **Skipped**, and only a real booking reads
  **Booked**. Web, kiosk, iPhone and iPad.
- **A cancelled instance of a self-booking rhythm brings the period back.** Cancelling one
  occurrence of an automatic series left the rhythm insisting the period was still handled,
  with nothing on the calendar to show for it, and it never resurfaced to be rebooked. It
  now goes back to asking — while still knowing the series itself is fine, so it offers the
  ordinary **Book a time** rather than proposing to rebuild the whole recurrence.
- **A rhythm action that fails now says so.** Skipping, completing, pausing, pushing out or
  retiring against a server that refused the change left the row exactly as it was and said
  nothing, which is indistinguishable from a tap that missed — so the natural response was
  to press it again. Each now reports that it didn't go through.
- **The Rhythms card is visible on the wall iPad.** It had been added under the pantry, in
  a column that was already three cards deep — and the dashboard is a fixed height, so the
  fourth card wasn't squeezed to fit, it was cut off the bottom with no way to scroll to
  it. It now sits with the chores, above the grocery list that gives up the room.
- **A booked rhythm says when it's booked for** — "Booked · Aug 19, 6:00 PM" rather than
  just "Booked", which left you opening the calendar to find out. An all-day booking gives
  its date and no invented time.
- **You can see how often something really happens.** Editing a rhythm you mark done shows
  what it has kept — "Done 6 times · about every 123 days, against every 3 months" — so a
  cadence that doesn't match reality says so instead of quietly drifting.
- **On iPhone and iPad you can pick the day an automatic booking lands on** — the weekday
  chips, "the last Saturday of the month", and a box for writing the repeat rule yourself.
  Before, the day came from the start date, so a rhythm you wanted on Wednesdays had to
  begin on a Wednesday.
- **"Push it out a week" only appears when something is actually asking.** On anything
  repeating fortnightly or sooner it used to be offered permanently, including the moment
  after you'd just done it.
- **A rhythm that repeats on a schedule keeps its cadence.** Changing it would have
  re-read every period you'd already skipped or booked, so it's now fixed once the rhythm
  exists — retire it and make a new one. Rhythms you mark done are unaffected.
- **A future update to Waffled can't blank the rhythms screen on an older phone.** One
  unfamiliar value used to empty the whole list and report it as a connection problem.
- **A rhythm is no longer called late just because you looked further ahead.** The weekly
  planner asks a week out, and everything due inside that week came back marked late — sorted
  to the top and shown in red. Lateness is now measured against the actual moment, and the
  runway that decides when something first appears is worked out in the household's own
  timezone rather than UTC, which had been hiding some rhythms for their whole first day.
- **A repeat deleted with "this and all following" stops being treated as still running.**
  The rhythm went on saying its series was on the calendar when nothing was left of it, so it
  kept offering to fill in single dates instead of offering to put the series back — and never
  did put it back. Relatedly, a repeat rule that stops on its own (after N times, or on a set
  date) is now refused when you set it: a rhythm runs for as long as it's active, and you stop
  it by pausing or retiring it.
- **Booking a rhythm for a time outside its period is refused, instead of quietly doing
  nothing.** It used to put a real event on your calendar and leave the card still asking, with
  nothing to explain why.
- **Skipping now has to name a real period.** A skip aimed at a date that wasn't the start of
  one reported success and silenced nothing.
- **Two people marking the same thing done on the same day no longer overwrite each other.**
  The two taps still fold into one entry, but it stays credited to whoever actually did it —
  and a tap from the wall display no longer erases the name entirely.
- **The Today rhythms card no longer disappears when the connection wobbles.** Marking
  something done during a blip removed the whole card; it now keeps showing what it had and
  says so.
- **A rhythm that hasn't started yet says when it begins**, instead of claiming nothing is on
  the calendar — which was wrong for one that had already booked itself.
- **On iPhone and iPad, a countdown updates when its rhythm does.** Marking something done left
  the countdown beside it counting to the old date until you refreshed.
- **Clearer errors instead of failures.** A few settings — the runway, the start date, and the
  dates behind the Today card — could fail in a way that just broke, rather than explaining what
  was wrong.
- **Logging a rhythm "on another day" works in the morning.** Choosing today — which is
  what the button opens on — was refused until midday, and the row could only say the tap
  didn't go through, so trying again failed the same way. Backdating to an earlier day
  worked, which made it look arbitrary rather than broken.
- **The booking sheet no longer says a period has closed when it hasn't.** A display or
  phone whose clock is a day ahead of the household's could be told the window had shut
  while the button beside it was still live and the booking would still have counted.
- **One unusual repeat setting could stop the whole household's rhythms loading.** A cadence
  mixing months and days — the sort nothing in the app offers, but the API accepted — could
  describe a cycle that steps backwards, which left the list building forever rather than
  answering. Enough of them could tie up a self-hosted server for everyone on it. Such a
  cadence is now refused when it's set, with an explanation, and so is one shorter than a
  day (periods are whole days, so several would land on the same one).
- **Booking a rhythm says which days actually count.** The date picker was already limited
  to the period, but it never said so, and it opens on the month holding today — so on the
  last day of a weekly period the six other days you could have picked sat in the previous
  month, out of sight. It now names the window, and says plainly when today is the last day
  the period will take.
- **Pull-to-refresh on Today refreshes the whole screen on iPhone**, and the wall iPad can
  refresh its cards at all. Countdowns, pantry, Family Night, Lists and Rhythms all read
  from the server rather than the offline copy, and were quietly holding whatever they had
  loaded when the app started.
- **The month view can add an event again.** On a day that already had something on it,
  there was no way to create a second one: the grid's cells only select a day, and the
  "＋" in the day panel beside them had been invisible since 0.13.1 — the tap-to-add empty
  state it fell back to only appears on a day with nothing on it. Both routes are back.
- **"Week starts on Monday" now actually starts your week on Monday.** The setting
  quietly did nothing you could see: it cut the grocery list's weeks behind the scenes,
  but every grid in the app was hard-coded to Sunday, so you'd change it and watch
  nothing happen. Now it moves all of them — the meal planner's weekly and monthly
  grids and the "Plan my week / Plan my month" review, the calendar's month and week
  views (down to the agenda's mini-month and its "whose week is busy" summary), the
  "This week / Next week" pickers you get when scheduling straight from a recipe or a
  saved meal, and the goal heatmaps — on the web and on iPhone/iPad. That also closes a
  quieter problem: a
  Sunday-cut week in a Monday household spanned two of the household's grocery weeks,
  so planning it only ever built the shopping for one of them.

- **Adding a note to a goal entry no longer moves it to another day.** Tapping an
  entry in a goal's recent activity and writing a note did save the note — but it also
  quietly re-dated the entry, because the edit box read the day off the raw timestamp
  in UTC instead of your household's own day. Log something in the evening and the box
  showed tomorrow; saving pushed the entry onto tomorrow with it. The note was written
  to an entry that had left the day you were looking at, so nothing appeared to change.
  The edit box now shows and keeps the day the entry actually belongs to, and won't
  let you date an entry into the future. Fixed on the web and on iPhone/iPad.

- **A goal's deadline is the day you picked.** Goals showed their deadline a day early
  for anyone living behind UTC — a goal due Sep 30 read "by Sep 29" on the goals list
  and the goal page — and on iPhone/iPad the deadline picker opened on that same wrong
  day, so nudging it back to the day you meant saved a day *later* than you wanted. The
  cause sat under all of it: a deadline is a plain calendar day, but the server was
  handing it out as a precise moment in time, which every screen then re-read in its own
  timezone. Editing a goal on the web also left the deadline box empty for the same
  reason; it now shows the deadline that's set. Fixed on the web and on iPhone/iPad.

- **Days no longer drift by a day on servers outside UTC.** Waffled stores plain
  calendar days — a birthday, a goal's deadline, the night a meal is planned for — but
  it was handing them to your screens as precise moments in time, pinned to the
  server's own timezone. Anywhere those two disagreed, the day could land on the one
  before: the grocery list's dinner rail could name the wrong weekday, and a birthday
  could read a day early. Birthdays were also arriving in two different forms
  depending on which screen asked. A day is now a day everywhere it's sent.

- **A kiosk's offline copy now follows the version you upgraded to.** The wall display
  keeps its own copy of the app so a dropped connection doesn't blank the screen, but it
  only ever refreshed that copy when Waffled's offline component itself changed — which
  a release didn't do. Upgrade the server and the display would keep hoarding the files
  from whatever version it first saw, so anything it hadn't already opened could be
  missing next time the wifi went down. Each build now carries its own stamp (the release
  version plus a fingerprint of the files in it), so a display notices an upgrade, fetches
  the new copy, and clears out the old one instead of piling up a copy of every version
  it has ever run.

- **A kiosk behind a CORS-configured reverse proxy can actually use its offline copy.**
  The display saved every file it needed, then declined to use any of them: it filed
  them under a slightly different label than the browser asked for, so a wall tablet
  that lost its network showed a blank screen while holding a complete copy of the app.
  Whether it happened at all came down to a header your reverse proxy may or may not
  send, so the same Waffled could work offline on one setup and not another. The
  display now looks its files up by address alone.

## [0.13.1] - 2026-08-19

### Added

- **Your grocery list now knows what's in your pantry.** Until now the two barely spoke:
  the shopping list only knew about *pantry staples* — the standing "we always keep salt
  and oil around" name list — and had no idea what was actually on your shelves. Now any
  grocery row matching something in your pantry carries a 🥫 badge naming what it found
  and how much of it ("Chicken breast: 3"), and the recipe **Add to grocery** picker starts
  those ingredients **unchecked**, telling you how many it unchecked so nothing happens
  behind your back. Matched rows stay **on** the list on purpose: Waffled matches names,
  not amounts, so it can tell you own eggs but not whether your one egg covers the dozen a
  recipe wants — an extra item in the cart beats a second trip. Which is also why the badge
  shows what's on the shelf instead of a verdict; you're the one standing in front of it.
  Staples are unchanged and still start checked. Requires the Pantry module, and works
  everywhere — web, kiosk, iPhone and iPad, including the iPad kiosk's Today grocery card,
  so the shelf you're standing at is the one the wall screen already knows about.
- **Pin a list to Today.** A new **Lists** card puts one of your custom lists — the
  hardware run, the packing list, whatever's live this week — right on the Today board,
  with tap-to-tick-off. Pick which list from the card itself, the same way the Goals
  card pins a goal; the choice is remembered **per device**, so the kitchen display and
  your phone can each keep a different list up. The auto-built grocery list keeps its
  own card and isn't offered here. Web/kiosk and iPhone; add or remove it in Customize.
- **A People view on the calendar — one column per person.** A new **People** view sits
  beside Month/Week/Day/Agenda and splits a single day into a column for each family
  member, so you can see at a glance who is where without reading everyone's events as one
  jumbled list. An event appears in its owner's column **and** in the column of everyone
  else on it, so the family dinner shows up in three columns rather than hiding under one
  name; anything with nobody attached collects in a leading **Everyone** column. The
  columns work exactly like the days in Week view — same time grid, same all-day row — and
  they're on the web/kiosk and iPad. (Not on iPhone: a phone screen splits into columns too
  narrow to read a title in — filter the calendar to one person there instead.)
- **Recently viewed recipes.** The recipe library now opens with a strip of what you
  just had open, so getting back to last night's dinner is one tap instead of a search.
  It's **your own** history by default — two people sharing a kitchen browse for
  different reasons — with an **Everyone** switch for the household's combined history
  when the question is "what were we cooking last week?". Deleted recipes drop out of
  it, and a recipe you open fifty times stays one entry rather than flooding the strip.
- **Copy any list as a Markdown checklist.** Alongside the existing share, lists now offer
  **Copy as Markdown** — the same items, written as `- [ ]` tick boxes under `##` section
  headings, so pasting into Notes, Obsidian, a GitHub issue, or anywhere else that speaks
  Markdown gives you a working checklist instead of flat text. It carries exactly what the
  plain share does (unchecked items only, in the board's walking order, with store and
  assignee notes), and the QR handoff is unchanged. On the web it's a button in the Share
  list dialog; on iPhone/iPad it's in the list's ⋯ menu, and behind the share icon on the
  grocery board.
- **Pick any color for a person, not just the eight presets.** The color row in the member
  editor (and in My Profile, and the new family color) now ends with a ninth "custom"
  swatch that opens your device's color picker, so everyone can have exactly the shade
  they want. The server only accepts full `#RRGGBB` hex values for a new color — a member
  still holding an older, odder value keeps it, so they can always be saved. On the web
  that's the member editor and My Profile; on iPhone/iPad it's the member editor, and
  **Settings → Households** now lets you pick your own color even if you're not an admin.
- **A color of your own for whole-family events.** Events that involve every member of the
  household now paint in a household-level **family color** instead of borrowing whichever
  person happened to own the event — so the calendar reads at a glance: everyone, some of
  us, one person, or nobody yet. Set it in **Settings → Family & People → Family color**;
  it starts as a warm orange. Works on web, iPhone and iPad, on every calendar surface and
  the Today dashboard.
- **A watchdog that keeps live sync honest — and a calendar that can no longer go
  blank.** The web app now supervises its own offline sync engine. If it ever goes quiet
  — online, signed in, but not actually syncing for three minutes — Waffled restarts it
  by itself: first a quick reconnect, then a full rebuild, then, as a last resort and only
  once, wiping this browser's local copy and re-downloading it from the server — never
  while unsent changes might still be waiting to upload. Retries back off from two minutes
  up to sixteen, so a server that is down for a while heals on its own without being
  hammered, and without ever wiping your local copy more than once on the way. An engine
  that crashes on startup is retried too, instead of staying dead. Crucially, the
  calendar stops trusting a local copy that is stalled or incomplete and reads straight
  from the server instead, so a stuck sync engine can never show you an empty day that
  isn't empty. A quiet strip appears while that is happening, and Settings → System
  Health gains a **Live Sync (this browser)** card that tells the truth about what the
  engine is doing — starting up, live, stalled, or failed with the actual error — plus
  buttons to restart sync or reset the local copy yourself.

- **Make a new pantry section while you're putting the shopping away.** The "Where" picker
  in both the add-by-hand and barcode-scan sheets now ends with a **＋ New** option: name
  the place ("Garage shelf", "Chest freezer") and the item files there straight away. The
  new section joins the household's pantry list, so it shows up in the sidebar and on
  everyone else's devices too — no trip to Settings mid-unpack. Web, iPhone and iPad.
- **Half a bag is now a real amount when you scan.** On iPhone and iPad the scan sheet's
  amount is typeable instead of a whole-numbers-only stepper, with one-tap **¼ ½ ¾**
  shortcuts, so an opened bag of flour or a part-used block of cheese goes in as what it
  actually is. Amounts add up correctly across re-scans (½ + ¼ = ¾) and no longer come
  back as a wall of decimal digits.
- **A scan now tells you who in the house can't eat it.** When a barcode matches a product
  database, the confirm sheet on iPhone/iPad shows the full allergen list with anything
  your household avoids ringed in red, a "may contain" row for traces, and a plain warning
  naming the people affected — "Contains Dairy — affects Elaine." (The web scanner already
  did this.)

### Changed

- **Quick "log time" buttons now start at 20 minutes.** The goal time chips are **20m ·
  30m · 1 hr · 1.5 hr** — the 2-hour button is gone, since a block that long is easier to
  type than a twenty-minute session was to tap out. Web, iPhone and iPad.
- **Calendar events are now solid blocks of color.** Event chips across the month, week,
  day and agenda views fill with the person's color instead of the old pale tint, which
  reads far better from across the kitchen. **This changes how every existing household's
  calendar looks after upgrading** — if you preferred the softer look, switch
  **Settings → Family & People → Event style** back to *Tinted*. Titles on a solid chip
  are drawn in black or white — whichever stays readable on that person's color — so the
  lighter colors (gold, teal) and any pale custom hex you pick are legible in both light
  and dark mode. Tinted is also theme-aware now, so it stays legible in dark mode.
  **Settings → Family & People → Event style** back to *Tinted*. Tinted is also
  theme-aware now, so it stays legible in dark mode. The setting belongs to the household,
  so the web, the wall tablet and everyone's phone all follow it.

### Fixed

- **Shopping that went missing from an old "Plan the month" comes back.** The month-plan
  bug above didn't just fail to build your list — it filed rows under a date that isn't the
  start of any week, and once the list learned to read only real weeks those rows became
  unreachable: invisible on every week, and untouched by every refresh. Anything you'd
  explicitly added from a recipe is now moved onto the week it actually belongs to, so it
  reappears where you'd expect it. If that week already had the same item, the two are
  merged into the one you can see rather than left as a confusing double entry (its
  quantity is kept as-is — we'd rather show you a number you can check than invent one).
  The leftover meal-plan rows are simply cleared out: those are rebuilt from your plan
  every time a week is refreshed, so there was nothing in them to keep. Nothing you could
  see is changed, and one-time — it runs itself on upgrade.
- **"Plan my month" now builds the whole month's grocery list, not one week of it.**
  Applying a month plan asked for a single grocery rebuild, and a rebuild only ever covers
  one week — so every week after the first was left unbuilt. Worse, the request was keyed
  to the 1st of the month, which usually isn't the day your week starts, so even the first
  week's items were filed under a date the grocery board never looks at and the list came
  back empty. Applying a month now rebuilds each week it touches, including weeks you
  *cleared* nights from so that shopping comes back off the list, and any date you hand the
  grocery list is understood as the week containing it. Fixed on the web, on iPhone and on
  iPad. If you hit this, nothing was lost — opening a week always rebuilt it — it just never
  happened up front. And if part of an apply doesn't land — a night that won't save, or a
  week whose list won't rebuild — the planner now says so and stays open instead of closing
  as though everything worked; the rest of the month still goes through.
- **"Plan my week & build list" builds the right week on iPhone and iPad.** If your
  household starts its week on Monday but your phone's region starts it on Sunday, the
  planner's grid and the grocery list disagreed about which week you were looking at, and
  the list that got built was the week *before* the one you'd just planned. Both now follow
  your household's setting, and a plan that straddles two of those weeks builds both. The
  app also remembers which day your week starts on between launches, instead of assuming
  Sunday until it next hears from the server — planning something in the first seconds
  after opening the app used to be enough to get the wrong week, and until the setting has
  actually arrived Waffled now covers both possibilities rather than guessing one.
- **The grocery list's week arrows land on the right week on iPhone and iPad.** In a
  household whose week starts on Monday, viewed on a phone whose region starts it on
  Sunday, tapping **›** showed the week you were already on and **‹** skipped back two —
  leaving one week you simply couldn't reach. The arrows now step from the week the server
  actually returned, and the heading names that same week.
- **The "Add to grocery list" menu waits for the recipe to load.** Opening a recipe and
  going straight for that menu item could bring up the picker before the ingredients
  arrived, leaving you with an empty sheet and nothing to add. It's now greyed until
  there's something to pick.
- **Your pantry stopped claiming you have things you don't.** Two habits of real
  ingredient names were quietly fooling it. Meal-kit recipes write "Cream cheese —
  contains milk", and Waffled read that whole phrase as the name, so a carton of milk
  counted as cream cheese, a jar of mayo as eggs, and pasta as flour — the "contains …"
  note says what's *in* something, not what it *is*, and is now ignored. Separately, a
  general name would land on a more specific item that's a different food entirely: one
  jar of peanut butter satisfied *butter* across roughly fifteen recipes, and evaporated
  milk passed for milk. Words that change what a food **is** — peanut, almond, coconut,
  oat, soy, evaporated, condensed and a few more — no longer count as a match, while words
  that merely narrow it still do, so *frozen peas* still answers *peas* and *chicken
  breast* still answers *chicken*. And a shelf item named for one of those words alone no
  longer stands in for the thing made from it — a bag of *coconut* is not *coconut milk*,
  and *soy* is not *soy sauce* — which matters most in the **Add to grocery** picker, where
  a wrong match doesn't just show the wrong badge, it quietly leaves the ingredient off
  your list. All of this lands everywhere matching happens: the grocery list's 🥫 badges,
  the "have 3 of 5" count on a recipe, and **Cook from your pantry**, which had been rating
  meal-kit recipes as more cookable than they are.
- **The pantry badge introduces itself to a screen reader.** The 🥫 is decoration, so when
  the badge showed only an amount it arrived as a bare "2 cups" right next to the row's own
  quantity — two numbers with nothing saying which one was the shelf. It now reads "In
  pantry: 2 cups".
- **The pantry badge names the closest thing on your shelf.** When a grocery row matched
  several pantry items, which one got named came down to the order they happened to be
  stored in — so the same list could credit one item today and another tomorrow. The best
  match now wins: an item with exactly that name first, then the one with the fewest extra
  words.
- **A new pantry section that already existed under a different capitalisation no longer
  loses the item.** Typing "garage shelf" when the household already had a "Garage shelf"
  filed the item under the new spelling, which matched no section and dropped it into the
  **Other** bucket with nothing to explain why. It now goes to the section you already
  have.

- **A scan keeps the amount you typed.** Answering the scan sheet's amount with something
  it can't count — "half a bag" for flour you measure by eye — replaced it with "1". What
  you wrote is now kept. (A blank amount still means one of the thing, and counting up a
  free-text amount on a later scan still starts from zero — there's no number to add to.)

- **The Edit button on a pantry item is reachable again on iPhone.** The item's detail
  screen let its last row slide under the bottom tab bar, so no amount of scrolling
  brought **Edit** into reach and an item could only be changed from the web. The screen
  now leaves room for the bar, the way every other screen in the app does.

- **Confirming a calendar event's progress now counts it on the day it happened.** When
  you answer "did this happen?" for an event linked to a goal, the entry landed on
  **today** — so catching up on Thursday put Monday's run on Thursday, breaking streaks
  and putting the wrong day on the goal's calendar. It's now dated to the event itself,
  for both amount-based goals and checklist steps.

- **Fractions in a recipe's quantity column no longer disappear.** Typing an amount the
  way recipes are actually written — `1/2`, `1 1/2`, `½` — saved the ingredient with **no
  quantity at all**, silently, on the web recipe editor. Those amounts are now understood
  and stored, and they come back out the way you wrote them: eighths, fifths and sixths
  read as `⅛`, `⅕` and `⅙` on the recipe page and the grocery picker instead of rounded
  decimals like `0.13`, and re-opening the editor shows `⅓` rather than
  `0.3333333333333333`. So "1½ cups flour" stays "1½ cups flour". Amounts already lost to
  this will need re-typing once.
- **A recipe that fails to save or delete now says so.** If a save didn't go through, the
  button simply came back and nothing else happened — indistinguishable from a successful
  save, so it was easy to walk away and lose the recipe. A failed delete was the same: the
  confirmation closed and the recipe looked gone. The editor now shows what went wrong and
  leaves the recipe on screen so you can try again.
- **Your personal notes stay yours.** Editing a recipe on the web copied your own notes
  into the recipe's source notes, so the recipe page ended up showing the same note twice.
  The editor now has separate **Recipe notes** and **Your notes** boxes, each saved to its
  own place.
- **The tablet stops showing "Offline."** Waffled used to hand every device the same
  fixed sync address, which out of the box was `localhost` — right on the server itself,
  and wrong on a kiosk tablet or a phone, where "localhost" means *that device*. Sync
  quietly never connected: no live updates between rooms, no offline cache, a permanent
  Offline banner. Each device is now told to sync at whatever address it used to reach the
  server, so it works everywhere at once — and keeps working when your router hands the
  machine a new IP. If you've set `POWERSYNC_PUBLIC_URL` by hand it is still honoured, for
  servers that publish sync on their own hostname; on a home network you can now leave it
  empty. **Existing installs are fixed on the next `./waffled up` or `./waffled upgrade`**,
  which clears the old pinned address for you — but only when it's the one Waffled itself
  generated (a plain-HTTP `localhost` or LAN-IP address on the sync port). A sync hostname
  you chose is left exactly as you set it, and setting `POWERSYNC_PUBLIC_URL=off` now tells
  Waffled you run the API without PowerSync at all, so devices stay on the plain API
  instead of retrying a sync server that isn't there.
- **An event can no longer end before it starts.** A backwards start/end time — from the
  calendar editor, a quick-add, or an edit made offline — used to be saved as-is and then
  render as a negative-length block that sorted oddly on the agenda and was rejected on the
  way out to Google. It's now refused wherever the edit comes from, including when you
  change only the end time and leave the start alone.

## [0.13.0] - 2026-08-12

### Added

- **Two-way Outlook / Microsoft 365 calendar sync, right beside Google.** Connect an
  Outlook or Microsoft 365 account in Settings → Calendars — on the web, iPhone or iPad —
  and it syncs both ways on the
  same engine and the same schedule as Google — pick which calendars sync, who each one
  belongs to, and which is the write-target for events Waffled creates. A household can mix
  Google and Microsoft accounts freely, and each connected account shows which provider it
  came from. You're only offered the providers your server is actually set up for. Needs a
  free Azure app registration; see the new
  [Outlook / Microsoft 365](https://waffled.app/docs/administration/outlook-calendar/) guide.
- **Subscribe to any published calendar link (ICS feeds).** Paste a school schedule, a
  sports-team calendar, or a work calendar published from Outlook into Settings → Calendars
  and its events show up on the family calendar — no sign-in, no OAuth setup, nothing to
  approve. This is the plan B when a workplace won't approve calendar access. Feeds refresh
  every 15 minutes (with a per-feed Sync button), can be mapped to a person for colour, and
  can be marked private — and you can manage all of that from the web, iPhone or iPad. A
  feed that stops working says so, instead of just going quietly stale. Their events are
  **read-only everywhere**: a feed mirrors someone else's calendar, so rather than accept an
  edit and silently undo it at the next refresh, Waffled hides Edit and Delete, tells you
  where the event came from, and refuses the change however it arrives — including from
  quick-add or an edit made offline.
- **Share any list to a phone.** **Share list** turns whatever's still unchecked into a
  clean text list and hands it over — from the grocery board's top bar, or a custom list's
  **⋯** menu, on every surface. Items are grouped the way you read them — by aisle in
  walking order on the grocery board, by section on a custom list, and as a plain list when
  there are no sections — with quantities, plus the **store** and **who it's for** when
  you've set them, so a run split across two shops still makes sense.
  On the web and the kiosk you can also point a phone camera at a **QR code** that encodes
  the list *itself* rather than a link, so whoever is going shopping needs no app, no
  account and no sign-in; a list too long to fit in a code a camera can actually read says
  so and points you at Copy or Share, rather than showing a QR that can't be scanned.
  On iPhone and iPad it opens the system share sheet instead — the QR is there to get a
  list onto a phone, and you're already holding one.
- **Build one meal out of several recipes.** Dinner is rarely a single dish, but the
  planner only ever let you plan one recipe a night. The new **Meal Builder** lets you
  put a whole meal together: name it, drag recipes in from your library under Main,
  Sides and Dessert, set how many it serves, and pick who's cooking each dish. From
  there you can schedule it to a night — it fills that slot and goes on the calendar as
  one meal — or just add its shopping to the grocery list without committing to a night.
  Keep it in your library and it becomes reusable: saved meals sit alongside recipes in
  the recipe library with their own 🍽️ Meals filter, search finds them by the meal's
  name *or* any dish in it, and dropping one onto a new plate brings its dishes in.
  Works on web, iPhone and iPad — on the phone and tablet you tap **＋ Add a side** to
  pick from the same library, a new meal opens with the keyboard already on its name,
  and once a dish is on the plate you can press and hold it to drag it under another
  heading (an empty role shows a slot to aim at). Wherever a planned dinner is shown — the week
  grid, the month grid, tonight's card, the grocery list — tapping a meal opens the
  meal, and dragging one to another night takes its dishes with it.
- **Cook a whole meal, dish by dish.** Cook mode now takes a meal as well as a single
  recipe: it tabs across every dish on the plate, and timers you start keep running when
  you move between them, so the rice doesn't quietly overcook while you're reading the
  chicken steps. Each dish also remembers its own place, so switching back doesn't lose
  where you were, and a timer that goes off tells you which dish it belongs to. Jumping
  to a timer's step offers a **"Back to step 6"** pill (iPhone/iPad) that puts you back
  exactly where it pulled you from — it stays until you use it or dismiss it, because a
  timer going off is precisely when you get distracted. Open it from the meal itself, or
  straight from tonight's card. Web, iPhone and iPad.
- **See *which* ingredients you still need, not just how many.** "7 to buy" was a number
  you couldn't act on — the recipe screen said it and couldn't tell you what the 7 were.
  Now it opens into the actual ingredient names, on the recipe screen and on every dish
  in a meal. With the Pantry module on, these are specifically the ones your pantry
  *doesn't* already cover. Web, iPhone and iPad.
- **A meal shops as one thing.** A meal's ingredients group under the meal's name in the
  grocery list's By-meal view — an unscheduled one is badged as such — with a dot on each
  row in the meal's colour so you can see at a glance which night an item is for. An item
  wanted by two meals is still one row with one checkbox. A meal added to the list without
  being scheduled can be taken back off it again, and anything the week's actual plan
  still needs stays put. Web, iPhone and iPad.

- **Choose which recipe ingredients go on the grocery list.** "Add to grocery" now opens
  a picker so you can add everything or just the items you actually need, instead of always
  dumping the whole recipe onto the list. Everything starts checked — pantry staples are
  flagged as "likely on hand" so you can uncheck them, rather than being left out on your
  behalf. Works on web and iOS.
- **Assign a store to grocery items and shop by store.** Tag an item with where you'll buy
  it (Costco, Walmart, the corner market) and flip the grocery board to a **By store** view
  that groups the list by shop. The store box is a quick-select over the stores you've used
  before, so "Costco" typed once comes back as a tap and never splits into "costco".
- **Lists now refresh across devices on their own.** When another family member checks
  something off on their phone, the list you're looking at updates without a manual reload —
  it refreshes when you return to the app and quietly re-checks every ~20 seconds while a
  list is open. (It's a poll, not instant push, so give it a few seconds.)
- **The goal Log sheet now suggests what you actually do.** The "What did you do?"
  chips are no longer a fixed list of six — each goal offers up the notes you've logged
  against it before, most-used first, so a goal you keep marking "family walk" or "lunch
  outside" starts offering those with one tap. Suggestions are per person (the notes where
  that family member took part, not just whoever tapped Log), and until a goal has enough
  history of its own the familiar defaults fill in the rest.

- **Waffled-Bite device: the sound machine actually makes sound.** Picking white noise,
  ocean, rain, a box fan or a heartbeat now plays it through the device's own speaker,
  from either the device's Sounds tile or a parent's control panel, with a live volume
  slider. Sounds fade in and out instead of clicking on, and the amplifier is powered
  down between them, so there's no pop at lights-out. Every sound is generated on the
  device from scratch rather than streamed — so it keeps playing through a Wi-Fi drop or
  an overnight reboot of your home server, and a kid's room never goes suddenly silent.
  Plug the small speaker that came with your board into the socket marked `SPK`. Forest and
  lullaby show as "(soon)" and can't be picked yet — they need real recordings.

- **Waffled-Bite device: the sleep timer actually stops the sound.** Picking 15m, 30m, 1h
  or 2h under the sound machine has been savable for a while without the device ever acting
  on it — the sound just played until somebody switched it off. Now it fades out when the
  time is up, and the parent panel updates to match, so the app never reads "On" over a
  silent speaker. The countdown restarts whenever the sound machine is switched on again,
  a different sound is picked, or the timer length is changed — so nudging the volume
  doesn't quietly buy another half hour. It keeps counting while the device is offline,
  which is the whole point: a bedtime timer has to end even if the Wi-Fi drops.

- **Waffled-Bite device: the morning alarm rings.** The alarm time and tone have been
  saveable for a while without the device ever making a sound at the appointed hour; now it
  does. Five of the six tones — sunrise chime, soft harp, gentle bells, ocean tide and
  twinkle stars — are generated on the device itself, so the alarm still goes off if your
  home server is down or the Wi-Fi has dropped. The alarm gets **its own volume**, separate
  from the sound machine's: a wake tone has to be heard through sleep, where a sound machine
  has to be ignorable. If the sound machine is playing when the alarm fires, it **fades down
  for the alarm and comes back afterwards** rather than competing with it — an alarm playing
  over white noise is one nobody wakes up to — and if the room was already quiet, it stays
  quiet afterwards. When it rings, the device shows a full-screen "Good morning" with a big
  **Stop** button, so a kid can silence it without hunting through menus; stopping it early
  brings the sound machine back just the same. It also stops by itself after twenty seconds
  if nobody taps anything. Birdsong shows as "(soon)": it's the one tone that needs a real
  recording.

- **Waffled-Bite device: set up WiFi right on the screen.** Connecting a new device to
  your home network no longer requires flashing it with hardcoded credentials — it now
  scans for nearby networks, lets you pick one and enter the password on the device's
  own keyboard, right during first-time setup. If you pick the wrong network (or move
  the device to a new one), a "Change Wi-Fi network" option on the setup screen takes
  you back to the picker — no reflash needed.
- **See at a glance if a Waffled-Bite has gone offline.** The parent control panel (web,
  iPhone, iPad) now shows a status pill right at the top — 🟢 Online, or 🔴 Offline with
  when it was last seen — the same treatment as the quiet-time and wake-light status,
  so a device that's stopped checking in doesn't go unnoticed. This isn't an instant
  heartbeat — it's based on the device's regular check-in, so it can lag up to about
  15 minutes behind reality.
- **Waffled-Bite device: a real "can't reach the server" screen.** Starting a timer,
  checking off a chore, and every other on-device action needs to reach your Waffled
  server — while it can't, those taps used to just silently do nothing. The device now
  shows a plain "Can't reach the server" screen with a Try again button, a way to change
  Wi-Fi networks, a way to change the server address directly, and a way to reach
  Settings — instead of a dead tap with no explanation. It keeps coming back to this
  screen while the device stays offline (it won't just quietly stay wherever you
  navigated to), and goes away on its own the moment the device is back online. (It
  never interrupts quiet time or a bedtime lock, and it won't pull you off the Wi-Fi
  picker or the change-address screen while you're actively using them.) A sad,
  unplugged waffle-iron mascot now sits alongside the message so it reads as
  friendly rather than like an error dialog.
- **Waffled-Bite device: no more white box around the logo/mascot, and a bigger boot
  screen.** The Waffled logo and the offline mascot used to sit on a visible white
  rectangle instead of blending into the app's cream background — now transparent
  everywhere they appear (onboarding, the Wi-Fi "Connecting…" screen, the home
  screen's clock corner, and the offline screen). The very first boot screen (shown
  while the device connects to Wi-Fi) also got the same bigger-everything treatment
  as the rest of the app — a much bigger logo and bigger "Waffled"/"Connecting…" text.

### Changed

- **Waffled-Bite device: home + grown-up-controls screen polish.** The "Hi, {name}!"
  greeting now renders in the same warm serif (Newsreader) used across the rest of
  Waffled instead of a generic sans font, the greeting card and routine tiles now have
  soft drop shadows for a bit of depth, and a fully-completed routine
  (Morning/Afternoon/Evening/Chores) now shows a small green checkmark badge
  overlapping its count pill instead of a checkmark crammed into the pill's text. The
  Morning/Afternoon/Evening/Chores tiles, the Sounds/Nightlight/Set-a-timer/Bedtime
  grown-up controls, the settings gear, and the stars badges now show real icons
  (sun/sun-high/moon/broom/sound/timer/bed/gear/star) instead of text placeholders, the
  routine tile colors match the design mock's exact values, and the home screen's
  subtitle now reads "Let's have a great morning/afternoon/evening" instead of a
  hardcoded "day". The Waffled logo now appears on the setup screen and the
  Wi-Fi "Connecting…" screen.
- **Waffled-Bite device: quiet-time and grown-up-controls screens match the updated
  design mock.** Quiet time switches from a single centered column to a split
  layout — a gold crescent moon, the "Quiet time" title in the same warm serif used
  elsewhere, and the "Stay cozy until…" line on the left, the countdown ring on the
  right. The grown-up-controls tiles are now compact and vertically centered instead
  of stretched to fill the screen's height, matching the mock's proportions.
- **Waffled-Bite device: the "Set a timer" countdown now matches quiet time's split
  layout.** The countdown ring is bigger and moved to the left, with the "Timer
  running" title and End-timer button on the right, instead of a single stacked
  column — the same split-row treatment as the quiet-time screen above, mirrored.
- **Waffled-Bite device: bigger, chunkier buttons everywhere.** Direct feedback: the
  WiFi setup, "can't reach the server," timer, pairing, and grown-up-controls screens
  all had small, adult-app-sized buttons and text that didn't match the big, fun home
  screen. Every button on those screens — Rescan, Connect, Try again, Change Wi-Fi,
  Pair, Start/End timer, the +/- steppers, Home/Back — is now noticeably bigger with
  larger text, along with the on/off switches, color swatches, and the volume/
  brightness slider's knob. The chore rows themselves (Morning/Afternoon/Evening/
  Chores) got the same treatment — a bigger checkbox and bigger title text, more
  breathing room between rows. The one thing left deliberately small: the "For a
  grown-up" chip in Settings, so it stays easy to overlook for a kid.
- **Waffled-Bite device: bigger icons and text on the home screen's routine tiles.**
  Direct follow-up: the Morning/Afternoon/Evening/Chores tiles' sun/sun-high/moon/
  broom icons and "X of Y" count pills were still their original size and looked
  small next to everything else that's gotten bigger. Icons are now noticeably
  bigger, and the tile name and count text are bigger too.
- **Waffled-Bite device: Morning/Afternoon/Evening icons moved to the center and made
  even bigger.** Direct follow-up: the sun/sun-high/moon icons used to sit in the
  tile's top-left corner next to the count pill; they're now the big centerpiece of
  each tile, front and center.
- **Waffled-Bite device: the quiet-time and timer countdown rings are much bigger.**
  Direct feedback: both rings were small and hard to read from across a room. The
  quiet-time ring is now roughly half the screen's width, the timer's ring nearly
  so, and the countdown numbers inside them are noticeably bigger too.
- **Waffled-Bite device: quiet time's title is bigger, and the timer screen's text
  is centered.** Direct follow-up: "Quiet time" now uses a bigger version of the
  app's warm serif font, "Stay cozy until…" is bigger too (though still smaller than
  the title), and on the timer screen, "Timer running" and the End-timer button are
  now centered under each other instead of looking left-aligned.
- **Waffled-Bite device: the timer screen's ring and text no longer sit at opposite
  edges.** Direct follow-up with a reference photo: the countdown ring and the
  "Timer running"/End-timer text used to be pushed to the far left and far right of
  the screen, leaving a big empty gap in the middle. They now sit together nearer
  the center, with a consistent gap between them.

### Fixed

- **Recurring chore edits can now start after a finished chore without rewriting it.**
  On web, iPhone, and iPad, a completed or awaiting-approval occurrence can be used as
  the boundary for "This and future chores." The selected historical row stays exactly
  as completed, only future pending chores change or disappear, and failed web edits
  keep the scope chooser open so they can be retried.

- **The Waffled-Bite control panel keeps itself up to date.** The panel read the device
  once when you opened it and then never again, so anything your child did on the device
  — switching the sound machine on, starting a timer — didn't show up until you reloaded,
  and a device that dropped offline could keep showing as online. It now refreshes on its
  own every few seconds while you're looking at it, on **web, iPhone and iPad**, and stops
  while the tab or app is in the background so it costs nothing when you're not watching.

- **The calendar grid now says which month you're looking at.** The app header shows
  today's date, so paging the grid forward left nothing on the grid itself saying where
  you'd landed — an empty November under a heading reading "August 11". Month, Week and Day
  views now carry their own heading above the cells, with a **Back to today** button that
  appears only once you've navigated away.
- **"On hand" on a recipe now means your pantry, on iPhone and iPad.** The "4 of 9 on
  hand" line counted ingredients marked as pantry staples — things you're assumed to
  keep around — rather than anything actually in your pantry, so a household with a
  completely empty pantry was still told it had most of the ingredients. It now uses the
  same real pantry matching the rest of the app does. With the Pantry module switched
  off it simply doesn't make the claim, instead of guessing.

- **Grocery quantities read like a recipe again.** An ingredient measured in thirds landed on
  the list as "0.6666666666666666 cup" — the number the computer kept rather than the ⅔ cup
  you'd actually write down. Quantities now show as fractions (⅔ cup, 1½ lb), including on
  lists you built before this fix, and adding two half-cups still totals one cup. Editing an
  item hands you a version you can type — the box reads "1 1/2 lb" — and typing a fraction
  that way (or as a decimal) saves it back in the tidy form.
- **The grocery item editor lines up.** Editing an item put its two rows at different widths,
  and once an item had a store the lower row could spill outside the card at some window
  sizes. Both rows now fill the card, and the store box wraps instead of squashing the aisle
  picker and the save button.
- **Recipe photos now show on iPhone and iPad.** Uploaded recipe images were falling back to
  the emoji placeholder in the detail hero and the library cards, even though the web showed
  the picture — the app wasn't resolving the stored image's address. They now render (and are
  cached for smooth scrolling).
- **You can remove a recipe's photo when editing.** The recipe editor had no way to clear an
  image — now there's a trash button next to the photo, and removing it actually deletes the
  stored photo instead of leaving it in place.
- **Change a list's emoji from inside the list.** The in-list ⋯ menu only let you rename a
  list; changing its icon meant backing out to the Lists screen. The menu now opens the full
  name-and-icon editor in place, listed simply as **Edit list** to match the editor it opens.
- **A removed recipe photo disappears from the recipe list too (iPhone/iPad).** Deleting or
  swapping a recipe's photo updated the recipe itself but left the old picture sitting on its
  card in the library grid until the library reloaded — so the list and the recipe disagreed
  about what the photo was.
- **"Add to grocery list" opens full height on iPhone.** The ingredient picker came up as a
  half sheet showing about three ingredients, so every use started by dragging it up. It now
  opens full height.
- **The iPad screensaver no longer drops over the keyboard.** If you were typing when the
  idle timer fired, the screensaver could cover a lit keyboard. It now waits while a text
  field is focused, and dismisses the keyboard if it does start.
- **Recurring event edits now keep the whole series intact.** "This and following" carries
  all-day, countdown, people, goal, and repeat settings into the new series, while changing
  the time for "All events" no longer removes earlier occurrences. Locally synced web events
  still offer the right edit scopes, "This event" is available only for changes one occurrence
  can store, and failed iPhone/iPad saves stay open with an error.

- **Countdown edits no longer disappear after a failed iPhone or iPad request.** Add and
  edit sheets now stay open with the entered details when saving or removal fails, and a
  failed quick-remove keeps the countdown visible instead of pretending the server
  accepted it. Each failure explains that you can check the connection and try again.
- **Family Night keeps its last confirmed assignments when a change fails on iPhone or
  iPad.** Picking or clearing a person used to swallow server errors and could replace the
  card with an unavailable state. The card now shows when it is saving, preserves the
  confirmed schedule, and explains that the assignment can be tried again.
- **Cook Mode timers now survive calendar-reminder cleanup on iPhone and iPad.** Turning
  off event reminders, losing an expired session, or signing out used to cancel every
  pending Waffled notification, including active kitchen timers. Cleanup now removes only
  Calendar's event and snooze reminders.
- **Stored chore photos stay visible when deletion fails on iPhone or iPad.** A failed
  single-photo or clear-all request used to remove the photos from the settings screen
  anyway, making a server or connection error look like success. The screen now keeps
  every unconfirmed photo in place and explains that you can try again.
- **Public website builds now use patched dependencies.** The documentation and
  home-site toolchains have been upgraded to versions that resolve known Astro,
  Sharp, PostCSS, and SVGO advisories.
- **Waffled-Bite device: the on-screen keyboard was covering the text field you were
  typing into.** On the setup screen, the "Server address" field was hidden entirely
  behind the keyboard once it popped up — you had no way to see what you were typing.
  The screen now shifts up just enough to keep whichever field you tapped visible
  above the keyboard, and settles back down once you're done. Fixed on the setup
  screen (confirmed) and the Wi-Fi password screen (same underlying issue, fixed
  proactively).
- **Waffled-Bite device: WiFi picker showed a stray blank box in network subtitles.**
  Each row's "Secured · Strong signal" line used a middle-dot character the device's
  font doesn't have, which rendered as an empty square instead. Now a plain hyphen.
- **Waffled-Bite device: chores that need a photo or a grown-up's OK no longer look
  broken.** Tapping any row on the Chores/Morning/Afternoon/Evening list worked, but a
  chore requiring approval silently reverted to unchecked once the server queued it for
  a parent's OK, and one requiring a photo (which the device can't capture) reverted
  with no explanation at all — both read as "tapping does nothing." Approval-required
  chores now show "Waiting on a parent's approval" instead of reverting; photo-required
  chores are hidden from the device's list entirely — completed from a parent's
  phone/web instead — with a note when a whole routine is nothing but those. A routine
  tile's "X of Y done" count and progress ring now exclude hidden photo-required
  chores too, so the numbers match what's actually shown and a routine can still
  reach "all done" once every visible chore is checked.
- **Waffled-Bite device: WiFi now connects reliably.** The device's WiFi chip could
  crash-loop unpredictably on boot. Fixed by changing how the firmware is built (the
  underlying networking software is now compiled fresh instead of using a flaky
  pre-packaged version) and disabling an overly aggressive failure-recovery setting that
  rebooted the whole device over a single transient WiFi hiccup — verified across 30+
  real-device reboots with no failures.
- **Waffled-Bite device: WiFi picker no longer shows zero networks in a new location.**
  On boot the device always retries its previously-saved home network first; if that
  network isn't in range, the radio gets stuck reporting "no network found" and refuses
  to scan — even after backing out to the picker, tapping Rescan, or a full power cycle.
  The scan just silently failed and rendered as an empty list, with no way out short of
  a reflash. The device now fully resets the WiFi radio before every scan attempt, which
  clears the stuck state, and a scan that still fails to start is retried automatically
  instead of being shown as "no networks found." Also: a network broadcast from more
  than one access point (mesh WiFi, dual-band routers) used to appear once per access
  point in the list — it now appears once, using its strongest signal. Fixed a related
  latent bug found during this work: reopening the WiFi picker (the "Change Wi-Fi
  network" option) while a previous attempt was still in flight leaked memory and left
  a background timer running against already-closed screens.
- **Waffled-Bite device: the whole screen no longer freezes every few seconds while
  offline.** If the device can't reach your Waffled server (e.g. it's paired to a
  self-hosted server that's only reachable on your home network, and the device is
  currently somewhere else), it checks in every 5 seconds — and each failed check-in
  was blocking the entire touchscreen for up to several seconds, making the whole
  device feel frozen. Once it's been offline for a couple of checks in a row, it now
  backs off to checking in every 30 seconds instead, and snaps back to normal as soon
  as it reconnects — so it stays responsive to touch even while waiting to get back
  online. A self-hosted server that's only reachable on your home network showing
  "Offline" away from home is expected; this fix is about the device staying usable
  while it waits.
- **Waffled-Bite device: "Set a timer" and "Bedtime" could white-screen and strand
  you.** Both screens were only ever filled in the first time the device successfully
  checked in with the server after opening the app — if that first check-in failed
  (e.g. the device is offline, as above), tapping into either from Settings landed on
  a completely blank screen with no back button and no way out short of a power cycle.
  Both now show right away, and fill in with real data as soon as the device is back
  online — no more blank dead end.
- **Waffled-Bite device: touchscreen input was mirrored left-right.** Most taps landed
  fine, but the on-screen keyboard's narrow, side-by-side keys made it obvious — tapping
  a key hit its mirror on the opposite side. Also added a visible way to dismiss the
  keyboard (there was none before — the only way was tapping elsewhere), and fixed the
  pairing-code field being hidden behind the keyboard once it popped up.
- **Web navigation now fits phones.** Narrow screens use a compact app header and
  accessible slide-out destination menu, while Settings replaces its long stacked
  index with a section picker and nearby sign-out action.
- **Unfinished web actions no longer look usable.** Grocery export and online-order
  buttons, list sharing, plus empty Lists and Notifications settings destinations,
  stay hidden until they have working behavior.
- **Backup limitations are now called out after startup and in `./waffled doctor`.**
  Operators are warned when uploaded media is excluded or all backup copies remain
  on the Waffled host, with a direct link to the verification guide.
- **Setup now links to the published troubleshooting guide.** The public-HTTPS
  PowerSync note no longer points at a repository file that does not exist.
- **The server survives its database connection being dropped.** If Postgres closed a
  connection the server was holding open but not actively using — a database restart, an
  operator ending an idle session, a proxy reaping the socket — the API process could exit
  instead of quietly reconnecting, taking the whole site down until Docker restarted it.
  A dropped idle connection is now logged and the next request opens a fresh one.

### Security

- **Web routing dependencies now include current security patches.** React Router
  is updated to 8.3.0, which clears the last outstanding advisory against the web
  app's production dependencies. The advisory itself (a CSRF bypass in React
  Router's experimental React Server Components paths) never affected Waffled —
  the web app uses plain client-side routing and has no server-component surface —
  but no fix was published for the 7.x line, so clearing the audit means moving to
  8.x. React and React DOM move to 19.2 alongside it, as React Router 8 requires
  them. No behaviour changes.

- **Server dependencies pick up a denial-of-service patch.** A flaw in
  `brace-expansion` — a small pattern-matching library the server pulls in
  indirectly — let a crafted pattern expand without bound until the process ran
  out of memory. Waffled never feeds user input to the affected code path, so this
  was not exploitable in practice, but the patched version is now pinned across
  the server's dependency tree. A later advisory found the first patch could be
  bypassed the same way, so the pin has been moved forward again to the release
  that closes it for good.

## [0.12.0] - 2026-07-23

### Added
- **Shop ahead — see and build next week's grocery list.** The grocery board now has a
  week switcher (‹ ›, with a "This week" reset) on both web and iOS/iPad. Each week's
  meal-derived items are their own list, so you can shop Saturday for next week's meals
  without disturbing this week's — building or checking off one week never touches
  another. Items you type in by hand (and your pantry staples) stay on a single running
  list shown on every week. Adding a recipe's ingredients off-plan now lands on the week
  you're viewing. **Refresh** rebuilds a week's items while keeping what you've checked
  off; a new **Start over** clears that week's checkmarks when you want a fresh list.
  Existing installs migrate automatically — your current grocery items move onto this
  week (honoring your first-day-of-week and timezone).
- **Share a recipe from your library.** Every recipe detail now has a **Share** action that
  compiles the recipe into Waffled's Markdown format (title, metadata, sectioned
  ingredients, numbered steps with timers, notes) and hands it to your device's share
  options — on iPhone/iPad the native share sheet with a `.md` file (Messages, Mail, Save to
  Files, …), on the web the browser share sheet, falling back to copy-to-clipboard plus a
  `.md` download. The shared file is the same format the app imports, so anyone can paste it
  straight back into their own library.
- **Waffled-Bites parent controls now on iPhone and iPad.** The control panel for a
  paired kid's companion device — quiet time, wake-light schedule, night light, sound
  machine, morning alarm, an occasional timer, and screen brightness — was web-only
  until now; it's a full port, reached the same way as web (Family → tap the kid →
  Waffled-Bite), including pairing a new device from your phone or tablet.
- **Edit list items in bulk.** Pick "Select" on any list (web and iOS), tap the items you
  want, and set their section, assignee, or priority for the whole selection — including
  moving them into a brand-new section you name on the spot. Your choices apply when you
  tap **Done** (a stray tap never changes anything), and while selecting each row shows a
  single clear checkbox so you can't accidentally check an item off.
- **Rename a list from the list itself, and the iPad list menu.** The list's ⋯ menu
  (Select items / Save as template / Delete) now also carries a **Rename** action on both
  iPhone and iPad, and the menu — previously missing from the iPad's list view — is now
  there too.
- **Collapsible list sections + a section picker that stays put.** On the web, a list's
  sections now collapse and expand from their header (iOS already did this). The add bar
  also gains a section picker that keeps your choice across a run of quick adds — and can
  create a new section on the spot — so a batch of items all land where you want (matching
  how iOS already behaves).
- **Swipe through your goal charts.** The weekly and monthly goal heatmaps on iPhone/iPad
  now page back and forth with a horizontal swipe, not just the ‹ › arrows; a past week is
  also labelled by its dates ("Week of Jul 5 – Jul 11") instead of a vague "That week".

### Changed
- **Completed list items tidy themselves away.** A list's checked-off items now clear
  automatically a day after you check them, and the Completed section has a **Clear**
  button to sweep them now. (The grocery board is deliberately untouched — its checked =
  "in the cart" state is preserved so the weekly rebuild still works.)

### Fixed
- **Adding a meal from the iOS capture bar works again.** "Chicken bowls on Friday" (or
  any dish) parsed correctly but failed with a 400 on **Add meal** — the date was sent as
  a full timestamp instead of a plain calendar day. It now saves to the right day.
- **A list's item count now shows what's left to do.** The number on the Lists rail (and
  the list header) counts only unchecked items, so it ticks down as you check things off —
  on a custom list as you finish them, and on the grocery list as you put them in the cart
  — instead of always showing the full count.
- **List sections are ordered A–Z and stay put (web).** Sections were laid out in the
  API's item order, so adding, checking, or moving an item reshuffled them (and the
  two-column layout). They're now sorted alphabetically (the no-section "Items" group
  last), so each section holds a fixed place.
- **Waffled-Bite: starting a timer now actually shows up on the device.** Previously,
  starting "Set a timer" (from the device itself or a parent remotely) only updated the
  timer screen's content in the background — nothing visibly happened until a kid
  happened to tap into it themselves. It now takes over the screen the same way quiet
  time does, while staying exitable (its Home button still works, unlike quiet time's
  on-device lock). Also, quiet-time and timer countdowns over an hour now show as
  `H:MM:SS` instead of raw minutes (e.g. `1:05:00`, not `65:00`).

## [0.11.0] - 2026-07-22

### Added
- **Waffled-Bites: pair a kid's companion device and control it from Family.** A new
  optional module (Settings → Modules) adds a "Waffled-Bite" section to each kid's profile
  page — pair a device with a short one-time code, then control it live: start/pause/end a
  quiet-time countdown, set a night light (color + brightness), a wake-up light schedule
  (per day-of-week, with a yellow "almost time" warning before it turns green), a morning
  alarm, a sound machine, and screen brightness. A device polls for changes every few
  seconds — no separate app or account needed on the device side. This release ships the
  pairing system, the parent control panel, and a code-complete on-device app (ESP32-P4 +
  LVGL) — but the on-device app has only run in a desktop simulator against the real
  backend so far, since the physical touchscreen has never been in hand for real hardware
  bring-up. So pairing still has nothing to actually connect to yet — this is **pending
  hardware validation**, not a finished, buyable device. An iOS control panel is coming
  soon as a fast-follow; web ships first.

### Changed

### Fixed

## [0.10.0] - 2026-07-22

### Added
- **The iPhone Today Goals card is now the full goal hero.** It matches the iPad: a progress
  ring, each participant's contribution bar, a **Log progress** button (log straight from
  Today), and a **"Show a different goal"** switcher that opens the grouped goal picker. The
  old My/Family scope pill is replaced by that picker (which already covers your goals, shared
  groups, and the rest). One shared card now drives both iPhone and iPad, so they stay in sync.
- **The iPad's Family Goal card now uses the grouped goal picker.** "Show a different goal"
  opens the same organized pop-over the iPhone uses — goals grouped by list (your goals,
  shared groups you're in, then the rest) with member avatars — instead of one flat list.
- **Start Cook Mode from the iPhone Today card.** Tonight's dinner card now has **View
  recipe** and **👨‍🍳 Cook Mode** buttons (matching iPad) — Cook Mode drops you straight
  into the step-by-step cook flow instead of only opening the recipe.
- **Take a recipe back off the grocery list.** A recipe you added off-plan from its page
  shows under "Unscheduled" — now you can remove it in one tap. Web: a **Remove** button on
  the by-meal section, or an **×** on the "This week's meals" Unscheduled rail; iPhone/iPad:
  an **×** on the "This week's meals" Unscheduled recap rows. Items shared with another recipe
  stay put; only this recipe's are cleared.
- **Rank list items on a 1–5 urgency scale.** Every list item has a priority from 1 (not
  urgent) through 3 (normal) up to 5 (urgent), set from the item editor on web and
  iPhone/iPad. High and Urgent items get a flag on the row so what matters most is easy to
  spot. Setting a priority no longer shuffles items around; instead the web list header has a
  **Sort: manual ⇄ By priority** toggle that, on demand, flattens the list highest-priority
  first.
- **Reorganize list items into other sections.** On web, drag an item from one section onto
  another to refile it; on iPhone/iPad, press and drag a list item across a section header to
  drop it into that section — the same native row-drag used for reordering, so swipe-to-delete
  keeps working. (The Details editor also changes an item's section.)
- **Swipe between steps in cook mode (iPhone/iPad).** Swipe left for the next step, right for
  the previous — in addition to the Back/Next buttons.
- **Edit a countdown straight from the calendar.** Tap a countdown to change it: a standalone
  countdown (the "add anything" kind) opens a small editor to rename, move its date, or remove
  it; an event-countdown opens its event, where you can rename it or untick "Show a countdown"
  to stop it. (Birthday countdowns come from a person's profile.) On web, tap it on the
  calendar; on iPhone/iPad, tap the countdown on the Today card, or in the calendar where it
  now appears as an all-day row (see below).
- **Backups can now be restore-tested without touching the live app.** Run
  `./waffled backup verify` to restore the newest database dump into a disposable Postgres
  container, fail on archive or SQL errors, confirm the Waffled schema exists, and clean up the
  test database automatically. A specific dump filename can be supplied when checking an older
  or retrieved offsite copy.

### Changed
- **Countdowns now show up on the calendar, not just the Today card.** They render like
  all-day events on their target date — on web in the day/week views (with a month-grid
  badge), and on iPhone/iPad as an all-day row in the agenda, day, and month-detail lists
  (a countdown-only day now appears in the agenda too) — so "12 days until Hawaii" is visible
  right where you're planning, and tappable to edit.
- **The goal month grid marks today.** A red ring around today's date in a goal's month
  heatmap shows where you are in the month at a glance (web + iPhone/iPad).
- **The web nav rail no longer shows a permanent "New" badge.** A "New" pill sat under the
  Waffled logo on every screen with nothing to announce; it's been removed.

### Fixed
- **Fixed an iPad crash (and a hidden field) when adding a grocery item from Today.** The
  Today grocery quick-add was a bottom-pinned field that fought the iPad keyboard — it hid
  behind the keys, and the code that tried to lift it clear could spiral into an unbounded
  relayout loop and crash the app in portrait. Tapping **Add** on the Today grocery card now
  opens a small sheet whose field the system keeps above the keyboard — always visible, no
  lift math, can't loop. Return adds the item and keeps the keyboard up for the next.
- **Goal names now read exactly as you typed them, everywhere.** A goal called
  "10 hours at the gym" appeared title-cased ("10 Hours At The Gym") on the Goals page, the
  goal detail, the name field, and the editor preview, but as-entered on a person's profile —
  the same name looked different from screen to screen. Names now render as-typed in all of
  those places (web).
- **The goal "week" chart is now the actual calendar week.** It showed a rolling last-7-days
  window ending today; it now always shows the current week Sunday–Saturday (and paging back
  steps whole calendar weeks), and each day cell shows its date (e.g. "Sun 14") so the span is
  obvious — on web and iPhone/iPad.
- **The goal "year" grid shows the whole year again.** A goal created partway through the
  year collapsed its GitHub-style square grid to just the current month; it now paints every
  day from January 1 to today, with the days before the goal started simply sitting empty
  (web + iPhone/iPad).
- **"Add anything" events now default to you.** When you type an event into the AI capture
  bar without naming anyone ("dentist Tuesday at 3"), the person picker now shows — and saves —
  the logged-in member instead of "Nobody". Naming someone ("dentist for George") still
  assigns them. Web + iPhone/iPad.
- **Adding a grocery/list item on iPhone/iPad is easier to tap.** The add-item bar now
  raises the keyboard when you tap anywhere on it — the icon and padding, not just the tiny
  text glyphs — so it's no longer a fiddly target.
- **A half-typed list item is no longer lost when you leave.** If you type an item into the
  add bar on iPhone/iPad and navigate away without hitting return, it's now saved instead of
  discarded.
- **Add a list item with full details from the composer (iPhone/iPad).** The details button
  on the add bar opens a proper **"Add item"** half-sheet — set the assignee, section, and
  priority up front, then add — seeded with whatever you'd already typed. (Replaces an
  unreliable swipe-up gesture.) The five priority pills now scroll horizontally instead of
  wrapping.
- **Countdowns on the Today page are now tappable.** Tap a countdown to jump straight to
  what it's counting down to — an event-based countdown opens that event, while a trip or
  birthday countdown opens the calendar on its day.
- **Checked-off list items now have somewhere to go.** On the web custom-list view, items
  you check off no longer linger in place — they tuck into a collapsible "Completed" section
  at the bottom (matching the grocery board), with a brief grace window so an accidental tap
  is easy to undo. Un-checking an item puts it back on the list.

### Security
- **Patched a high-severity advisory in a bundled telemetry dependency.** Updated the
  OpenTelemetry Node packages so they pull in the fixed `@opentelemetry/propagator-jaeger`
  (≥ 2.9.0), clearing GHSA-45rx-2jwx-cxfr (a denial-of-service via a malformed Jaeger trace
  header). Telemetry stays off by default, so this only mattered when the OTLP exporter was
  enabled — updated regardless.

## [0.9.0] - 2026-07-20

### Added
- **See a goal's progress your way, not just as a number.** Every goal's detail page now
  offers a switcher of visualizations tailored to what you're tracking: a week or month
  heatmap strip, a GitHub-style year grid, a pace chart showing where you need to be to hit
  your target on time, a radial "year in a ring," and stacked by-person bars for family
  goals — plus a fill-up collection grid for count goals and a hit/miss dot calendar for
  habits. Only the views that make sense for the goal's type and timeframe are offered, your
  last pick is remembered per goal, and tapping any day or month opens who logged what.
  Shipped on web and iPhone/iPad together.
- **Add any recipe's ingredients to the grocery list — no meal plan needed.** Every recipe
  page (web and iOS) now has a first-class "Add to grocery" action, so a one-off dinner, a
  side, or a snack goes straight to the list: staples you already have are skipped, quantities
  merge into items already on the list, and each item remembers which recipe it came from. In
  the grocery list's *By meal* view these recipes appear as their own "Unscheduled" sections —
  with their own dot colors — instead of disappearing into "Other items". Items you add this
  way are yours until you clear them: refreshing the list or planning a week rebuilds only the
  meal-plan items and leaves recipe-page adds (and anything you've deleted) alone. On iOS the
  recipe page's "Add to grocery" now uses this same path, so its items group and merge
  properly too.
- **Waffled is on the App Store.** The native iOS app is now a free public download for
  iPhone and iPad — [get it on the App Store](https://apps.apple.com/app/waffled/id6787621452).
  The [waffled.app](https://waffled.app) landing page has a new download section (official
  badge + a QR code you can scan from the kiosk), and the docs' mobile-app page links
  straight to the listing.
- **Quick-add actions now work on iPhone and iPad, not just the web.** Everything the capture
  bar can *do* to things you already have — "mark the trash chore done", "give the dishes to
  Wally", "log 20 min on my reading goal", "move soccer to Thursday 4pm", "cross off milk",
  "redeem ice cream night for George" — is now on the phone and the family display too. The
  same on-device parser recognizes the action, your server finds the real item, and the sheet
  shows a **pick-one candidate list** to confirm before anything changes; destructive actions
  (delete/cancel) still ask first. This brings iPhone/iPad to full parity with the web capture bar.
- **Quick-add now acts on lists, calendar events, and rewards too.** Tell the capture bar
  "cross off milk", "move soccer to Thursday 4pm", "cancel the dentist appointment", or
  "redeem ice cream night for George" and it finds the real item and asks you to confirm —
  the same pick-one flow chores and goals already have. Event changes move or cancel **just
  that occurrence**, never the whole series, and redeeming goes through the same star-balance
  and parent-approval rules as the rewards page.
- **Smarter goal matching in quick-add.** A vague word like "outside" no longer ranks every
  outdoors-ish goal as a perfect match — goals whose *title* contains your words now rank
  above ones that only match by theme, so the right goal lands at the top of the picker.
- **Swipe between weeks in the iPhone meal planner.** The weekly meal plan now pages with a
  horizontal flick — swipe left for next week, right for the previous one — the same gesture
  the Calendar and Chores screens already use. The arrow buttons and "Jump to this week"
  still work exactly as before.
- **Track one activity from Apple Health: workout-type goal metrics.** A goal can now follow a
  specific kind of workout — running, cycling, swimming, yoga, strength training, or *any*
  workout — instead of Apple's combined totals, so a bike ride, treadmill run, and elliptical
  session are no longer one big number. The measure fits the goal: a **total** adds up the
  minutes ("300 minutes of yoga this year"), a **count** counts the sessions ("swim 12 times
  this month"), and a **habit** counts qualifying days — any workout that day, or only past a
  minutes bar you set ("at least 30 min, 5 days a week"). iPhone-only, like all Health links.
- **More Apple Health distance metrics: cycling, swimming, and wheelchair.** Each is its own
  linkable metric alongside walking + running, tracked to a decimal in miles or kilometers per
  your device's region — so "cycle 500 miles this year" or a daily swim-distance habit fill
  themselves.
- **A clearer "Track from Apple Health" picker.** Picking a metric now opens a searchable list
  grouped around what your goal shape needs — metrics that *add up* (Everyday, Distance,
  Workouts, Mindfulness) for amount goals, and *qualifying days* (Apple Watch rings, logged-each-day,
  workout days, daily targets) for habits — with your live value beside each metric and the
  selected one shown as a "Counting" card in the goal editor.
- **Walking & running distance is now an Apple Health goal metric.** Alongside steps, flights,
  exercise minutes and the rest, an iPhone user can link a goal to their walking + running
  distance (which also includes hikes) so a "run 100 miles this year" or "walk 3 miles a day"
  goal fills itself. Distance shows in miles or kilometers to match your device's region, and —
  being fractional — is tracked to a decimal rather than rounded.
- **One-command cloud deploy to Oracle Cloud's Always Free tier via Terraform.** A new
  `infra/terraform/oci` module stands up the whole stack (Postgres, PowerSync, api, Caddy,
  backup) on a free Arm Ampere A1 instance and, when you give it a domain, fronts it with
  automatic HTTPS — including a TLS front for offline-sync (a `powersync.` subdomain by default,
  or a same-domain port / dedicated hostname). Pass your API keys and other config through named
  variables. `terraform apply` prints the public IP, the DNS records to create, and the URL to
  open. See the module's `README.md` and the "Deploy to Oracle Cloud" guide.
- **`./waffled` accepts a `--override <file>` flag** to layer an extra Compose file on top of the
  base one, so a deployment can add published ports or mounts without editing tracked files. It's
  explicit opt-in only (nothing auto-loads), and is used by the Oracle Cloud deploy.

- **Quick-add now understands countdowns.** Type something like "12 days until Disney",
  "Disney in 12 days", "countdown for the beach party on August 25", or even
  "countdown for Thanksgiving" into the "Add anything" bar and Waffled creates a countdown
  to that day — it recognizes holidays by name (Thanksgiving, Christmas, Easter, the Fourth
  of July, and more) and resolves them to their next date. Always on, with the target date
  editable in the confirm-and-edit preview (any emoji it detects is carried through to the
  countdown), on web, iPhone, and iPad.
- **Quick-add can add a family member.** Type something like "add my son Max", "add my wife
  Sara", or "add a family member named Robin" into the "Add anything" bar and Waffled sets up
  their profile — inferring whether they're an adult, teen, or kid, all editable in the
  confirm-and-edit preview before it's created (on web, iPhone, and iPad). Adding members is
  an adult-only action, so a kid or teen sees a friendly "Only an adult can add family members"
  note instead.
- **Quick-add can set a goal.** Type something like "set a personal goal to run 10 miles by
  september", "set a new goal to read 20 books", "I want to get in shape", or "my goal is to
  save $500" into the "Add anything" bar and Waffled starts the goal for you — it understands
  everyday phrasings (a "personal"/"new"/"weekly" goal reads the same as a plain one) and, even
  with no AI configured, pulls out the number, the unit, and a deadline ("10 miles" by the end
  of September) on its own. It figures out whether the goal is a simple habit, a countable
  target (20 books), or an accumulating total, and lets you fine-tune the type, target, unit,
  deadline, and who it's for — just you, everyone, or specific people — in the confirm-and-edit
  preview before it's created (on web, iPhone, and iPad). It even reads the wording to preselect
  who the goal is for — a "family" or "shared" goal starts for everyone, a "personal" one just
  for you — and on the web, "Just me" and your own name now stay in sync as the same person. If
  a household has turned the Goals module off, quick-add says so instead of failing.
- **Quick-add can stock the pantry.** Type something like "add milk to the pantry", "put 2 cans
  of beans in the pantry", or "we have milk in the fridge" into the "Add anything" bar and Waffled
  logs it as an item you already have on hand — pulling out the amount, unit, and where it's stored
  (Pantry, Fridge, or Freezer), all editable (along with an expiry date and low-stock threshold) in
  the confirm-and-edit preview before it's saved (on web, iPhone, and iPad). This is kept separate
  from groceries: something to buy ("add milk", "add milk to the shopping list") still goes on the
  shopping list, and only an explicit pantry/fridge/freezer destination stocks the pantry. Because
  the Pantry module is off by default, quick-add offers this only when a household has turned it on.
- **Quick-add can add a reward.** Type something like "add a reward: ice cream night for 50 stars"
  or "new reward extra screen time costs 100 points" into the "Add anything" bar and Waffled adds it
  to the reward shop — pulling out the star/point cost, with the name, cost, emoji, and whether it
  needs a parent's approval all editable in the confirm-and-edit preview before it's saved (on web,
  iPhone, and iPad). Because rewards are the "spend" side of the chores economy, quick-add offers this
  only when rewards are turned on and to grown-ups who manage rewards — otherwise it says so (a kid
  sees "Ask a parent to add a reward") instead of failing.
- **Quick-add can now *do* things, not just add them.** Beyond creating, the "Add anything" bar
  understands actions on things you already have — **"mark the trash chore done"**, **"give the
  dishes to Wally"**, **"log 20 min on my reading goal"**. You describe the thing in your own words
  (no need to know its exact name); Waffled finds it, and when a phrase could match more than one, it
  shows the matches so you pick the right one before anything changes. This covers
  **completing and reassigning chores** and **logging goal progress**, on web, iPhone, and iPad. Actions
  always run against the server (they never guess offline), reassigning someone else's chore still needs a
  grown-up, and anything destructive asks first. (Rescheduling events, crossing items off lists, and
  redeeming rewards ship alongside — see the entries above.) **Reliable "do anything" needs an AI
  provider** — configure one in Settings → AI & capture; without a key the on-device parser still handles
  common phrasings on a best-effort basis (and the preview says so), but an AI key is what makes the full
  range of wording and matching dependable.

### Changed

### Fixed
- **The iPhone and iPad apps now reject malformed server addresses before saving.**
  Server settings require an HTTP(S) origin, explain invalid input in place, normalize
  trailing slashes, and no longer force-unwrap request URLs.
- **Production dependency audits now run in CI.** The API's transitive `protobufjs`
  dependency is updated past its schema-name denial-of-service advisory, and future
  moderate-or-higher production advisories fail the build for both API and web.
- **Sign-in and first-run setup forms now work better with assistive technology.**
  Labels are associated with their fields, validation messages identify the affected
  input, and server errors are announced and focused instead of silently appearing.
- **The iPad calendar is much snappier.** Opening the Calendar tab and tapping days in the
  month view used to re-scan and re-bucket every synced event (including every occurrence of
  recurring events) on each tap, which felt sluggish on a busy household calendar. The app
  now indexes events by day once when the data actually changes, so switching to the
  calendar, picking a day, and flipping between Month/Week/Day are simple lookups. The
  Today screen's "This week" agenda uses the same index.
- **Tapping the Family Goal card on the iPad Today screen now opens that goal.** The card
  only responded on its little arrow (which went to the Goals index) and the Log button —
  tapping the goal itself did nothing. Tapping anywhere else on the card now lands directly
  on that goal's detail page; the arrow and Log button keep doing what they did.
- **The Today screen's grocery quick-add no longer hides under the iPad keyboard.** The same
  sideways-keyboard quirk fixed on the Lists page also buried the "Add an item" row on the
  Today grocery card. It now lifts itself clear of the keyboard while you type, and the last
  few items stay scrollable above it.
- **The iPad nav always shows where you are.** Opening a page from the **More** grid —
  like Goals, Lists, or Photos when they aren't pinned to the rail — used to leave the
  side rail (and the portrait bottom bar) with nothing highlighted. The More tile now
  lights up whenever the current page doesn't have a tile of its own.
- **The iOS login screen now offers only the sign-in methods your server allows.** If an
  admin turns off password login (SSO-only), the iPhone/iPad login hides the email and
  password fields and shows just the SSO button — matching the web, which already did
  this. Checking or changing the server address re-reads what that server allows, and if
  the server can't be reached yet the password form stays available as a safe fallback.
- **Creating a list on iOS now opens it right away.** After tapping Create (or Create
  from template) in the New-list sheet, the app takes you straight into the new list's
  detail so you can start adding items — instead of leaving you on the Lists overview
  to hunt for the row you just made. The web app already worked this way.
- **Clearing the hours field while logging a goal on iOS no longer snaps back to 1.** In
  the log-progress sheet for a time goal, deleting the hours (or minutes) value and tapping
  the other field re-filled it with the old number, so "45 minutes" could quietly become
  "1h 45m". An emptied field now stays empty while you type — it simply counts as 0 — and
  is tidied up only when you leave it. Clearing the free-entry amount on a total goal now
  correctly disables the Log/Save button instead of silently logging the number that was
  there before.
- **The Offline banner no longer flashes on brief connection blips.** Momentary hiccups —
  a sync reconnect, waking the app, hopping between Wi-Fi and cellular — used to flash
  "Offline" across the top of the iPhone app and the kiosk for a second. Both now wait
  until the connection has been down for a sustained stretch (10 seconds) before saying
  anything, and the banner still clears the moment you're back online.
- **The iOS Today screen stays fresh and no longer flashes empty cards.** Tonight's dinner,
  chores, grocery, and goals now refetch when the app returns to the foreground — so a meal
  plan changed on the web (or another phone) shows up without leaving the screen and coming
  back — and again just past midnight, so a device left open overnight doesn't keep showing
  yesterday's dinner and chores. While the page is still loading, the goals and grocery cards
  show a "Loading…" placeholder instead of briefly claiming "Set a family goal" or "0 items
  to buy", and a refresh that fails (offline, expired sign-in) keeps what's on screen instead
  of blanking cards to "No dinner planned" or "All bought ✓" — on both the iPhone dashboard
  and the iPad family display.
- **Dragging a meal to another day in the iOS week planner now lands instantly.** The
  dropped meal used to sit still until the server round-trip finished, which read as lag
  (the web planner was already instant). The app now swaps the two slots on screen the
  moment you let go, saves in the background, and quietly puts things back — with a
  dismissible notice — in the rare case the server says no.
- **Typing on the grocery list no longer fights the keyboard (iOS).** On iPad, opening
  the keyboard made the app think the screen had rotated — the page rebuilt itself
  mid-word, dropping the item you were typing and leaving the add-item field buried
  behind the keyboard. The layout now only changes on a real rotation, so the field
  (and your half-typed item) stays visible above the keyboard. Held sideways — the usual
  counter/wall mount — the field *still* ended up under the keys, because iPadOS
  under-reports how tall the landscape keyboard really is; the app now measures the
  keyboard itself and lifts the add bar to sit right on top of it. On iPhone, the
  keyboard had no way to be put away on a list; a Done button above the keyboard and
  drag-down-to-dismiss on the items now tuck it away.
- **`./waffled upgrade` no longer trips over its own update.** Upgrading from an older
  release could fail mid-way with a cryptic `required variable … is missing a value`
  error, because the still-running old script drove the freshly downloaded configuration
  before learning about newly required settings. The upgrade now restarts itself under
  the new version of the script as soon as the update lands, so missing secrets are
  generated into `.env` before anything else runs — one command, no manual `.env` edits.
- **`./waffled up` and `upgrade` no longer crash with "unbound variable" on macOS.** The
  health wait added in 0.8.0 aborted at the very end of every start/upgrade on the stock
  macOS shell (bash 3.2) — after the stack was already up, hiding the final status
  report. The wait now runs (and reports service health) on every supported shell.

## [0.8.0] - 2026-07-14

### Security

- Run the API and backup scheduler as unprivileged image users. A short-lived startup job
  safely updates ownership on volumes created by earlier root-running releases.
- Postgres and direct API diagnostics now bind to loopback, while device-facing
  PowerSync and Google OAuth callbacks enter through Caddy. This preserves local
  and LAN setup while avoiding raw service exposure.
- The container API now rejects oversized request bodies before buffering them
  and throttles repeated login, setup, OIDC, kiosk pairing, refresh, and media
  upload attempts with retry guidance. Caddy normalizes the client address used
  by those limits, and direct API access is restricted to the Docker host.
- **Member logins now respect account ownership.** An administrator can update the login
  already linked to a household profile, but an account owned by a different person must
  join through the explicit invitation and acceptance flow.
- **Sign-in callbacks now return only to Waffled.** OIDC login handoffs are restricted to
  the current web origin or the registered native-app callback, and browser error pages
  safely render messages returned by an identity provider.
- **Uploaded media keys stay inside their household.** Photo, recipe, and chore-proof
  attachments now reject malformed or cross-household keys, and local storage prevents
  paths from escaping the configured media directory.
- **Household links now stay inside the family they belong to.** Chore assignees,
  currency conversions, calendar events, offline writes, goal participants, list
  assignees, calendar owners, and meal references reject IDs from another household.
- **Installation-wide login settings now have one recoverable owner.** Global login and
  SSO configuration no longer accepts changes from administrators of any household;
  ownership persists across household changes and can be recovered from the host admin CLI.
- **Authenticated API responses no longer enter a shared browser cache.** The web service
  worker removes API caches created by older versions; the app shell and PowerSync calendar
  remain available offline, while REST-backed screens require the server instead of risking
  another account's stale response.
- **Production starts only with durable, non-default secrets.** Setup generates a stable
  PowerSync signing key with the other required secrets, repairs missing environment values,
  and refuses production startup when secrets are malformed or still use public development
  defaults.

### Added
- **Operators can populate a demo household straight from the running container.** The
  "The Seinfelds" screenshot/demo seed now ships inside the API image, so you can fill a
  fresh install with a lived-in example family — people, chores, goals, meals, pantry,
  photos, and a rolling month of calendar events (last week through three weeks out, so
  "this week" and "next week" are never empty) — without any host tooling. It is off by
  default and refuses to run unless you set `WAFFLED_ALLOW_DEMO_SEED=1`, so it can never
  inject demo data into a real household by accident.
- **Plan breakfast and lunch from the iPhone meal planner, not just dinner.** Each day in the
  weekly planner now offers an add button for every unplanned meal — Breakfast, Lunch, and
  Dinner — instead of a lone "Plan dinner" affordance, matching what the iPad grid already did.
- **"Plan my week" and "Plan my month" now work even without an AI provider — they shuffle.**
  Households that haven't configured an LLM used to get an error when they asked the planner to
  fill a week or a month. Instead, the planner now deals a random hand from your own recipe
  library: it fills only the empty dinner slots, skips anything already planned in that window or
  cooked in the last couple of weeks, and leaves slots you've already set alone. No AI required,
  and the app doesn't change — the same "Plan my week" / "Plan my month" buttons just always
  return a plan.
- **Dark mode, everywhere.** Waffled now has a warm dark theme alongside the original light one,
  chosen from **Settings → Appearance** on the web, the kitchen kiosk display, **and the
  iPhone/iPad app**: pick Light, Dark, or **Match system** to follow your device automatically.
  It's a warm dark — surfaces and text move to soft charcoals rather than cold black-and-blue, and
  every brand, accent, and per-person color stays exactly the same, so the app still reads as
  Waffled with the lights off. The choice is saved per device and applies instantly. The two
  platforms share one palette, so a screen looks the same with the lights off on your phone as it
  does on the wall.
- **Add a recipe from a photo or by describing it — now on iPhone and iPad, not just the web.**
  The recipe editor's "start from…" options now include **From a photo** (snap or choose up to six
  pictures of a recipe card, cookbook page, or handwritten note and let the AI read them) and
  **Describe it** (say or type the ingredients and steps in any order — with on-device voice
  dictation — and the AI organizes it into a recipe). Both prefill the editor for you to review and
  save, exactly like the web app, and appear only when your household's AI provider supports them.

### Changed
- **New chores now default to a one-off on the day you're viewing, and each day's list is sorted sensibly.** On iPhone/iPad, adding a chore from the Chores tab now starts as "Just once" due on the day currently shown — instead of a recurring daily chore always due today. A day's chores are also ordered unfinished-first, then by due time (earliest first, untimed last), then A–Z.
- **Cook Mode on iPad now keeps the current step's ingredients in a left sidebar.** Instead of
  the ingredients scrolling away beneath the big instruction, the iPad wall display pins them in
  a fixed left-hand column so you can glance at what a step needs while the instruction fills the
  rest of the screen. iPhone keeps its single scrolling column with ingredients inline.
- **The color system is now a single source of truth.** Every color the web app uses is defined
  once as a design token (including new semantic tokens for success / warning / danger / info),
  and the scattered one-off hex values that had crept in were consolidated onto them. This is what
  makes dark mode consistent — and keeps future color changes to one place.

- **The self-hosting quick start is now copy-pasteable for first-time Docker users.** It
  explains the required terminal, initial credentials, success checks, and safe troubleshooting.

### Fixed
- **Upgrades now stop when their safety checks fail.** `./waffled upgrade` aborts after
  a failed repository fast-forward or database backup unless backup skipping is explicit.

- **Up-for-grabs chores now appear on Today.** The Family Chores card shows unassigned
  chores that anyone can claim instead of incorrectly saying there are no chores yet.

- **The iOS photo grid now reuses decoded images while scrolling.** Photo tiles no longer
  refetch and decode the same image whenever SwiftUI recreates a grid cell.
- **`./waffled up` now waits for health checks before showing its final status.** Normal startup
  no longer looks like a failure just because API, PowerSync, or Caddy is still warming up.

- **The iPhone Goals list now updates itself after you change a goal.** Deleting a goal, logging
  progress, ticking a checklist step, or editing an entry from a goal's detail screen now refreshes
  the list the moment you go back — no more stale card until you pull-to-refresh.
- **Participant chips in the Goals log sheet no longer jump around when tapped.** Selecting who took
  part keeps each chip the same size instead of growing and nudging its neighbours sideways.
- **Chores tab feels right on iPhone: swipe between days, and no more empty reward badge.** You can now swipe left or right on the chores list to step a day at a time (matching the calendar), and a chore with no star reward no longer shows a stray "★ 0".
- **Tap a candidate in "Plan my week with AI" to preview its recipe.** In the AI plan review,
  tapping a suggestion card's emoji and title now opens the full recipe detail (swap, pick, and
  lock still work as before); brand-new "✨ New dish" suggestions have nothing to open yet, so
  their tap does nothing.
- **Cook Mode now stays open when you leave the app and comes back where you were.** On the
  iPad, backgrounding the app (Home button or app switcher) used to drop you back on Today and
  lose Cook Mode entirely; now Cook Mode — and any running timers — survive backgrounding and are
  right there when you return, still on the current step. Tapping a fired timer's notification
  also re-opens Cook Mode at the exact step whose timer went off. Finishing a cook from Cook
  Mode still offers the "Used from your pantry" update so your on-hand stock stays accurate.
- **Cook Mode timers now reliably alert you after you leave the app.** A running step timer's
  notification used to be cancelled the moment Cook Mode closed — including when you simply pressed
  Home — so backgrounding the app with a timer running meant no alert ever fired. The pending
  alert is now kept alive across backgrounding and only cleared when you actually pause or dismiss
  the timer.
- **Cook Mode timers now say which timer went off and alert like a proper kitchen alarm.** When
  several step timers are running at once, the "Timer done" screen and the out-of-app
  notification now name the specific timer (e.g. "Step 5 · 3-minute timer") instead of just its
  step, and the notification is marked time-sensitive so it breaks through Focus and the
  notification summary when you've stepped away from the app.

## [0.7.0] - 2026-07-10

### Added
- **Goals now have three deliberate tiers instead of one overloaded "Featured" flag.** The old
  flag was doing two jobs at once — a tag any number of goals could carry, *and* the single big
  hero slot — so extras silently did nothing. Now each goal list has a **Spotlight** (the one big
  hero card) and any number of **Pinned** goals that sit in a band at the top, with everything
  else below as compact **A–Z rows**. The create/edit form gets a Spotlight / Pinned / Normal
  picker, and choosing Spotlight when the list already has one tells you which goal it replaces
  (that one becomes Pinned). You can also **pin or unpin a goal in one tap right from its card** —
  no need to open the editor. On iPhone/iPad the goals list gets the same three sections, the
  tier picker, one-tap pin/unpin, and the Today goal card now shows the **Spotlight** (falling
  back to a Pinned goal). Web + iOS. On the iPhone Today card you can also **choose exactly which
  goal it shows** — My spotlight, Family spotlight, or a specific pinned goal — from the card's
  own menu (a scrollable goal picker). The **web Today** now also has a **Goals card** showing the
  Spotlight goal's progress (a reorderable card in the Customize layout) — matching the phone,
  with the same **My spotlight / Family spotlight / pick a specific goal** selector.
- **iPhone now has full parity with the web app for Goals.** Everything above ships on iPhone/iPad
  too: **ticking off a checklist** (from the goal or the Log sheet — previously iPhone could only add
  numeric progress, which made no sense for a checklist), the **measure-aware group-counting** choice
  under "How do you measure it?", a **Log sheet that adapts to the goal type** (count stepper, total
  amount, habit one-tap, checklist ticking, with the right unit), and **editing or removing a logged
  entry** — including who took part.
- **You can now fix or remove a goal entry logged by mistake.** Each line in a goal's Recent
  activity can be edited — amount, **who took part**, note, and date — or deleted; a split/shared
  entry is removed as a whole and re-splits correctly when you change who was there. Entries
  created by ticking a checklist, confirming a calendar event, or an Apple Health sync stay
  managed by those features.
- **Goals now make group counting clear and measure-aware.** Alongside the *One shared total /
  Each tracks their own* choice, a shared goal with more than one person shows a short follow-up
  right under "How do you measure it?" asking how a group entry should count — with options
  tailored to the measure and a worked example using your family's names. For a **total**:
  *everyone's counts fully* (2 people, 1 hr each → +2 hrs) or *split across who took part* (1 hr
  together → +1 hr, ½ each). For a **count**: *count it for each person* (3 at the park → +3) or
  *count the activity once* (→ +1, the people are just who came). "Each tracks their own" keeps a
  per-person target — "read 12 books each" shows a family ring of 12 × the household. Together
  these cover every way a family goal can add up, without the confusing overlap the old controls
  had.
- **Log time goals in hours and minutes — no more decimals.** For a goal measured in hours
  (like "750 Hours Outside"), the Log sheet now takes an **hours** field and a **minutes** field
  instead of asking you to turn "10 minutes" into `0.17`. You enter `2 hr 10 min` and the server
  does the math; the button and progress read back as a plain duration ("2h 10m"). Web + iOS.
- **Add a recipe from a photo or by describing it.** The recipe editor's "New recipe"
  screen can now build the whole form for you two new ways. **From a photo** — snap or
  choose photos of a recipe card, cookbook page, or handwritten note (a few pages of one
  recipe is fine) and the AI reads them into ingredients and steps. **Describe it** — say
  or type what you know in any order ("brown a pound of beef, add two cans of beans, simmer
  30 minutes…") and it's organized into a proper recipe. Either way the AI fills in the whole
  recipe — not just the title, ingredients, and steps, but the details it can infer from the
  dish (cuisine, protein, cook method, meal type), the ingredients each step uses, and a timer
  on any step with a cook or rest time. Both drop straight into the editor for you to tidy up
  before saving — nothing is stored until you do. Photo import needs a
  vision-capable AI provider (Claude, OpenAI, or a vision Ollama model, chosen in Settings →
  AI & capture); describing works with any provider. Source photos are held briefly, then
  automatically deleted.

### Changed
- **Customizing the Today layout is far easier to use.** In Customize mode every card now
  collapses to a compact labeled chip instead of rendering its full contents — so a long list
  (a 60-item grocery card) no longer dominates the board and buries the cards below it. Each
  chip now has an **× to hide that card from Today**, and hidden cards collect in a tray beneath
  the board where a tap adds any of them back. Your hidden cards and arrangement save **per
  person** ("Save for me"), and — unlike before — a card you hide *stays* hidden, even the
  module cards (Chores, Meals, Grocery, Pantry, Goals, Family Night) that used to reappear on
  their own.
- **Goals now list alphabetically** (A–Z by title), instead of by creation date — one clean,
  predictable list that's easy to scan. Featuring a goal shows it big on the home screen; it no
  longer floats to the top of the goals list (which made the order look random).
- **The "one shared total / each tracks their own" choice moved below "How do you measure it?"**
  It only applies once you've picked a measure with a per-person dimension — so it now sits with
  the group-counting options under the measure picker, and no longer appears for a checklist
  (whose steps are always shared).
- **Past events on the Today agenda now fade once they're over.** On the Today
  dashboard's agenda card, an event whose time has already passed is subtly dimmed —
  the same treatment the calendar's agenda list already uses — so at a glance it's clear
  what's done and what's still ahead. All-day events aren't dimmed. Web and iPhone.
- **Recipe steps that mention a time now get a timer automatically.** Whether a recipe
  comes from a photo, a description, or pasted Markdown, a step that says something like
  "cook for 6 minutes" now attaches a cook-mode timer without needing an explicit
  `**Timer:**` line. An explicit marker still wins, and a step that lists two times uses
  the first.
- **Lower battery drain on the always-on iPad kiosk.** The family-display screensaver no longer
  redraws the clock 60× a minute (it updates on the minute now), stops re-checking idle/night state
  every second, and refreshes photos/weather every 15 minutes instead of every 2.5 (and not at all
  overnight). Under the hood, the calendar, meal, chore, and settings screens stopped rebuilding
  expensive date objects on every render — so a screen left on all day keeps the chip idle far more
  of the time. Nothing about how the kiosk looks or behaves changes — it just draws less power.

### Fixed
- **A Count goal no longer inherits "hours" as its unit.** Switching a new goal's measure to
  Count now clears the Total default, so you name what you're counting (parks, books) and logging
  a park reads "1 park", not "2 hours". A unit you've typed yourself is always kept.
- **Logging a shared count goal with several people no longer multiplies the total.** Marking
  a state-park visit or camping trip with the whole family used to add one for *each* person
  selected; it now counts the event once and records who was there. (Choose *Count it for each
  person* if you do want everyone credited toward the total.)
- **Checklist goals can no longer be given a meaningless numeric "log".** A checklist is
  completed by ticking its items, so recording "1" against it is rejected — checklists progress
  only by checking things off.
- **Goal forms now reject nonsense input instead of failing silently.** Malformed values —
  a non-date deadline, a fractional target on a whole-number (count) goal, a bad habit cadence,
  a non-numeric milestone — are turned away with a clear message rather than saved and breaking
  the goal later, and progress can only be credited to real members of your household.

- **Per-step timers now carry into the recipe editor when parsing.** Building a recipe
  from a photo, a description, or pasted Markdown correctly detected each step's timer but
  dropped it when filling the form, so every step showed "Add timer" even when the recipe
  clearly stated a time. The parsed timer now lands on the step.

## [0.6.1] - 2026-07-09

### Added

### Changed

### Fixed
- **A goal's activity log no longer double-lists shared sessions.** When you log time on a shared
  goal and credit more than one person, the hours are still split between them behind the scenes —
  but the goal's Recent activity now shows that as a single line with the full amount and everyone's
  avatars, instead of one half-amount row per person. Web and iPhone.

## [0.6.0] - 2026-07-09

### Added
- **Thaw reminders for planned meals.** A new Meals setting adds a same-day calendar reminder —
  at a time you choose (default 8:00 am) — to pull the protein/ingredients out of the freezer for
  that day's planned meal. It's off by default and applies to dinners out of the box (you can pick
  which meal slots), works on web, iPad, and iPhone, and pushes to Google Calendar when meal-calendar
  sync is on.
- **Auto-fill goals from Apple Health (iPhone).** Link a goal to an Apple Health / Apple Watch
  metric — steps, flights climbed, exercise minutes, active energy, **mindful minutes**, your
  **activity rings** (Move / Exercise / Stand, or all three), or **logging your mood** (iOS 17+) —
  and its progress fills in on its own. Numeric goals accumulate each day's total; a habit counts a
  day whenever it clears a daily threshold you set ("2,000 steps a day, 5 days a week"), and rings
  and mood simply count a day when the ring closes or a mood is logged. Rings and mood also work on
  a **count** goal, so "close my Exercise ring 15× this month" or "log my mood 20 days" tallies one
  per met day. Not sure what to track? Tap
  **See your Health data** to pick a goal from your live values. Opening the app catches up every day
  since it last synced — so being away for two weeks fills all fourteen days on the next open — and
  it never pulls data from before the goal existed. Turn it on per goal in the editor's Extras, next
  to auto-count-from-calendar. Includes a new **Settings → Permissions** screen for managing device
  access (Apple Health, notifications, camera, mic). iPhone-only by nature; iPad and web display the
  synced progress.
- **Personal vs family calendars.** Each connected Google calendar can now be marked
  **personal** (only its owner sees it, on their own profile or phone) or **family** (shows
  on the shared kiosk) — so a work calendar stays off the family board while still appearing
  on your own device. Toggle it per calendar in Settings → Calendars; a newly connected
  account defaults your primary calendar to family and the rest to personal. The local Nook
  calendar is always family.
- **Give a chore a due time, not just a due date (web + iOS).** The new-chore form now has an
  optional **Due time** field, so a task can be due "Wednesday at 4:30 PM" rather than just
  "Wednesday." The time shows on the chore in the Tasks view and orders the day's list by when
  things are due.

### Changed
- **The "Needs a parent's OK" option only shows when it makes sense (web + iOS).** When a chore
  is assigned to an adult, the parent-approval toggle is now hidden — a parent doesn't need
  another parent's sign-off. It still appears for kids, teens, and up-for-grabs chores.

### Fixed
- **A one-off chore due later now shows on the list right away (web + iOS).** A task you add
  today with a future due date used to vanish until the due date arrived. It now appears on the
  list from the day you create it — with a calm "due tomorrow / due Fri" hint — and only flips to
  "overdue" once its due date passes. It also counts toward the day's totals, so the list and the
  rings stay in sync.

## [0.5.0] - 2026-07-08

### Added
- **Delete a recipe on iOS.** A recipe's **⋯** menu now has a **Delete recipe** action (with a
  confirm) alongside Edit. Deleting it removes it from your library and pops you back.
- **Schedule a recipe onto your meal plan from iOS.** A recipe's **⋯** menu now has a
  **Schedule…** action that opens a day-and-meal picker (Breakfast / Lunch / Dinner / Snack,
  this week or next) — tap a day to drop the recipe onto the plan, matching the web.
- **Check ingredients off on iOS.** Each ingredient row now has a tap-to-tick checkbox that
  strikes it through — a quick "what's left" tracker as you shop or cook (it clears when you
  leave the recipe, the same as the web).

### Changed
- **The recipe screen leads with one clear action (web + iOS).** The detail screen was redesigned
  for hierarchy on both the web/kiosk app and native iOS/iPadOS: **Cook Mode** becomes a single
  prominent button right under the title, the toolbar/top bar collapses to small favorite / edit /
  schedule (or **⋯**) icons, tags show the first few with a **"+N more"** toggle (hashtags drop to
  a quiet line), each method step references its ingredients as a short **"Uses: …"** line with an
  inline timer instead of a wall of chips, and the on-hand banner is one calm line with an
  **Add to grocery** action. On iOS you can also tick ingredients off and **Schedule** the recipe
  onto the plan from the same screen.
- **The Lists page is cleaner and easier to use (web).** The list header is decluttered into a
  single **⋯** menu (Rename · Save as template / Move to Lists · Delete) beside the Everyone
  filter, with **Use template** kept as the primary action on templates. Item rows now behave
  the way you'd expect: **tap the checkbox to check off, tap the item to edit it**, with the
  assignee avatar (or ＋) and a delete **×** always on the right — no more accidental check-offs.
- **"Use template" lets you name the new list first (web).** Choosing **Use template** now
  opens the New-list dialog pre-pointed at that template, so you give the new list its own
  name before it's created — instead of it silently spinning up a list named after the template.
- **Pantry swipe matches the Lists swipe on iPhone.** Swiping a pantry item now reveals the
  same native **Edit** / **Delete** actions you get on a list item, instead of a one-off
  custom control.

### Fixed
- **Recipe ingredients don't get chopped up on the grocery list.** An ingredient with a
  leading modifier like "boneless, skinless chicken breast" was truncated at the first
  comma, so the auto-built grocery list showed a stray item named just "boneless". The
  importer now keeps the modifier attached to the ingredient name. Existing recipes can be
  re-normalized in place with `apps/api/scripts/reparse-ingredients.ts`.
- **Deleting a list template updates the page right away (web).** Removing a template used
  to leave it on screen until you reloaded — it now disappears from the Templates section
  the moment you delete it.
- **Goal progress numbers stay inside the ring (web + iOS).** A long or fractional total
  (for example one produced by splitting a backfill across the family) used to overflow the
  progress ring. It now fits: on the web the value scales down to sit inside the stroke and the
  detail hero no longer collapses and clips the ring on narrow browser windows; on iOS the value
  shrinks to fit and big numbers round and abbreviate (295.99 → "296", 1,234,567 → "1.2M") so
  it stays short and readable at any magnitude.

## [0.4.0] - 2026-07-07

### Added
- **The web calendar's month view now has a day panel.** Picking a day in the month grid
  shows that day's events in a sidebar — the same agenda layout as on iPad — with events
  that have already finished subtly greyed out, plus a tap-to-add empty state for open days.
- **iPad in portrait gets an iPhone-style bottom bar.** Stand the iPad up vertically and the
  side navigation rail moves to a tab bar along the bottom, with the current page filling the
  space above it; rotate back to landscape and the side rail returns. It switches automatically
  and keeps your pinned destinations and the profile switcher, so it works either way you mount
  the iPad.

### Changed
- **List templates are now live and editable, in their own section (web + iOS).** Saving a list
  as a template converts it into an editable template that lives under a new **Templates** group
  on the Lists page — instead of a frozen snapshot that drifted from the original and piled up
  duplicates every time you re-saved. Edit a template's items anytime and every list you make
  from it with **Use template** reflects the latest; **Move to Lists** undoes a convert. Shipped
  on the web/kiosk app and the native iOS/iPadOS app.
- **System Health shows friendlier backup details.** The backups card now formats the last
  backup time as a local date/time and its size in KB/MB instead of a raw UTC timestamp and
  a byte count.

### Fixed
- **Adding list items keeps the keyboard up (iPhone + iPad).** After you added an item to a
  list, the "Add item" field lost focus, so you had to tap it again for every single item. It
  now stays focused — type an item, hit Return, and keep going.

## [0.3.1] - 2026-07-07

### Added
- **Swipe a pantry item to edit or delete on iPhone.** Rows in the pantry list now swipe
  left to reveal **Edit** and **Delete** — or keep pulling to delete outright — so you no
  longer have to open an item just to change or remove it.
- **iOS shows your server version and nudges you to update it.** Settings → About now shows
  which Waffled server build the app is connected to and flags — right on the page — when a
  newer one is available, and admins also get a pop-up on launch (like the web app), both
  with the `./waffled upgrade` command and links to the changelog and upgrade guide, so a
  new release doesn't slip by unnoticed.
- **iOS points you to an App Store update.** About surfaces a tappable "update available"
  link when a newer public build of the app is live on the App Store (appears once the app
  is published there).

### Changed
- **The update pop-up's "How to upgrade" opens the docs site.** Both the web and iOS
  new-version modals now link to https://docs.waffled.app/operations/upgrading/ instead of
  a raw file on GitHub.

### Fixed

## [0.3.0] - 2026-07-07

### Added
- **Scan non-food pantry items.** Barcode scanning now falls through to Open Food Facts'
  sibling databases — Open Beauty Facts (soap, shampoo, detergent), Open Products Facts
  (paper goods, cleaning supplies), and Open Pet Food Facts — so household and personal-care
  items resolve a name, brand, and photo instead of only food. The scanner credits whichever
  database answered, food-only details (nutrition, allergens) are hidden for non-food, and an
  unrecognized barcode still adds cleanly by name. Shipped on the web/kiosk app and the
  native iOS/iPadOS app.
- **Scanning remembers what you named a barcode.** Scan a barcode that no database knows,
  name it once, and a later scan recalls your entry — pre-filled and tagged "Saved by your
  family" instead of an empty "name it" card. It's scoped to your household and still works
  when Open Food Facts is unreachable. Applies to the web and native scanners alike.
- **Delete pantry items on iOS.** The native app can now remove pantry items, not just mark
  them used up — from the "Used up" list (**＋ Shopping list** to restock, or **Remove**) and
  via a **Delete** action at the bottom of the item editor, matching the web.
- **New-version notice pops up instead of hiding in Settings.** When a newer Waffled is
  available, admins now see a modal — the new version, the `./waffled upgrade` command, and
  links to the changelog and upgrade guide — rather than having to dig into Settings → System
  Health. It shows once per release (dismiss and it won't return until a newer one), and only
  to admins, since only they can run the upgrade.

### Changed
- **AI calls retry transient provider failures.** A one-off provider blip — an OpenAI
  `500 server_error` ("you can retry"), a rate-limit, or a dropped connection — used to
  fail the whole action (e.g. a meal plan came back empty). Such calls now retry
  automatically (short backoff, tunable via `AI_MAX_RETRIES`); a permanent error like a
  bad key or malformed request still fails fast. Applies to every AI feature and provider.

### Fixed
- **Deleting a repeating event on iOS no longer wipes the whole series.** From an event's
  detail screen, deleting one occurrence of a recurring event removed *every* event in the
  series — past and future. It now asks whether to delete just **This event** or **This and
  all future events** (which keeps past occurrences), matching the editor. Delete never offers
  an "all events" option, so past events can't be removed by accident; editing still can, since
  changing the repeat rule needs it.
- **Editing an event updates its detail screen immediately on iOS.** After saving an edit, the
  event detail you opened it from now reflects the change right away, instead of only after you
  closed and reopened it — the reload no longer races the in-flight save.
- **Pantry items open their detail on iOS again.** Tapping a pantry item on iPhone/iPad did
  nothing — the tap couldn't reach the item detail (or its Edit screen), because the row's
  navigation used a value type the Family hub's navigation stack couldn't route. Tapping now
  opens the item.
- **A suggested new recipe explains itself instead of dumping you into the picker.** In
  "Plan my week", tapping the title of an AI-suggested dish that isn't in your library used
  to open the full recipe-selection screen. It now shows a short sheet — a new recipe whose
  ingredients aren't known yet — with a one-tap web search for the dish and a "use one of my
  recipes" option if you'd rather swap it.
- **iOS builds now ship with the real release version.** The generated Info.plist
  hardcoded `CFBundleShortVersionString` to `1.0`, so every TestFlight / App Store build
  showed as 1.0 no matter what `./waffled release` bumped `MARKETING_VERSION` to. The plist
  now maps to `$(MARKETING_VERSION)` / `$(CURRENT_PROJECT_VERSION)`, so builds carry the
  actual version (e.g. 0.2.3).

## [0.2.3] - 2026-07-07

### Added

### Changed
- **Redesigned the goal create/edit screen (web + iOS).** A cleaner editor with a live
  preview of how the goal will appear on the family hub, plus its own "New goal" title bar
  with Cancel/Create actions. Web and iPad use a full-screen two-pane layout (form on the
  left, live preview on the right); iPhone uses a single scrolling column with the preview
  pinned to the top and a full-width **Create goal** button pinned to the bottom. Milestones
  now derive from your target instead of fixed values — with reward text left blank to fill
  in only if you want — calendar auto-tracking is on by default, and checklists start from
  three empty steps.

### Fixed

## [0.2.2] - 2026-07-07

A reliability release for the AI features: the pluggable providers now work with a
default `.env`, failures are diagnosable, OpenAI uses its current API, and first-run
goals are no longer created broken.

### Changed
- **OpenAI now uses the Responses API with strict Structured Outputs.** The OpenAI
  provider calls `/responses` (OpenAI's current API, replacing the legacy Chat Completions
  endpoint) with `strict: true`, so the model is *forced* to return schema-valid JSON. This
  applies everywhere AI is used — the capture bar, meal planning, calendar heads-up/insights,
  and event→goal matching. Note: the OpenAI provider now requires a Responses-API-compatible
  backend (OpenAI or Azure OpenAI); use the **Ollama** provider for local models.
- **AI calls are now logged.** Every provider call records its outcome — provider, model,
  duration, and on failure the underlying error (e.g. an OpenAI quota or key problem) — so
  issues surface in `docker logs` instead of silently falling back with no trace.

### Fixed
- **AI providers work with a stock `.env`.** Adding an OpenAI or Anthropic key to a `.env`
  that still had the empty `OPENAI_BASE_URL=` / `OPENAI_MODEL=` placeholder lines used to
  fail *every* AI request with an opaque error — the empty base URL produced a hostless
  request ("Failed to parse URL") and the empty model was sent as-is. Empty/blank env vars
  now correctly fall back to their defaults, and a previously-saved blank model falls back too.
- **Setup-wizard goals are attached to a goal list.** The onboarding "Set a goal" step
  created a goal with no group and no participants, leaving it invisible and uneditable on
  the list-scoped Goals page. It now creates (or reuses) a goal list for the chosen people —
  "Everyone" means the whole family — and attaches the goal, matching the full goal editor.

## [0.2.1] - 2026-07-06

A maintenance release: a one-command upgrade path, a bulk recipe importer, and fixes
for Safari, first-run reliability, and image build provenance.

### Added
- **One-command upgrades.** `./waffled upgrade` pulls the latest release end-to-end:
  fast-forwards the repo, bumps the pinned `WAFFLED_VERSION` in your `.env` to match the
  checkout (an existing `.env` was previously left on its old version, so a plain `up`
  re-pulled the old image), **snapshots the database** as a rollback point, pulls the new
  images, and applies migrations. The in-app "Update available" notice now names the
  command, and the self-hosting docs have a rewritten [upgrading guide](https://github.com/kevinpsites/waffled/blob/main/website/docs/src/content/docs/operations/upgrading.md).
- **Bulk Markdown recipe importer.** `apps/api/scripts/import-recipes-api.mjs` mass-imports
  a folder of Markdown recipes into any running server over the API (with an API key),
  tagging each with its subfolder as the recipe's collection. Idempotent, with a `--dry-run`.

### Changed

### Fixed
- **Recipe cards render correctly in Safari.** The library card was a `<button>` acting as
  a flex container, which Safari/WebKit doesn't lay out — the image collapsed to a narrow
  strip. It's now a `<div role="button">` (keyboard-accessible), matching the other cards.
- **API key is copyable and selectable.** The "Copy" button now falls back when the
  clipboard API is unavailable (Safari over plain http), and the key text overrides the
  kiosk's global no-select rule so it can be highlighted and copied manually.
- **Published images report real build provenance.** The release workflow now bakes the
  git SHA and build time into the GHCR images, so `/healthz` and `/api/health` show the
  actual release instead of the `dev` placeholder.
- **URL-safe generated Postgres password.** First-run `.env` bootstrap now generates
  `POSTGRES_PASSWORD` as hex instead of base64, so a `/` in the password can't break the
  `postgres://` connection URL and fail the one-shot `migrate` on a fresh install.

## [0.2.0] - 2026-07-06

The **July 2026 family-hub batch** — meal-planning, cooking, lists, and rewards
improvements, shipped across the web/kiosk app and the native iOS/iPadOS app.

### Added

#### Meals & recipes
- **Try New Recipe.** Steer the AI meal-plan week toward novelty — name dishes you
  want to try and let the planner favor recipes you haven't cooked yet — plus a
  **"Try something new"** placeholder dinner you can drop on any day (alongside
  leftovers / eating out).
- **🆕 New / never-cooked tag.** Recipes you've never marked cooked are tagged in
  the library, with a one-tap filter to show only them; the tag on a recipe's detail
  deep-links back to that filtered view.
- **On-the-spot cook timers.** Add a timer to a step that doesn't have one right from
  cook mode — using the same timer controls as the rest of the app — and tap it in
  the dock to jump back to its step.
- **Recipe step timers from Markdown.** Steps can declare a timer in plain text
  (`**Timer:** 20 minutes`, or an inline `{timer:20m}`); it's parsed on import and on
  paste, and surfaces as a real countdown in cook mode.
- **A "Waffles" recipe to start with.** Fresh households are pre-seeded with a Waffles
  recipe so the library isn't empty on day one.

#### Lists
- **List templates.** Save any list as a reusable template and apply it to spin up a
  new list from the saved items — handy for recurring shops and packing lists.

#### Rewards
- **Reward Shop redesign.** The kid-facing shop is rebuilt around a wallet hero
  (balance + what they're saving toward), category chips, reward tiles with
  locked/affordable states, a redeem confirmation sheet, and a celebration burst.
- **Reward categories.** Rewards can be filed under an optional category, filterable in
  the shop and set from the reward editor.
- **Spot-award stars.** Parents can hand out ad-hoc stars on the spot — from a family
  member's profile, from a quick-tap on the **Family Chores** card on Today, and from
  the Reward Shop with a person picker. Gated by a new `reward.grant` capability
  (adults on; teens/kids off by default).

#### Countdowns
- **Birthday horizon.** Upcoming birthdays only surface within a configurable window
  (about six months by default), so distant birthdays don't crowd the countdowns; the
  horizon is adjustable in Settings.

#### iOS / iPadOS
- **Full parity for the July batch.** Everything above ships on the native app too —
  save/apply list templates (with swipe edit + delete on the list index), on-the-spot
  cook timers, the 🆕 never-cooked tag and filter, Try New Recipe, spot-award stars,
  reward categories, the birthday horizon, and the redesigned Rewards-tab shop.

### Changed
- **Unified section titles.** The Reward Shop and today's-chores headers now share the
  same large serif title styling.

### Fixed
- **Goal recap wrapping.** Long event titles in the "Review events" recap now wrap
  normally instead of breaking one word per line.

## [0.1.0] - 2026-07-05

Everything below is the initial feature surface, shipped in the first tag
(**v0.1.0**). It covers the web/kiosk app, the native iOS/iPadOS app, and the
self-hosted server + tooling. Grouped by Keep a Changelog category; most-significant
user-facing features first within each.

### Added

#### Platform & deployment
- **Self-hosted, zero-dependency deployment.** `git clone` + `./waffled up` brings up
  the whole stack (Postgres, API, PowerSync, Caddy) via Docker Compose — no host
  toolchain and no manual steps. First run auto-generates `infra/compose/.env` with
  fresh secrets.
- **Guided setup.** `./waffled up` now runs a **preflight** (Docker present + running,
  Compose v2, free ports) with fix-it messages, and prints the exact URL to open when
  it's up. `./waffled setup` configures how devices reach the server (localhost / auto-
  detected LAN IP / hostname) and writes the address vars — avoiding the "shows Offline
  on the tablet" `localhost`-sync-URL trap.
- **In-container migrations** as a one-shot compose service (the API and PowerSync
  gate on it), so the schema and PowerSync publication exist before anything starts;
  idempotent on every `up`.
- **Prebuilt GHCR images by default.** `./waffled up` now **pulls** the published multi-arch
  (`waffled-api` / `waffled-caddy` / `waffled-backup`, amd64 + arm64) images pinned to
  `WAFFLED_VERSION`, so a fresh clone starts without a local toolchain build. `./waffled up
  --build` builds from source (dev / bleeding-edge) instead. Images publish on a `v*` tag.
- **Operator CLI** (`./waffled admin …`) for break-glass and recovery without the UI:
  reset-password, list/make/revoke-admin, password-login on/off, clear-calendar-error,
  prune-sessions, regenerate-powersync-key, list/delete-household, add-member,
  list-accounts. Runs in-container (host access is the authorization).

#### Accounts, identity & auth
- **First-run setup wizard** (web/server) — create the household + admin account in
  one step; locks once initialized.
- **Built-in email/password login** with rotating single-use refresh tokens and
  transparent 401-refresh (scrypt password hashing, HS256 access JWTs).
- **OIDC SSO** — backend-mediated auth-code + PKCE flow, admin-configured in Settings
  (client secret encrypted at rest), invite-gated (a verified email must match an
  existing member). Optional "disable password login / force SSO" with a break-glass
  env override.
- **Member management** — grant any family profile a login (email ± password) from
  Settings; removing a login revokes sessions.
- **Multi-household accounts** — one human can belong to several households and switch
  between them without re-logging-in (account-scoped tokens; Settings → Households
  switcher; admin-gated additional-household creation).
- **Role-based permissions** — per-role capability grid (adult/teen/kid) for
  `chore.manage`, `chore.approve`, `reward.manage`, `reward.approve`, `goal.manage`;
  editable per household by an admin; `is_admin` stays the superuser. Enforced
  server-side and reflected as render-if-capable gating in the UI (no show-then-403).

#### Kiosk & ambient display
- **Kiosk device pairing** — pair an iPad/tablet to the household via an admin code or
  a one-tap "use this device" promote; a **Netflix-style profile picker** mints a real
  per-person session on tap.
- **Optional per-person PIN** to open a profile (throttled, lockout countdown), plus
  "switch profile", idle return to the picker, and "exit kiosk mode" on the device.
  Single-login (no pairing) stays the default.
- **Idle screensaver** — photo slideshow with crossfade, clock/date/weather/next-event
  chrome, night dimming on a schedule, keep-awake, and a live "Preview" from settings.
  Source selectable (all / favorites / a specific album), speed, and shuffle.

#### Today dashboard
- **Customizable Today dashboard** — cards for agenda, tonight's meal, this week,
  chores, and grocery. Drag-to-reorder in Customize mode, save **for me** (per-user)
  or **for everyone** (family default). iPad uses distinct layout presets
  (Balanced / Agenda / Meals / Goal-focused).
- **Recap and approval banners on Today** — "Did these happen?" goal recap queue and
  "Needs your OK" approvals surface where the family sees them.

#### Calendar & events
- **Native events** — create/edit/delete with multiple participants (per-person
  color, stacked avatars), across Month / Week / Day / Agenda views, with a live
  "now" line on the time grids and a full-screen event detail (location/Directions,
  repeats, notes, timeline).
- **Recurring events** — RRULE creation (Daily / Weekdays / Weekly+days / Monthly
  nth-weekday / Custom), per-occurrence edit scope (this / following / all), and end
  conditions (never / on a date / after N).
- **Two-way Google Calendar sync** — per-household OAuth, inbound poll + outbound
  push (idempotent, retried), per-person write-target, managed in Settings → Calendars.
- **Offline calendar** via PowerSync — local-first reads and queued writes that drain
  on reconnect (on web and iOS).
- **AI calendar cards** — a "Heads up this week" digest and per-event insight, computed
  deterministically server-side so they degrade gracefully with no provider.
- **Countdowns** — "N days until X" merged from three sources (flag an event, a
  standalone item, or member birthdays); Today card + month-grid badge + household
  "N sleeps" toggle.

#### Tasks & chores
- **Chores** — CRUD with assignee and stars/currency, daily instances, complete →
  award, family-chore rings on Today, and a Tasks/Kanban board.
- **Weekly/custom schedules**, **one-off / carry-over tasks** (roll forward until
  done, with an "overdue · since …" badge), **up-for-grabs** claim, and
  **drag-to-reassign** between columns.
- **Parent-approval step** (awaiting → approve/reject before award) and **streaks**
  (🔥 N consecutive days).
- **Photo proof** — per-chore "requires a photo"; capture on complete, a review modal
  (large photo + Approve/Not-yet), auto-delete retention (default 3 days), and a
  stored-proof review/delete gallery.

#### Rewards & economy
- **Stars earn ledger** (append-only) + per-person balances.
- **Rewards catalog** — redeem → parent-approve → ledger debit (balance-guarded).
- **Multi-currency** economy (custom currencies, symbols, colors) with
  **conversions/"Trade"** between currencies.
- **Saving-toward a reward** — pin one reward and see bar/jar progress with "X to go"
  and inline redeem.

#### Goals
- **Goals** — count / total / habit / checklist types, goal **lists** with membership
  (shared vs individual), shared-pool vs each-tracks, create/edit/delete, type-aware
  logging, and backdated logs.
- **Goal detail read-model** — milestone track, hours-by-person, streaks, recent
  activity; named checklist steps and per-type milestones (text).
- **Person profile + family overview** — per-member goals, progress, streaks, and
  balances.
- **Calendar → goal auto-counting** — tag an event "counts toward a goal"; when it
  ends, an editable recap ("Did Soccer happen?") logs progress idempotently. Includes
  recurring-event counting and **smart suggestions** ("might count toward a goal") that
  learn per family.

#### Lists & groceries
- **Custom multi-lists** — sectioned items, quantities, per-item assignees;
  create/rename/delete with cascade.
- **Auto-built grocery board** from the week's dinners — aisle grouping, quantity
  merge, By-aisle / By-meal views, pantry-staples kept off the list, and per-item
  **attribution** ("added by {name}" / "🍽 from meal plan").
- **Re-aisle** any grocery item (section chips + Auto).
- **Cross-surface live refresh** so Today ↔ Lists ↔ Rewards stay in sync without reloads.

#### Meals & recipes
- **Weekly and month meal planners** with a recipe picker and drag-to-swap.
- **Recipes library** (search-all-metadata, multi-select filters, sort) and a
  full-screen **recipe detail** (hero image, metadata chips, servings scaler,
  total/prep/cook time).
- **In-app recipe editor** — author or fully edit recipes (metadata, dietary,
  vegetables, tags, ingredient rows with sections, per-step ingredients and amounts).
- **Paste-markdown import** — paste a recipe (or LLM-generated markdown) → parse →
  review → save. (A `just import-recipes` CLI exists as a dev/seed tool.)
- **Per-recipe overrides** — substitutions and notes that survive re-import and feed
  the substitution-aware grocery build.
- **Cook mode** — step-by-step, wake-lock, recipe overview to jump to any step,
  **per-step timers** (floating dock, alarm), and finish → mark cooked.
- **AI meal features** — "Plan my week / month" (library-only, themes, gaps) and
  metadata auto-fill (cuisine, protein, grounded vegetables, tags).

#### Photos & memories
- **Family wall** — aspect-preserving grid, upload (downscaled JPEG, 10 MB cap,
  capability URLs), multi-upload with caption/album/favorite, drag-and-drop upload
  zone (web), albums, edit (caption/album/date/favorite), multi-select bulk
  move/delete, and per-tile delete.
- **Set an album as the screensaver source** and a photo-only "Play" slideshow.
- Recipe **hero images** use the same upload pipeline.

#### AI capture ("Add anything")
- **Natural-language capture** → event / task / grocery / meal, including parsed
  event recurrence.
- **Pluggable provider** per household (Anthropic / OpenAI-compatible / Ollama) with
  server-only credentials; the UI only offers providers whose key/host the server
  reports present.
- **Instant on-device parse, then upgrade to the LLM** with a provider tag, and a
  **heuristic fallback** so capture works offline / with no provider.

#### Optional modules
- **Module framework** — per-household enable flags in `households.settings.modules`
  gate Today cards, nav, and routes; a **Settings → Modules** tab toggles them
  (Chores/Goals/Meals/Lists/Rewards, plus Pantry and Family Night).
- **Pantry / on-hand inventory** — items with quantities and locations
  (fridge/freezer/pantry), quantity stepper + "used up", drag between locations,
  redesigned list (sidebar, search, sort), and an item-detail sheet.
- **Pantry Open Food Facts integration** — barcode lookup (cached) and camera scanner,
  nutrition + allergen snapshots ("may contain" traces, dietary flags), household ∪
  per-person **allergen warnings** with colored badges, running-low thresholds,
  per-location icons, and item age.
- **Pantry ↔ meals** — "Cook from your pantry" (makeable now, on-hand proteins as
  mains, leftovers, Plan-my-week seeded with soon-to-expire) and the **cook → deplete**
  loop (a "Used from your pantry" confirm sheet decrements/uses-up stock).
- **Family Night** — a recurring family gathering (default Monday) with a fully generic,
  customizable agenda of "parts" that auto-rotate among members (overridable per week),
  a Today card with per-part person pickers, an admin agenda/day/time editor, and an
  optional weekly calendar event.
- **Public API keys + scopes** — issue `waffled_…` keys (`x-api-key`) with
  `<resource>:read|write` scopes for external integrations, managed in a
  Settings → API Keys tab (generate / scope / reveal-once / revoke); layered over the
  in-route capability matrix, with sensitive paths never exposed.

#### Notifications (iOS)
- **iOS local event reminders** driven off the on-device events mirror (fire offline /
  when closed, 64-pending cap), with Snooze / View actions and per-user settings
  (lead time, all-day hour, my-events-only).

#### Weather
- **Live weather** on the kiosk topbar and Today/screensaver via Open-Meteo (no API key).

#### iOS / iPadOS app
- **Universal native app** — one binary that adapts by idiom: an iPhone
  *personal-planner* experience and an iPad *family-hub* experience (left nav rail,
  wide layouts, the counter screensaver) over a shared SyncManager/WaffledAPI data layer.
- **Native auth** — email/password + OIDC SSO (Keychain token store, 401-refresh,
  `ASWebAuthenticationSession`), and About settings (version + editable server address).
- **Offline-first calendar** via the PowerSync Swift SDK (persons/events/participants/
  households mirrored to on-device SQLite; queued writes drain on reconnect).
- **Native media** — `PHPicker` upload, a Photos tab (gallery / add / detail / edit),
  and the iPad screensaver (slideshow + Ken-Burns toggle).
- **iPad shared-kiosk mode** — profile picker + per-person PIN as an opt-in.
- **Chore photo-proof**, capability-based permission gating, and a role permissions
  matrix editor (admin).
- Shared iOS design-system primitives (loading, badges, tiles, CTAs, field cards) for
  UI consistency across screens.
- **Calendar Countdowns** — a Today card + month-grid badges counting down to flagged
  events, standalone items, and members' birthdays, with a "N sleeps" wording toggle.
- **Pantry module** — on-hand inventory (locations, quantities, "used up"), Open Food
  Facts barcode/type lookup (nutrition + allergen + dietary snapshots), allergen warnings,
  item age, **cook → decrement**, and **Cook-from-pantry** (recipes makeable now); a
  **Settings → Pantry** editor (locations, per-location icons, running-low / item-age
  thresholds, allergen avoid-list) and a Pantry Today card (honors "show on Today").
- **Family Night module** — a Today card (per-part person pickers over an auto-rotating
  agenda) + a **Settings → Family Night** editor (weekday · time · calendar toggle · parts).
- **Customizable iPad nav rail** — a per-device picker (Today + Calendar pinned, choose up
  to 5 more) with everything else in a new **"More"** hub.
- **Settings reorganized** into **Account · Family · System** tiers (mirroring web);
  "Accounts" → **Households**; **Display & Kiosk** split into "This iPad" (device-local)
  vs "Family displays" (household-wide); the Family list ordered to match Modules.
- **Kinnook app icon** + a cold-launch bouncing-logo splash on the warm-white canvas.

#### Observability & operations
- **Structured JSON logging** + per-request access log with a request id.
- **Deep `GET /api/health`** (db + pool, migrations, scheduler snapshots, calendar push
  backlog + stale calendars, media writability, build sha) and an enriched public
  `/healthz`.
- **Settings → System Health** admin panel (live, polls `/api/health`) with actionable
  hints, and **`./waffled doctor`** for an in-container health report.
- **Background job run registry** (last-run / duration / error / run count per
  scheduler) and baked **build provenance** (git sha + build time).
- **OpenTelemetry** traces + metrics (OTLP, off by default) and an all-local
  Grafana/OTEL stack via `./waffled observability up`.
- **Automatic backups (local + offsite) & restore.** A `backup` sidecar dumps the
  database nightly (`BACKUP_TIME`) into the `waffled_backups` volume — on by default,
  zero-config — pruned after `BACKUP_RETENTION_DAYS`. Optional offsite copy to any
  S3-compatible store (`BACKUP_S3_*` — AWS S3 / Backblaze B2 / Cloudflare R2 / MinIO),
  optional media archive (`BACKUP_INCLUDE_MEDIA`), and a custom target folder
  (`BACKUP_HOST_PATH`). `./waffled backup [list]` runs one on demand; `./waffled restore
  <file>` does a confirmed, app-stopped, single-transaction restore. Each run is recorded
  in `backup_runs` and surfaced by the `backup` health check (degraded when a run failed
  or the last success is >48 h old). See the Backup & restore docs.
- **CI runs the test suites.** GitHub Actions runs the api (Testcontainers) + web
  (vitest) suites and typechecks on every PR and push to `main`.
- **In-app update notifier.** Settings → System Health shows whether a newer GitHub
  release is available (`UPDATE_CHECK_REPO`, cached 6 h), with an admin toggle and an
  `UPDATE_CHECK_ENABLED` operator kill-switch (no outbound call when off).
- **Healthchecks on every default service** — added caddy + lgtm, so `docker compose ps`
  (and `./waffled status`) is all-green.
- **Release automation.** A version tag (`v*`) now cuts a GitHub Release (auto notes +
  `example.env`) and publishes all three images (api, caddy, backup) to GHCR.

### Changed
- **Licensed under AGPL-3.0** (`LICENSE`); added `SECURITY.md`, `CONTRIBUTING.md`,
  `CODE_OF_CONDUCT.md`, and upgrading/troubleshooting guides.
- **Documentation site** — user/operator docs now live in a searchable Astro Starlight
  site under `website/` (moved out of `docs/`; engineering docs stay in `docs/`), deployed
  to GitHub Pages by `.github/workflows/docs.yml`.
- **Route authorization refactored** into composable per-route guard wrappers
  (`tenantRoute` / `adminRoute` / `capRoute`), replacing ~135 routes' copied
  `requireTenant` + inline capability boilerplate (net −160 lines); handlers now
  receive the resolved tenant, and guards stash `householdId` for the access log.
- **Onboarding state moved server-side** — the post-setup "Getting started" checklist
  is tracked in `households.settings.onboarding`, so it follows the household across the
  admin's devices instead of living in one browser's localStorage.

### Removed
- **Cloud/Terraform/Auth0/AWS plan dropped** in favor of the self-hosted (Immich-style)
  Docker Compose + built-in-auth/OIDC direction (2026-06-20 pivot).
- **Legacy `credentials` auth table dropped** (superseded by the accounts model); no
  unused auth table ships at GA.

### Security
- OIDC client secret and Google Calendar refresh tokens are **encrypted at rest**
  (AES-256-GCM).
- Refresh tokens are **opaque, single-use (rotating), and stored sha256-hashed**;
  passwords use scrypt.
- Media is served via **unguessable per-household capability URLs** (Caddy serves the
  blobs directly; the API is out of the read path).
- API keys are stored **sha256-at-rest**, revealed once, and scoped; only paths in the
  scope catalog are reachable by key auth (auth/kiosk/permissions/key-mgmt/PowerSync are
  never exposed).

### Deprecated
- _Nothing yet._

---

## Release process

This project keeps a **rolling `[Unreleased]` section** that is updated as PRs land, and
cuts versioned releases by tagging.

**As work lands:** add a bullet under the right category in `[Unreleased]`. A changelog
is for users and operators, not a commit log — **synthesize** related commits into one
feature-level entry, grouped by product area, and **omit pure-internal churn** (docs,
tests, tooling, and refactors with no user-visible effect).

**Before cutting a release:** run **`./waffled release check`** on `main`. It refuses a dirty,
diverged, or stale checkout; checks that the current API, web, Compose, and iOS versions agree;
requires user-facing notes under `[Unreleased]`; and runs the CLI, migration, API, web, browser
(when configured), docs, Docker E2E, and locally available iOS checks. It does not bump versions,
commit, or tag anything; build tools may refresh ignored local artifacts.

Those checks run in **lanes** rather than one serial column, because a release is cut on your own
machine and there is no reason to leave its cores idle. **Phase 1 runs the iOS and browser tests
alone**, then **phase 2 runs the `docker`, `web` and `misc` lanes in parallel**, grouped by the
resource each contends for. Those two are deliberately not overlapped: on a saturated machine the
iOS Simulator does not just run slowly, it dies outright (`Failed to launch app … Mach error -308
(ipc/mig) server died`), and Playwright runs a real browser with retries off — both fail the
release for reasons unrelated to your code. Each lane buffers its output and prints it whole, so
lanes appear one after another rather than interleaved; a heartbeat marks elapsed time while they
run, and every step reports its own wall time. Ctrl-C stops the lanes and their children.

**A run that fails ends with a `Release checks failed:` summary naming each failed step** — checks
deliberately continue after a failure so one pass surfaces everything, which means the culprit may
be thousands of lines above. A lane that *dies* (OOM, SIGKILL) is itself reported as a failure, so
an interrupted run can never be mistaken for a passing one. If you see neither that summary nor
`All available release project checks passed.`, the run did not finish.

**To cut a release:** run **`./waffled release X.Y.Z`** locally on `main`. It repeats the checks
before changing anything, then in one commit it:
1. Reviews the `[Unreleased]` notes with you (**requires at least one entry**), dates the
   section `## [X.Y.Z] - YYYY-MM-DD`, opens a fresh `## [Unreleased]` above it, and adds the
   compare link.
2. Bumps the version to match the tag everywhere the repo, the published images, and a fresh
   clone's generated `.env` must agree: `apps/api/package.json`, `apps/web/package.json`,
   **`WAFFLED_VERSION`** in `infra/compose/.env.example` (the pinned GHCR image tag that
   `./waffled up` pulls), and iOS `MARKETING_VERSION` in `apps/ios/project.yml`.
3. Commits `release: vX.Y.Z`, tags it, and prompts to push. The pushed `v*` tag triggers
   [`.github/workflows/publish-images.yml`](.github/workflows/publish-images.yml), which builds
   and pushes the multi-arch `waffled-api` / `waffled-caddy` / `waffled-backup` images to GHCR
   (semver + `major.minor` + `latest` tags); the `main` push triggers the iOS Xcode Cloud build.

After the run, set the GitHub Release notes to the released section:
`gh release edit vX.Y.Z --notes-file <file>`. Never hand-bump versions or move a published
tag — the command is the single source of truth so nothing drifts out of sync.

**Versioning** follows [SemVer](https://semver.org/): breaking API/data-model or
self-host changes bump **MAJOR**, backward-compatible features bump **MINOR**, and
fixes bump **PATCH**. Pre-1.0, expect **MINOR** to carry the weight of feature work.

**Commit prefix → changelog category** (this repo uses conventional-commit-ish
`type(scope): summary`):

| Commit prefix                      | Changelog category                           |
| ---------------------------------- | -------------------------------------------- |
| `feat`                             | **Added**                                    |
| `fix`                              | **Fixed**                                     |
| `refactor` / `perf` / `chore`\*    | **Changed** *(only if user/operator-facing)* |
| `docs` / `test` / internal `chore` | *omit* (internal churn)                       |
| _(removals / deletions)_           | **Removed**                                   |
| _(security-relevant changes)_      | **Security**                                  |
| _(soon-to-be-removed features)_    | **Deprecated**                                |

\* Most `chore`/`refactor`/`test`/`docs` commits are omitted; include one only when a
user or operator would notice the result.

[Unreleased]: https://github.com/kevinpsites/waffled/compare/v0.18.3...HEAD
[0.18.3]: https://github.com/kevinpsites/waffled/compare/v0.18.2...v0.18.3
[0.18.2]: https://github.com/kevinpsites/waffled/compare/v0.18.1...v0.18.2
[0.18.1]: https://github.com/kevinpsites/waffled/compare/v0.18.0...v0.18.1
[0.18.0]: https://github.com/kevinpsites/waffled/compare/v0.17.2...v0.18.0
[0.17.2]: https://github.com/kevinpsites/waffled/compare/v0.17.1...v0.17.2
[0.17.1]: https://github.com/kevinpsites/waffled/compare/v0.17.0...v0.17.1
[0.17.0]: https://github.com/kevinpsites/waffled/compare/v0.16.1...v0.17.0
[0.16.1]: https://github.com/kevinpsites/waffled/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/kevinpsites/waffled/compare/v0.15.3...v0.16.0
[0.15.3]: https://github.com/kevinpsites/waffled/compare/v0.15.2...v0.15.3
[0.15.2]: https://github.com/kevinpsites/waffled/compare/v0.15.1...v0.15.2
[0.15.1]: https://github.com/kevinpsites/waffled/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/kevinpsites/waffled/compare/v0.14.3...v0.15.0
[0.14.3]: https://github.com/kevinpsites/waffled/compare/v0.14.2...v0.14.3
[0.14.2]: https://github.com/kevinpsites/waffled/compare/v0.14.1...v0.14.2
[0.14.1]: https://github.com/kevinpsites/waffled/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/kevinpsites/waffled/compare/v0.13.1...v0.14.0
[0.13.1]: https://github.com/kevinpsites/waffled/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/kevinpsites/waffled/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/kevinpsites/waffled/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/kevinpsites/waffled/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/kevinpsites/waffled/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/kevinpsites/waffled/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/kevinpsites/waffled/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/kevinpsites/waffled/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/kevinpsites/waffled/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/kevinpsites/waffled/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/kevinpsites/waffled/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/kevinpsites/waffled/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/kevinpsites/waffled/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/kevinpsites/waffled/compare/v0.2.3...v0.3.0
[0.2.3]: https://github.com/kevinpsites/waffled/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/kevinpsites/waffled/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/kevinpsites/waffled/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/kevinpsites/waffled/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kevinpsites/waffled/releases/tag/v0.1.0
