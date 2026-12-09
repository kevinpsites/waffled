# Cookbook + Plan redesign — plan

Status: **in progress** — PR A (data + API) underway; PRs B–E stacked on it and merged together.
Design source: the `cookbook-redesign-handoff` package (README + hi-fi/lo-fi mocks for iPad,
iPhone and, by extension, desktop web), handed off 2026-12-02.

## The idea in one paragraph

The recipes + meal planning area becomes two destinations, **Plan** and **Cookbook**. The
Cookbook browses like a streaming app (a hero for tonight, then horizontal shelves of photo
cards); a recipe or meal opens full screen. A **meal** stops being a fixed plate and becomes a
**template** of slots, some fixed and some "pick N from a pool", and a **planned night** is an
instance of it whose picks can be rerolled, locked or swapped for that night only. Recipes gain
a cook log with ratings, "pairs well with" notes, real many-to-many collections and a "To try"
inbox for captured recipes.

## Decisions

Locked with the product owner on 2026-12-02.

| # | Decision |
|---|---|
| 1 | Develop against the `:8081` demo stack ("The Seinfelds"). |
| 2 | Five **stacked** PRs (A data+API → B Cookbook → C recipe detail → D Plan → E lo-fi screens), merged together; none ships alone. |
| 3 | Screens the handoff did not design are designed in house style and **listed in each PR** for review (see *Screens designed without a mock*). |
| 4 | **Course** is `main` / `side` / `dessert` / `snack`. "Base" (rice, noodles, bread) is a **tag**, not a course; "extra" (sauce, dressing, bread) is a **slot role** only. Backfilled from `meal_type` (full-meal → main), then `category` (snack, dessert), else main. |
| 5 | The free-text `recipes.collection` (source folder) seeds real collections; the column stays as ingest provenance. |
| 6 | The old single `recipes.rating` was never settable in any UI, so it is dropped. Ratings now live on the cook log. **`cooked_count` is kept** (the log starts from now, it does not backfill history). |
| 7 | Existing meal-builder plates become meals with all-fixed slots, with no change in behavior. |
| 8 | Leftovers / eating out / notes become a typed `kind` on plan entries, backfilled by the same title patterns the web uses today. |
| 9 | Existing recipes count as kept. New captures default to **To try**, with an option to skip it when adding. |
| 10 | Pool picks happen **when the meal is planned**, so the grocery list is always complete. "Reroll unlocked" re-picks everything not locked. |
| 11 | The "In rotation" shelf is replaced by the existing **Recently viewed** (`recipe_views`, per person). "Haven't made lately" and "Never cooked" stay. |
| 12 | Pairings have no Base/Side role menu; the slot is inferred from the paired recipe's course. |
| 13 | The coral button reads **Start cooking**; the experience is still Cook mode. |
| 14 | Week grid: empty Breakfast / Lunch / Snack rows collapse to a thin strip. Later (PR E follow-ups): they don't show at all until the week has one. |
| 15 | No grocery shortcut in the Cookbook header. The recipe page's add-to-grocery cart stays. |
| 16 | Grocery stays in Lists; Plan gains a "Grocery list · N" button. |
| 17 | iPhone: Plan / Cookbook is a switch at the top of the Meals tab; Week / Month move inside Plan. |
| 18 | ~~Weekly Planning's meals step keeps reusing the library picker.~~ Reversed 2026-12-08: it opens the Plan's own day picker (`CookbookPicker` / `PlanPickerSheet`), so a night is planned the same way from either; so do the planners' (Plan my week / month, "Plan the rest") "choose it yourself", whose cards carry `kind` / `detail`. Swap once and a Meal Builder dish's Change / Make it fixed open it held to recipes (no meal shelves, no type switch, New recipe only); Add to collection opens it too, as a tap-to-add picker (each tap adds, the card shows ✓ Added, Done closes). Only the hand-picked pool keeps its own checklist, on both platforms. |
| 19 | Cookbook row order + hidden rows are **per household** (`households.settings.cookbook.rows`). |

## Data model (PR A, migration `0110_cookbook.sql`)

Everything is additive except dropping `recipes.rating`; existing readers of `meal_recipes`
keep working.

- **`recipes.course`** (`main|side|dessert|snack`, not null, default `main`) and **`recipes.to_try`** (bool,
  default false). A To-try recipe that has been cooked shows "Keep it?"; Keep clears the
  flag, Discard deletes the recipe.
- **`recipe_cooks`**: the cook log. One row per "Mark cooked": `cooked_on`, optional `note`,
  `taste` / `filling` / `cost` (1–5, each optional), the plan entry it came from, who logged
  it. The recipe's displayed rating is the **most recent cook that carried that rating**
  (one set per household, history kept).
- **`recipe_pairings`**: a recipe pairs with another recipe *or* a tag (exactly one).
  "Cooked with it before" suggestions are derived from nights the two shared a planned meal.
- **`collections`** + **`collection_items`**: user-made groupings holding recipes and/or
  meals. A meal also *inherits* the collections and tags of its fixed recipes.
- **Template vs night.** Scheduling a saved meal already **copies** it (meal-builder
  decision: next week's edit must not rewrite last week), so the copy *is* the planned
  night's instance. New **`meals.template_id`** points a copy back at its template (backfilled
  by name for existing copies); it drives "avoid last pick", the template's cook count and
  past nights. "Swap once" is an edit of the copy's dishes, which never reaches the template.
- **Meal slots.** `meal_recipes` stays as the **fixed** slots. **`meal_pool_slots`** adds
  "pick N from a pool" slots: `role`, `pick_count`, a pool (a tag, a collection, or a
  hand-picked recipe list) and `avoid_last_pick`; a copy's slots carry `source_slot_id`.
  Pools leave out deleted and To-try recipes; an empty pool yields no pick, not an error.
- **`meal_pool_picks`**: a slot's chosen recipes (`pick_index`, `recipe_id`, `locked`). Picks
  live on the instance meal, so they move with it when a night is dragged elsewhere.
- **`meal_plan_entry_dishes`** (view): the one expansion of a planned night into recipes:
  a direct recipe, or its meal's fixed recipes plus its picks. The week grid, grocery
  rebuild, calendar title, the entry lookup and cook logging all read it.
- **`meal_plan_entries.kind`** (`recipe|meal|leftovers|eating_out|try_new|note`) and
  **`detail`** (the subtitle: "From Mon dinner", "The Thai place downtown"). Clients that
  omit `kind` get it inferred from the old title conventions.

**Pick lifecycle.** Whenever a plan entry is written with a meal, any pool slot short of its
`pick_count` is filled, so every writer (plan slot, schedule a meal, Weekly Planning, MCP)
gets picks and re-saving a night never rerolls it. Reroll re-picks unlocked picks, avoiding
the current pick and the template's previous night where the pool allows; lock pins one.
Changing a slot's pool redraws its unlocked picks only: a locked pick stays even if it is no
longer in the pool, because a lock means "keep this one for that night".
Template edits do not reach nights already planned (same rule as fixed dishes today).
Reroll and lock rebuild that week's grocery when the week already has a generated list. The
picker takes an injectable random source.

## API (PR A)

- Recipes: `course`, `toTry` and `ratings` on the recipe; `POST /api/recipes/:id/cooked` takes
  an optional `{ date, note, taste, filling, cost }` and returns the logged cook;
  `GET|PATCH|DELETE /api/recipes/:id/cooks[/:cookId]`.
- Pairings: `GET /api/recipes/:id/pairings` → `{ pairings, suggestions }`;
  `PUT /api/recipes/:id/pairings` replaces the list (the sheet's Done).
- Collections: `GET|POST /api/collections`, `GET|PATCH|DELETE /api/collections/:id`,
  `POST|DELETE /api/collections/:id/items` (`{ recipeIds?, mealIds? }`).
- Meal slots: meals carry `slots` (fixed + pool, in order), `tags`, `collectionIds`;
  `POST|PATCH|DELETE /api/meals/:id/pool-slots[/:slotId]`.
- Planned nights: week entries carry `kind`, `detail`, `status` and `dishes`;
  `POST /api/meals/entries/:id/reroll`, `PATCH /api/meals/entries/:id/picks`,
  `POST /api/meals/entries/:id/cooked`, `POST /api/meals/plan/reroll` (Reroll unlocked).
  Drag keeps using the existing two plan writes; picks travel with the meal.
- Cookbook: `GET /api/cookbook/home` (tonight's hero in the household timezone, the rows,
  filters applied server-side), `GET /api/cookbook/browse` (one set as a grid: all recipes,
  all meals, a shelf or a collection, with search/sort), `PUT /api/cookbook/rows`.

## PR stack

| PR | Scope |
|---|---|
| A | Migration, services, routes and integration tests above; demo seed gains cooks, collections, pool slots. |
| B | Cookbook home + Browse/See-all grid on web, iPad, iPhone; Plan/Cookbook switch. |
| C | Recipe detail (photo header, title band, servings + US/Metric, method chips, notes + cook log, pairings, meals that include this) and Edit pairings. |
| D | Plan week + month (dinner cards with picks, reroll/lock, kinds, today marker, Grocery button, collapsed empty rows, Reroll unlocked beside Plan my week). |
| E | Meal template editor, Cook mode refresh + rate-and-note, To try shelf, grocery grouped by aisle/recipe. |

## Screens designed without a mock

Filled in per PR for review. The recipe edit form keeps today's layout but covers every field
the recipe page shows (see *PR E follow-ups*); a hi-fi redesign of it is still deferred.

**PR B — Cookbook home + browse (web, iPad, iPhone)**

- **Hero for a night with nothing to cook** (leftovers, eating out, try something new, a note):
  the title and detail only. Web adds an "Open plan" ghost button, and "Pick from To try" on a
  try-something-new night. A night whose recipe or meal was deleted shows like a note.
- **Suggestion hero** when nothing is planned: eyebrow "Nothing planned tonight · how about",
  Start cooking + Open recipe. The shuffled dish is bold, with "Bold is this week's shuffle"
  (web). iPhone drops Open meal from the hero (tap the collage instead) to fit two buttons.
- **Reroll copy**: "Reroll side" (named for the pick's role) on web; "Reroll" on iOS.
- **＋ menu** in the Cookbook header: New recipe, New meal (and New collection on iOS), since the
  old library is no longer the Meals tab's browsing surface.
- **Filter pills** open small menus with an "Any …" entry to clear; a set pill reads
  "Course: Side" and is tinted. A Clear pill appears once any filter is set (iOS).
- **Edit rows sheet**: every row with up/down (web) or drag handles (iOS), a show/hide switch,
  a note that it applies to the whole household, Cancel / Save.
- **New collection**: name + emoji sheet (web) / a name alert (iOS). From the browse title menu
  it opens the new collection.
- **Add to collection** (the dashed tile): the Cookbook itself (every shelf, the other
  collections, search and filters) without the collection being filled. Each tap adds at once
  and marks the card ✓ Added, as are the items already in it; Done closes.
- **Search**: under Everything the Cookbook's search (the home's box, Browse all) uses the
  `all` set, recipes and meals together, so a meal is found by name; the browse title menu
  lists it as "Recipes and meals".
- **Empty states**: an empty cookbook (one New recipe card), filters that match nothing (Clear
  filters), an empty collection row (the dashed tile), and empty browse sets.
- **Footer**: New collection button + "Hidden rows: …" line.
- **Desktop**: row arrow buttons beside See all (mouse/trackpad only), card hover lift, grid 6 →
  5 → 4 → 2 across as the window narrows, content capped at 1440 px.
- **Browse sort** on iOS reads "Shelf order" / "Collection order" until a sort is chosen, so a
  shelf keeps the server's order (Recently viewed stays most-recent-first).

**PR C — recipe detail + Edit pairings (web, iPad, iPhone)**

- **Rate-and-note after Mark cooked**: date (today by default, no future dates), Taste /
  Filling / Cost as optional 1–5 picks (tap again to clear), and a note. Today's date is left
  for the server to fill, so it lands on the household's day. The pantry "Used from your
  pantry" confirm still follows a cook dated today.
- **Editing a cook**: tap Edit on a cook-log row for the same sheet with Save and Delete.
- **Cook log** under Your notes: "Dec 2 · note" with a ratings line; one line when empty.
- **Add to collection**: every collection with a toggle that saves at once (and rolls back on
  failure), plus New collection, which adds this recipe to it.
- **Edit pairings on iPhone**: the iPad sheet's content as a full-height sheet. No role menu
  (decision 12); one search field for recipes or "Add tag '…'"; "Cooked with it before" with
  Add; Done saves, × discards.
- **Pairs well with** empty state: a dashed "Add a pairing" tile. Tag pairings are tag tiles
  that open the browse grid filtered by that tag (web).
- **To try band** at the top of the title band: "On your To try shelf", or "Keep it?" once
  cooked, with Keep and Discard (confirmed, then deleted).
- **US / Metric**: remembered per device; until someone picks, the page shows the system most
  of the recipe is written in. Metric shows whole ml / g (nearest 5 above 50) and switches to l
  / kg from 1000; US picks tsp / tbsp / cup by size and snaps to eighths and thirds. Counts and
  unknown units are left alone. Step tags that start with their own quantity scale too.
- **Narrow layout**: one column below 900 px / pt in the order title band, ingredients,
  method, notes, pairings, meals. On iPhone the Servings stepper drops its label when the row
  is tight.
- **Delete on iPad**: the five header icons leave it out, so a "Delete recipe" link sits at the
  foot of the page (iPhone keeps it in the ⋯ menu).

**PR E — lo-fi screens: meal template, Cook mode finish, To try, grocery (web, iPad, iPhone)**

- **Template editor** (in the Meal Builder): a Fixed / Shuffle switch on every slot; a pool
  card (what it draws from, the first names, a pick stepper, Avoid last pick, Edit pool); an
  Edit pool sheet (tag / collection / hand-picked, with empty states); "Keep which recipe?"
  when going Shuffle → Fixed; Add and Shuffle buttons per role, with a new Extras group;
  **Suggested for new slots** from the main's pairings (Add fixed / Add as shuffle); **Past
  nights**. iPad puts Suggested and Past nights in the right-hand column; iPhone and web put
  them under the slots. iOS shows an "Inherits from its recipes" tag line under the name.
  Start cooking is off for a template whose slots are all shuffled with nothing picked yet.
- **Swap once**: web opens a planned night's meal with `?entry=` and shows a **This night**
  panel (reroll, lock, swap once; "changes here apply to only this night"); iOS puts it on
  the Plan's pick box. Both open the Cookbook held to recipes, titled "Swap once · this night
  only".
- **Cook mode**: the last step reads **Mark cooked** (in a plate, earlier dishes end in
  "Next dish") and opens the recipe page's rate-and-note sheet. Each mode logs once: the
  night when started from the Plan / Today / the Cookbook hero (`?entry=`), else once per
  recipe. Cancel logs nothing. The **Note from last time** card on step 1; tabs read
  "Not started" / "Step N of M" / "✓ Done" with a running timer; web shows a "{dish} is done"
  view between dishes and one pantry offer for the whole plate.
- **To try page**: Quick capture (Photo and Describe only when AI import is set up; Type it
  in), **Cooked · decide** (Keep / Edit, then keep / Discard with a confirm), **Not cooked
  yet** (Plan or "Planned Fri"), empty and error states, plain pills (no coral). The editor's
  **Save to To try** switch, on when creating and showing the recipe's own flag when editing;
  "Save and keep" when editing a to-try recipe.
- **Grocery**: the provenance line under each item ("Shrimp night · shuffled side",
  "Combined from N recipes"), "This week's pick" in By meal, and "from N planned meals" in
  the header (iOS adds "X of Y checked", since it has no other count there).

Deferred from PR E: **URL import** for To try (a server that fetches pasted URLs is its own
feature, with its own security review, so no Paste URL control is shown); a "needs review"
signal on imports; the source label and date added on To try cards; "already covered by…" on
suggestions; a hi-fi recipe edit form; slot reorder on web (the route exists; iOS
uses it); a custom pool label; the builder's This night panel on iOS; a Skip in the rate sheet; the Cookbook hero's "Pick from To try" still opens
the browse grid (web); onboarding's quick-add skips To try on purpose (those are recipes the
family already makes).

**PR E follow-ups — from the user's walkthrough (2026-12-07)**

- **Edit recipe covers every field**: a required Main / Side / Dessert / Snack control under the
  title (replacing the free-text Meal type; an AI or import "side" becomes a "✨ Side" chip), a
  Collections field (chips, "＋ Add to collection" opening the recipe page's sheet in save-later
  mode, "Not in a collection yet."), a Source field, and the To try switch on edit. The recipe
  page drops the legacy folder and meal-type chips. An edit clears the matching overrides, so
  the page, the editor and the filters agree.
- **The Plan's day picker is the Cookbook** in pick mode: the same filters, search and rows, no
  hero or editing; a row of tinted tiles for Eating out / Leftovers / Try something new, then
  New recipe and New meal (Eating out asks "Where are you eating?" and Try something new "What
  do you want to try?", and Leftovers "What's left over?", one optional line saved as the entry's
  `detail`; ⋯ Change on a night of the same kind starts from its line); a typed dish planned as a
  `note` night (web: from the search box; iOS: Name it yourself); Clear this night when changing
  one; a back button with the slot title ("Add a dinner · Tue Dec 8",
  "Change dinner · …"). A snack slot opens with Course: Snack set. Breakfast and lunch slots
  are no longer filtered (the Cookbook has no such facet). Weekly Planning's meals step opens
  this same picker (its nights carry `kind` and `detail`), and so does the planners' "choose it
  yourself" (a `PlanCard` carries `kind` / `detail`, applied as a placeholder write and sent to the
  Weekly Planning fill). Swap once and a Meal Builder dish's Change / Make it fixed open it held
  to recipes; add-to-collection opens it as a tap-to-add picker. The hand-picked pool keeps its
  checklist.
- **Plan card ⋯ menu** on web (Open, Change, Remove, in place of the ×), matching iOS's night
  menu; the web grid's pick box gains Swap once like iOS's.
- **Plan header**: the Plan | Cookbook switch replaces the title (centred on wide web and iPad so
  it doesn't move between tabs); the date is a "back to this week" button off the current week;
  Week / Month is one menu; Plan my week is a split button whose ▾ holds Reroll unlocked picks
  (disabled with a reason); the All meals / Dinners toggle and the help line are gone. Dinner
  always shows and breakfast / lunch / snack rows appear once the week has one, added from a
  day header's ＋ menu (iPhone day cards too). Web and iPad grids end with ＋ Breakfast / ＋ Lunch
  / ＋ Snack for the rows not shown, which put one up empty for the week on screen (not saved,
  so the approved "rows only when used" rule holds); the header's ＋ alone was too easy to miss. Phone: ‹ range › and one tools row with Week ▾,
  a compact Grocery pill and Plan my week ▾. Month has no reroll menu.
- **Hero carousel**: one hero card per dinner planned this week (`week` on
  `GET /api/cookbook/home`), opening on tonight; the suggestion takes tonight's place when
  nothing is planned. Eyebrows "Tonight · from your plan", "Tomorrow", "Thu · from your plan",
  "Tue · cooked ✓". Only tonight's card has Start cooking (the one coral button); other nights
  open or reroll. Web: scroll-snap, arrows (not on touch-only screens) and dots, the current
  dot a coral pill, arrow keys; iOS: a paging scroll with `PageDots`.
- **Edit pool search**: Tag and Collection are a searchable list (web `SearchPicker`, iOS
  `SearchPick`), the opening choice listed first, "No tags match 'x'"; iOS reads tags from the
  server's filter options (falling back to the device's recipes only if that call fails).

**PR D — Plan week + month (web, iPad, iPhone)**

- **iPhone month**: Week / Month switch and Plan my month, a compact calendar card (day
  number over a dinner tile; leftovers / eating out / notes as a muted emoji; a check when
  cooked; today circled in coral; the selected day shaded) and the selected day's dinner
  below, drawn like the week's day card. Tap selects; hold and drag swaps. Web below 900 px
  shows the same calendar, tighter, with the pick and Cooked lines hidden.
- **Past nights**: a ghost **Mark cooked** opens the recipe page's rate-and-note sheet, dated
  to the night, and posts to the night's own `cooked` route (so a meal night logs every dish).
  A cooked night reads **✓ Cooked**. Picks on past nights are read-only.
- **Collapsed rows**: superseded by the PR E follow-ups' header (rows appear only once used).
- **Summary line** under the date range counts from today on: "2 dinners to cook · 1 open
  night"; a finished week reads "N dinners cooked"; an empty one "Nothing planned yet".
- **Reroll unlocked** re-draws from today to the end of the week (never a night already
  eaten) and is off for a past week.
- **Pick label** uses the slot's course ("This week's side", "Side: …"); the data has no pool
  label, so the mock's "veg" waits on an API field.
- **Grocery list**: a pill in the header (web, iPad) or a full-width row (iPhone, narrow web)
  with the week's count to buy; it opens that week's list. The month view shows the button
  without a count, since a count belongs to one week. Hidden with Lists off.
- **Start cooking / Mark cooked** only on dinners, to keep one coral button on screen; a
  smaller meal on a past day just shows Cooked once it's cooked.
- **Loading and errors**: the grid fades while loading; a failed load offers Try again, and a
  failed reroll, lock, Mark cooked or swap shows a line (web) or a dismissible banner (iOS).
- **Desktop** caps the grid at 1440 px; between 900 and 1100 px the label column tightens.
- **iPad header**: superseded by the PR E follow-ups' simpler header.

Deferred from PR D: the pool's own label on picks ("This week's veg"), swapping a pick for
one night from the grid (done in PR E, on every platform's pick box), Reroll unlocked in the month view, an iPad-portrait week layout (the
columns get narrow), the mock's header "+", and keeping a leftovers / eating-out night's
detail when it's dragged on iOS (web keeps it).

Deferred from PR C: "See all" on Meals that include this, tag-pairing counts and "already
covered by Green veg" on suggestions (not in the API yet), and unit conversion inside the add-to-grocery picker on iOS.

Deferred from PR B: Select (multi-add from the grid), Edit collection (rename/delete), a shelf's
"Change rule", and "Browse all N" counts.
