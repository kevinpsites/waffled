---
title: Meals & recipes
description: A recipe library plus weekly and monthly meal planning that auto-builds the grocery list and drives a guided, step-by-step cook.
---

![The weekly meal plan — dinner cards with this week's picks, today's dinner outlined with Start cooking, and the Grocery list button](/screenshots/meals.png)

Meals is your recipe library and your planner in one — pick what's for dinner on a weekly or monthly grid, and Waffled turns the plan into an aisle-sorted grocery list and a hands-free, step-by-step cook. It answers "what's for dinner" and then carries you all the way from the plan to the pan. 🍽️

## Highlights

- 🗓️ **Weekly and Month plan** — dinners as photo cards with this week's picks (reroll or lock them), **Start cooking** on tonight, **Mark cooked** on a past night, and a **Grocery list** button with what's left to buy; drag-to-swap on either view. Meals opens on the **Plan**; switch to the **Cookbook** at the top. See [The Plan](#the-plan).
- 📚 **Cookbook** — browse like a streaming app: tonight's meal up top with **Start cooking**, then rows of photo cards (Recently viewed, your meals, To try, each of your collections, Haven't made lately, Never cooked). Filters narrow every row at once, **Edit rows** reorders or hides rows for the whole household, and **See all** opens any row as a searchable grid. See [The Cookbook](#the-cookbook).
- 📖 **Full-screen recipe detail** — a full-width photo, then a title band with **Mark cooked**, **Add to collection** and **Start cooking**; a servings stepper that scales the steps' amounts too, a **US / Metric** switch, your notes and cook log, **Pairs well with**, and the meals that include the recipe. See [The recipe page](#the-recipe-page).
- 🔎 **Recipes library** — search across everything, multi-select filters, and sort; a **🆕 New** tag + filter surfaces recipes you've never cooked (cooked count is zero).
- ✏️ **In-app recipe editor** — metadata, ingredients, and steps, with per-step ingredient amounts and ingredient **sections** you can drag items between. Set a photo by URL or upload, and **remove it** with the trash button next to the photo (delete-recipe is web-only). Quantities take fractions the way recipes are written — `1/2`, `1 1/2`, `⅛` — and come back out as the fraction you typed rather than a decimal.
- 🛒 **Add to grocery, your way** — "Add to grocery" opens a picker so you can add all of a recipe's ingredients or just the ones you're missing. With [Pantry](/features/pantry/) on, anything it finds on your shelves starts **unchecked** (and the picker says how many); staples stay checked but are marked "likely on hand" so you can drop what's already in the cupboard. See [Pantry-aware shopping](/features/lists/#pantry-aware-shopping).
- 📋 **Paste-markdown import** — drop in a markdown recipe, and Waffled parses it to fill the editor before you save.
- 🔀 **Per-recipe overrides** — ingredient substitutions that feed the grocery build, plus per-step and whole-recipe notes.
- 📝 **Two kinds of notes** — editing a recipe gives you **Recipe notes** (the recipe's own, what a re-import rewrites) and **Your notes** (your household's, kept across re-imports) in separate boxes, so a personal note never ends up in the recipe itself.
- 👨‍🍳 **Cook mode** — step-by-step with the screen kept awake, the step's ingredients in a tick-off column on the left (under the step on a phone), a recipe overview to jump between steps and ingredients, and **Mark cooked** on the last step with a note and ratings.
- ⏲️ **Per-step timers** — set them in the editor; in cook mode they ride along in a floating dock with a looping alarm (and a local-notification fallback). Need one on a timer-less step? Spin up an on-the-spot timer with wheel pickers — it's ephemeral.
- 🧺 **Auto-built groceries** — the week's dinners become a shopping list that honors your substitutions (see [Lists & groceries](/features/lists/)).
- ✨ **AI "Plan my week/month"** — draws only from your library, works to a theme, and fills the gaps; on any night you can **choose it yourself** instead, in the same Cookbook picker the Plan uses (a recipe, a saved meal, Eating out, Leftovers, Try something new, or a dish typed as is); **"Try New Recipe"** (a "Try something new" toggle plus "Dishes to try" chips) nudges the plan toward novelty, and AI metadata auto-fill guesses cuisine, protein, vegetables, and tags.
- 🍽️ **Meal Builder** — build one meal out of several recipes (a "plate"), then schedule it or shop for it. See [Building a meal](#building-a-meal).
- 🍳 **Meal types & placeholders** — breakfast / lunch / dinner / snack (default dinner), plus placeholder entries; the month planner drafts a rotation pool spread across nights, filling only the empty slots.

## Where it works

| Surface | Support |
|---|---|
| Web / Kiosk | ✅ |
| iPhone | ✅ |
| iPad | ✅ |

Recipe delete and paste-markdown import are web-forward; mobile edits most fields and cooks fine. On **iPad**, tapping tonight's dinner from the Today view opens it full-screen — the recipe, or the whole meal when a plate is planned.

## The Plan

The **Plan** is your week (or month) of meals.

- **Dinner cards** show the whole meal: its recipes, and for a meal with a "one from a pool"
  dish (say, a green veg), this week's pick. **Reroll** draws another, **Swap once** picks
  one yourself for that night only, and **lock** keeps it when you use **Reroll unlocked
  picks** (in **Plan my week**'s ▾ menu), which re-draws every unlocked pick from today to the
  end of the week.
- **Today** is marked on the day header, and tonight's dinner has **Start cooking**. A past
  night shows **Cooked**, or offers **Mark cooked** — the same date, note and ratings sheet as
  the recipe page, dated to that night.
- **Leftovers, eating out and notes** are quiet tinted cells, so cooking nights stand out.
- **Dinner** always shows. Breakfast, lunch and snack rows appear once the week has one. To
  start one, use **＋ Breakfast**, **＋ Lunch** or **＋ Snack** under the grid (it puts an empty
  row up for that week), or the **＋** on a day's header for one day. On a phone, use the day
  card's **＋**.
- **The header**: the **Plan | Cookbook** switch, the dates (‹ › to move; off this week, tap
  the dates to jump back), a **Week / Month** menu, and **Plan my week**. **Grocery list** shows how much is left to buy for the week you're looking at and opens that
  week's list. It's hidden when Lists is turned off.
- **Month** shows each night's dinner, its pick (with a lock when locked) and whether it was
  cooked. On iPhone it's a compact calendar: tap a day to see its dinner below.
- **Tap an empty night** to pick from your Cookbook: the same rows, filters and search, with
  **Eating out**, **Leftovers**, **Try something new**, **New recipe** and **New meal** at the
  top. Tap a card to plan it. **Eating out** asks where you're eating, **Leftovers** what's left
  over and **Try something new** what you want to try; each line is optional and shows on the
  night's card. For a dish that isn't in a recipe, type it in the search and pick **Plan "…"
  without a recipe** (on iPhone and iPad, **Name it yourself**). Changing a night also offers
  **Clear this night**. Weekly Planning's Meals step opens this same picker.
- Each planned card's **⋯** menu opens it, **Change**s it (the same picker) or **Remove**s it.
  Drag a meal to another slot to swap.

## The Cookbook

Switch Meals to **Cookbook** to browse everything you can cook.

- **Tonight** sits at the top: the meal on your plan with **Start cooking**, and **Reroll** when
  the meal has a dish that changes each week (say, one green veg picked from a tag). With
  nothing planned, it suggests something you've cooked recently. Swipe it (or use the arrows
  and dots) to see every other dinner planned this week.
- **Rows** follow: Recently viewed, your saved meals, **To try** (recipes you captured but
  haven't decided to keep — "Keep it?" once you've cooked one, "Planned Fri" when it's on the
  plan), one row per **collection**, **Haven't made lately** and **Never cooked**.
- **Filters** — Everything / Recipes / Meals, course, cuisine, tag and rating — narrow every
  row at once. **Search** looks through recipes and meals together (or only one, when the
  filter says so). **Browse all** and each row's **See all** open a grid whose title switches
  between every shelf and collection, with search and sort.
- **Edit rows** reorders or hides rows. The order is shared by the whole household.
- **Collections** are your own groupings (Weeknight, Company's coming). Make one with
  **New collection** at the bottom of the page (on iPhone and iPad, the ＋ too), and add to
  it with the dashed tile at the end of its row or from any recipe's **Add to collection**.
  The dashed tile opens the Cookbook itself, so you can pull from any shelf, another
  collection or a search: each tap adds the recipe or meal (it shows **✓ Added**), and
  **Done** closes it. A meal shows up in every collection its recipes are in.

## The recipe page

- **Mark cooked** asks for the date (today by default), an optional note, and optional
  **taste / filling / cost** ratings from 1 to 5. The title band shows the latest ratings
  and how often you've made it; the full history is the **cook log** under **Your notes**,
  where you can edit or delete a cook.
- **Servings** scales every amount, including the ones on the steps. **US / Metric** under
  the ingredients converts volumes and weights; your choice is remembered on this device.
- **Pairs well with** notes what goes with a recipe — another recipe, or a tag like
  "Green veg". **Edit pairings** searches your recipes or adds a tag, and suggests recipes
  you've actually cooked on the same night. Pairings are only notes: nothing is added to a
  meal until you build one.
- **Meals that include this** lists your saved meals with the recipe in them and ends in
  **Build a meal around this**.
- **Edit** covers everything the page shows: the **course** (Main, Side, Dessert or Snack —
  it decides where the recipe files in a meal and what Plan my week reaches for), the
  **collections** it's in, its tags, cuisine and other details, where it came from, and
  whether it sits on **To try**.
- A recipe on your **To try** shelf shows a band at the top: **Keep** moves it into your
  cookbook for good, **Discard** deletes it.

### To try

**To try** is where new recipes wait until you've made them. Open it from the Cookbook's
To try row (**See all**).

- **Quick capture** adds a recipe from a photo or a description (when AI import is set up),
  or lets you type it in. Anything you add to the app lands in To try; switch **Save to To
  try** off in the editor to put a recipe straight into your cookbook.
- **Cooked · decide** lists the ones you've made: **Keep**, **Edit, then keep** (your edit
  replaces the imported version; the source is kept) or **Discard**.
- **Not cooked yet** offers **Plan**, or says when it's planned ("Planned Fri").
- To-try recipes are never picked for a shuffled slot until you keep them.

## Building a meal

Most dinners aren't one dish. **Meal Builder** puts a whole meal together — a main, a
couple of sides, maybe a dessert — and treats it as one thing you can plan, shop for and
cook.

Start one from the Cookbook's **＋ → New meal**, or from the dashed **Build a meal around
this** tile at the bottom of any recipe ("Add to a meal" on a side dish), which seeds the
plate with that recipe. Then:

- **Add dishes** — on web, drag a recipe from the library panel onto Main, Sides or
  Dessert; everywhere, tap **＋ Add a main / side / dessert** on a slot and pick one.
  Once a dish is on the plate you can **drag it between roles** — on iPhone and iPad,
  press and hold it and drop it under another heading (an empty role shows a
  "Drag a dish here" slot to aim at, once there's something to drag). The library's
  Sides / Mains / Desserts tabs sort recipes by their `mealType` and `category`
  (salads, sides, appetizers, breads and soups read as sides; anything untagged reads as
  a main), and tapping a slot's ＋ names a *destination*, not a filter — a main makes a
  perfectly good side.
- **Serves** — meal-level, so scaling the meal scales every dish with it.
- **Who cooks** — per dish, so a four-dish meal can have four cooks. Leave it as
  "whoever" and nobody is named.
- **Keep in library** — a toggle, applied the moment you flip it. On, the meal is
  reusable: it shows up in the recipe library and the planner's picker. Off, it stays
  exactly where it already is — nothing is deleted, and a scheduled meal stays scheduled.

### Fixed or shuffle

Each slot on a meal is **Fixed** (always the same recipe) or **Shuffle** (one or more picked
from a pool each time you plan it):

- A pool is a **tag** ("Green veg"), a **collection**, or a short list you pick by hand (type
  to search the tags and collections). Set
  how many to pick, and leave **Avoid last pick** on so the same side doesn't come back
  twice in a row.
- Switching a dish to Shuffle starts a pool from its tag; switching back asks which recipe
  to keep.
- **Extras** sit beside Main, Sides and Dessert for the things that aren't really a course.
- **Suggested for new slots** offers recipes and tags from the main's **Pairs well with**,
  as a fixed dish or a shuffle.
- **Past nights** lists when you planned the meal, what it picked and your note.

Picks are drawn when you plan the meal, so the grocery list is always complete. On the Plan,
**reroll** or **lock** a pick, or **Swap once** to change just that night (on the web, from
the meal's **This night** panel; on iPhone and iPad, from the pick itself). Swap once, and
changing or keeping a dish in the Meal Builder, open your Cookbook held to recipes: its
shelves, filters and search, plus **New recipe**. Editing the meal never changes nights
already planned.

### Scheduling it, or just shopping for it

Two different things, and you can do either or both:

- **Schedule meal** puts it on a day and slot. It fills that slot in the planner, goes on
  the calendar as one event, and its ingredients come into that week's grocery list with
  the weekly rebuild.
- **Add plate to list** only does the shopping. Nothing is scheduled and nothing appears
  on the calendar — the ingredients simply land on the list, marked as an off-plan add so
  the weekly rebuild never wipes them. Changed your mind? Take it back off with the ×
  next to the meal in the grocery week rail, or **Remove** in its By-meal section.
  Anything the week's actual plan still needs stays on the list.

You can also start from the night instead of the meal. Anywhere you'd pick a recipe for a
dinner, your saved meals are listed beside your recipes: the week and month planner's
"plan a dinner" sheet, **Choose a recipe or meal yourself** in Plan my week / month (the
same Cookbook picker as the Plan), and Weekly Planning's Meals step. This works on the web, iPhone and iPad. Picking one schedules
a copy, so tweaking that night never changes the meal in your library.

In the grocery list's **By meal** view a meal's items group under its name, badged
**Unscheduled** when it isn't on a night, with a dot on each row in the meal's colour. An
ingredient two meals both want is still one row with one checkbox — it lists under
whichever meal claimed it first, and the other says where it went.

Every item also says where it came from under its name: the recipe, "Shrimp night ·
shuffled side" for a pick, or "Combined from 2 recipes". This week's picks are marked in the
By meal view.

### Cooking it

**Start cooking** opens cook mode for the whole plate: tabs across every dish, with one
shared timer dock. A timer you start on the rice keeps running while you read the chicken
steps, and each dish remembers its own place, so moving between them never loses where
you were. Timers are named for their dish, so the dock — and the alarm on your lock
screen — tells you which pan is beeping.

Tapping a timer takes you to that dish and that step. On iPhone and iPad it also leaves a
**"Back to step 6 · Roast Chicken"** pill under the tabs, which puts you back exactly
where the timer pulled you from. It stays until you use it or dismiss it with its ×,
because a timer going off is precisely when you get distracted — and it covers the case
no tab can, where the timer belongs to the dish you were already reading.

Each tab shows how far along its dish is ("Step 2 of 5", "Not started", "✓ Done") and any
timer running. The first step shows your note from last time.

The last step of the last dish is **Mark cooked**: it asks for the date, a note and taste /
filling / cost ratings. Started from the Plan, it logs the whole night once, picks included;
started from the meal or a recipe, it logs each dish.

Start it from the meal itself, from tonight on the Plan or the Cookbook, or from tonight's
card on the Today screen.

### What's left to buy

Every dish shows how many of its ingredients you still need, and tapping that count opens
the actual names — same on the recipe screen. With the [Pantry](/features/pantry/) module
on, those are specifically the ingredients your pantry doesn't already cover; with it off,
it's everything non-staple.

## Recipe markdown & timers

Paste-markdown import (**Use template** / **See example** in the editor) reads a plain-markdown recipe. Two step-level extras are worth knowing:

- **Per-step ingredients** — an `**Ingredients:**` sub-line under a step lists just what that step needs.
- **Per-step timers** — a `**Timer:**` sub-line (mirrors `**Ingredients:**`) declares the cook-mode timer for that step. The duration is written in plain language and parsed into seconds; the `**Timer:**` markup is stripped from the displayed step.

```markdown
1. Bread the chicken.
   **Ingredients:**
   - 2 eggs
   - 1 cup breadcrumbs

2. Pan-fry until golden, about 4 minutes a side.
   **Timer:** 4 minutes
```

Durations accept minutes / hours / seconds and compound or short forms — `20 minutes`, `1 hour 30 min`, `1.5 hrs`, `90s`. You can also drop a timer **inline** anywhere in the step text as `{timer: 20 minutes}` (equivalent, also stripped). Parsed timers become the per-step timer in [cook mode](#highlights), and the in-editor **Use template** / **See example** both include a `**Timer:**` line to copy. This works the same on web and iOS (iOS uses the same server-side parser).

## Which day your week starts on

**Settings → Family & People → Week starts on** (Sunday or Monday) sets the day every
household week is cut on, and the meal planner follows it: the weekly grid runs from
that day, the monthly grid leads with that column, and the "Plan my week / Plan my
month" review groups its nights the same way. Scheduling straight from a recipe or a
saved meal follows it too, so the "This week" you pick there is the same seven days the
planner is showing.

It matters for more than the layout. The [grocery list](/features/lists/) is keyed by
the household's week, so the planner and the list have to agree on where a week ends —
if they don't, a planned week straddles two grocery weeks and only one of them gets
built. Change the setting and the planner re-cuts immediately on every device.

The setting is household-wide, not per-device: the [calendar](/features/calendar/)
grids and the goal heatmaps follow it too, on every screen.

## Settings

**Settings → Meals** holds the meal-calendar toggle (`addToCalendar`), push-to-Google (`pushToGoogle`), and your per-meal-type default times — breakfast 08:00, lunch 12:00, dinner 18:00, snack 15:00.

It also has an optional **thaw reminder** (`prepReminder`, off by default): a same-day calendar nudge — at a time you choose (default 08:00), for the meal slots you pick (dinner out of the box) — to pull the protein/ingredients out of the freezer for that day's planned meal. When meal-calendar push-to-Google is on, the reminder syncs to Google too.

## Module

Meals is an **optional module** (`meals`, default **on**), toggled in **Settings → Modules**. Turn it off and the planner, library, and cook mode disappear together.

## Notes

- 🌉 **Meals ↔ calendar bridge** — a planned entry can get a companion calendar event (`origin='meal_plan'`) so meals show up on the [Calendar](/features/calendar/) and can optionally push to Google.
- 🧺 **Groceries flow through [Lists & groceries](/features/lists/)** — the auto-build reads the week's dinners and applies your recipe substitutions.
- ✏️ **Some edits are web-forward** — recipe delete and paste-import parsing live on the web; mobile still edits most fields.
- 🚧 **Conversational recipe AI is planned** — "make it gluten-free" tweaks and photo → recipe capture aren't shipped yet.
