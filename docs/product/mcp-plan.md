# MCP server — let an AI agent query and act on a household

**Status:** built (preview) — §2 (the endpoint), §3 (the tools), §4 (sign-in through the
Waffled login, consent, Connected apps), §5 (audit trail, rate limits, the secrets guard)
and §6 tier A (`whats_new`), plus rhythms, weekly planning, the parent actions and the UI parity inventory (§8).
Still open: iOS Connected apps, §6 tiers B and C, Auth0 metadata (§4) and the remaining
parity gaps (§8). **Written:** 2026-11-13.
**Scope agreed:** the endpoint (§2), the tools (§3), sign-in through the normal Waffled
login (§4), the safety rules (§5) and change-notification tier A (§6), one PR each (§7).
Web + api first; iOS after.

The goal: a family member connects Claude (claude.ai connectors, Claude Desktop, Claude
Code, or any MCP client) to their Waffled server, signs in the way they sign in to the
app, and can then ask "what's for dinner Thursday?", "what chores are still open for the
kids?", or say "add milk to the grocery list" / "move soccer to 5pm".

---

## 1. What already exists (and is reused, not rebuilt)

| Piece | Where | Role in MCP |
|---|---|---|
| User login (password + OIDC) issuing an access JWT + rotating refresh token | `modules/auth/auth.ts` (`/api/auth/login`, `/refresh`), `modules/auth/oidc.ts` | The sign-in step of the OAuth flow (§4) |
| Account → household → person resolution | `resolveTenant` / `requireTenant` (`modules/households/households.ts`) | Every tool call runs as a resolved `Tenant` |
| Capability matrix (per role, per person) | `platform/permissions.ts`, `capRoute` in `platform/route-guards.ts` | A teen's agent can never do more than the teen |
| Scope catalog `<resource>:read\|write`, fail-closed | `API_SCOPES` in `modules/api-keys/api-keys.ts` | The consent screen offers these; tools declare one |
| Per-household module toggles | `platform/modules.ts` | A disabled module's tools are hidden from `tools/list` |
| Capture mutate verbs (resolve → commit) | `modules/capture/capture-resolvers.ts` + `*-capture.ts` per domain | The write tools — "find the right row" is already solved |
| Per-user API keys | `modules/api-keys/` | Kept as a developer/testing path (no extra work) |

What does **not** exist: an MCP endpoint, an OAuth *authorization server* (we only have an
OIDC *client*), and any change history / notification plumbing.

---

## 2. The endpoint

**`/mcp` lives inside the existing api process**, not a new service. It is an ordinary
lambda-api route (`modules/mcp/mcp.ts`), so it passes through the auth gate in `app.ts` and
ships everywhere the api already ships (compose, the Mac runtime, Lambda) with no new
compose service, supervisor entry or esbuild bundle. Caddy has a `handle @mcp` block
(`path /mcp /mcp/*`, same forwarding headers as `/api/*`); the Mac runtime copies that
Caddyfile verbatim, and the Vite dev proxy forwards `/mcp` too.

- **Transport:** Streamable HTTP, **stateless**: one JSON-RPC message per POST, one
  `application/json` answer, no session id, no SSE. Works on Lambda and behind any number
  of api replicas. `GET`/`DELETE /mcp` → 405 (`Allow: POST`).
- **Hand-rolled, no SDK.** `initialize`, `ping`, `tools/list`, `tools/call` are a few
  hundred lines; the SDK's transport wants Node `req`/`res`, which would have meant
  intercepting `/mcp` ahead of lambda-api and outside the auth gate.
- **Protocol versions:** `2025-03-26`, `2025-06-18`, `2025-11-25`. `initialize` echoes the
  client's version if supported, else answers `2025-11-25`. On later requests an
  unsupported `MCP-Protocol-Version` header → HTTP 400; an absent one is accepted.
- **Origin:** a browser `Origin` that is not this server's own origin (`PUBLIC_BASE_URL`,
  else the forwarded host/proto — the same `baseUrl` OIDC uses) → 403. No `Origin` passes:
  server-to-server clients send none.
- **Errors:** unparseable JSON → `-32700`; a bad envelope → `-32600`; **batches** (a JSON
  array) → `-32600` with HTTP 400, since 2025-06-18 dropped batching; unknown method →
  `-32601`; unknown tool → `-32602`. Notifications and client responses → 202, no body.
  A tool's own failures (bad arguments, missing scope, module off, capability denied) are
  a tool result with `isError: true` so the model can see and react to them.
- **Auth:** a connector's grant token (§4) is bounded by its granted scopes; a user Bearer
  JWT carries the person's full rights; an API key
  (`x-api-key`, or `Authorization: Bearer waffled_…` on `/mcp` only) is bounded by its
  scopes. The central key gate is path-based and fails closed, so `/mcp` — and only that
  exact path — is listed in `SCOPED_PER_CALL` in `api-keys.ts`: the gate skips its path
  check there and the registry checks each tool's scope instead. A route-table guard test
  requires every such path to be live and claimed by no scope prefix or deny entry.
- **Tools call service functions directly**, never HTTP back into our own routes. Each
  tool gets the resolved `Tenant` (`requireTenant`) and runs the same capability check a
  route would.

---

## 3. The tools

Each tool is declared once with its scope, so scope lives on the tool rather than on a path
prefix (the problem `api-key-scopes-plan.md` §3 describes cannot recur here):

```ts
defineTool({
  name: 'complete_chore',
  scope: 'chores:write',
  module: 'chores',
  annotations: { destructiveHint: false },
  inputSchema: { type: 'object', properties: { /* JSON Schema */ } },
  run: (tenant, args) => choresTarget.applyMutation(ctxFor(tenant), { verb: 'complete', ...args }),
})
```

**Composite reads** (`get_today`) declare `family:read` and include each section only when
the caller also holds that section's scope, so a read never widens what a grant covers.

A guard test walks the tool registry and fails on any tool whose `scope` is not a real
`API_SCOPES` string (fail-closed, same idea as the route-table test in
`api-keys.integration.test.ts`). `tools/list` and `tools/call` share one predicate
(`denialFor` in `modules/mcp/registry.ts`): a tool the caller's scopes don't cover, or whose
`module` is off for the household, is hidden from the list and refused on call.

**What `run` gets and returns.** `run(tenant, args, ctx)`: `ctx` carries the caller's
scopes, the household settings and timezone. It returns `{ data, summary, createdId? }`;
`tools/call` sends the one-line `summary` as the first text block, then `data` as
`structuredContent` and its JSON as the second (the spec asks for both). The summary leads so
a client that truncates a long result still keeps the answer, which means a read's summary
should carry the answer itself (`get_grocery_list` names the items to buy), not just counts.
Lists are capped (`{ items, total, truncated }`, and the summary says when it cut). Arguments are checked by hand in
`modules/mcp/args.ts`; any 4xx a service throws becomes an `isError` result.

**Read tools** (`readOnlyHint: true`):

| Tool | Scope | Module | Reuses |
|---|---|---|---|
| `whoami` | `family:read` | — | `getContext` |
| `get_today` | `family:read` + each section's own | per section | the reads below |
| `list_events(from, to)` | `calendar:read` | — | `rangeEvents` (viewer visibility), ≤ 62 days |
| `list_chores(date?, status?, personId?)` | `chores:read` | chores | `ensureTodayInstances` + `listTodayInstances` |
| `get_grocery_list(week?, includeChecked?)` | `lists:read` | lists | `groceryBoard` on `householdWeekStart(For)`; open items only unless `includeChecked` (then open first), plus a `checked` count |
| `list_lists(listId?, includeChecked?)` | `lists:read` | lists | `listLists`, with the grocery count taken from `groceryToBuy` for this week; items from `groceryBoard` (grocery) or `listItems`, open only unless `includeChecked` |
| `get_meal_plan(week?)` | `meals:read` | meals | `weekEntries` on the household week |
| `list_goals(personId?)` | `goals:read` | goals | `listGoals` + `visibleGoalLists`, `goalDisplay` |
| `get_reward_balances` | `rewards:read` | rewards | `balancesSummary` |
| `list_rewards` | `rewards:read` | rewards | `listRewards` (`GET /api/rewards`): cost, currency, needs-approval |
| `list_family` | `family:read` | — | `listPersons` (no account emails) |
| `search_recipes(query?, limit?)` | `meals:read` | meals | `listRecipes` ranked by `rankCandidates`, or A–Z with no query; `librarySize` is the whole library |
| `search_meals(query?, limit?)` | `meals:read` | meals | `listMeals` (saved meals; name or any dish's title); `librarySize` from `countSavedMeals` |
| `get_recipe(recipeId)` | `meals:read` | meals | `getRecipe` + `listIngredients` + `listSteps` with the household's subs and step notes, as `GET /api/recipes/:id` |
| `whats_new(since)` | `family:read` + each section's own | per section | §6 tier A |

`get_today`'s sections are events (`calendar:read`), chores (`chores:read`, chores on),
meals (`meals:read`, meals on) and the open grocery count (`lists:read`, lists on); a
section the grant or the household rules out is left out and named in `omitted`.

**Find + action tools.** One scope per tool means one tool per target kind, not one per
verb across kinds. `find_chores`, `find_list_items`, `find_events`, `find_goals` and
`find_rewards` (read scopes) return up to 20 `resolveCandidates` matches with ids and a
confidence. The action tools take that id and call `applyMutation` after re-checking
`supportedVerbs` and `isEnabled`:

| Tool | Scope | Hints |
|---|---|---|
| `complete_chore`, `reassign_chore(personId)` | `chores:write` | |
| `complete_list_item` | `lists:write` | |
| `delete_list_item` | `lists:write` | destructive |
| `reschedule_event(date?, time?)` | `calendar:write` | |
| `delete_event` | `calendar:write` | destructive; result `scope: 'occurrence' \| 'event'` |
| `log_goal(amount? hours? minutes? personId?)` | `goals:write` | |
| `redeem_reward(personId?)` | `rewards:write` | destructive |

The capability checks are the capture targets' own (a kid reassigning a chore to a sibling,
or spending a sibling's stars, is refused). The capture targets now take a `personId` as
well as a spoken name, and the goal target no longer offers goals in a private list the
speaker isn't in.

**Create tools.** Each create path moved out of its route into a service function that
both call, so validation, capability checks and side effects cannot drift:

| Tool | Scope | Module | Service (route) |
|---|---|---|---|
| `add_event` | `calendar:write` | — | `createEventFromInput` (`POST /api/events`) |
| `add_list_item(listId?)` | `lists:write` | lists | `addItemFromInput` (`POST /api/lists/:id/items`); grocery list by default |
| `plan_meal` | `meals:write` | meals | one of: `recipeId` → `planMealSlot` (`POST /api/meals/plan`); `mealId` → `scheduleMeal` (`POST /api/meals/:id/schedule`, copies a saved meal first); free-text `title`. Calendar mirroring included; destructive (replaces the slot) |
| `create_chore` | `chores:write` | chores | `createChoreFromInput` (`POST /api/chores`), `chore.manage` for someone else |
| `update_chore(choreId, scope?, instanceId?)` | `chores:write` | chores | `updateChoreFromInput` (`PATCH /api/chores/:id`), `chore.manage`; only the fields passed change, `null` clears person / emoji / time / repeat |
| `create_recipe` | `meals:write` | meals | `createRecipeFromInput` (`POST /api/recipes`): title, ingredients, steps, times, tags. No URL import — the agent reads the page and passes the recipe |
| `create_meal(name, recipeIds)` | `meals:write` | meals | `createMealFromInput` (`POST /api/meals`); every recipe id checked before the meal exists; saved to the library unless `save: false` |
| `add_recipe_to_grocery_list(recipeId \| mealId, week?)` | `lists:write` | lists | `addRecipeToGrocery` / `addMealToGrocery`; also needs `meals:read` and the meals module, since it reads recipes; skips pantry staples |
| `create_list(name, emoji?)` | `lists:write` | lists | `createListFromInput` (`POST /api/lists`) |
| `update_list(listId)` | `lists:write` | lists | `updateListFromInput` (`PATCH /api/lists/:id`): name and/or emoji, `null` clears the emoji |
| `update_list_item(itemId)` | `lists:write` | lists | `patchItemFromInput` (`PATCH /api/list-items/:id`); only the fields passed change, `null` clears quantity / section / store / assignee, `checked: false` un-checks |
| `update_event(eventId)` | `calendar:write` | — | `updateEventFromInput` (`PATCH /api/events/:id`, scope `all`): the event or whole series by `seriesId` (a series' times are refused: they would drop earlier occurrences; `reschedule_event` moves one); refused for a feed event or one the caller can't see; `null` clears location / description / person / repeat |
| `approve_chore(id)` | `chores:write` | chores | `approveInstance` (`POST /api/chore-instances/:id/approve`), `chore.approve`; only an `awaiting` chore, so an agent can't skip a kid's submission |

`add_event` and `update_event` read a time without an offset as household-local. Events still have three
write paths; the tool uses the REST one. `create_meal` takes a flat `recipeIds` array (no
per-dish roles) so the audit row records every recipe it used.

**Rhythms** (`modules/mcp/tools/rhythms.ts`, module `rhythms`). The routes check no
capability (any member manages rhythms), so the tools add none.

| Tool | Scope | Service (route) |
|---|---|---|
| `list_rhythms` | `rhythms:read` | `listRhythms` (`GET /api/rhythms`), paused ones included |
| `get_rhythm(rhythmId)` | `rhythms:read` | the list row + `listCompletions` (last 10, total, average interval) |
| `list_rhythm_attention(to?)` | `rhythms:read` | `listAttention` (`GET /api/rhythms/attention`), default today |
| `create_rhythm` | `rhythms:write` | `createRhythm` (`POST /api/rhythms`) |
| `update_rhythm(rhythmId)` | `rhythms:write` | `updateRhythm` (`PATCH`); `isActive` pauses and resumes; `null` clears emoji / notes / person / bookWithin |
| `delete_rhythm` | `rhythms:write` | `deleteRhythm` (soft); destructive |
| `complete_rhythm` | `rhythms:write` | `completeRhythm` (`POST …/complete`) |
| `skip_rhythm_period` | `rhythms:write` | `skipPeriod` (`POST …/skip`) |
| `book_rhythm` | `rhythms:write` + `calendar:write` | `scheduleRhythm` (`POST …/schedule`): a real event linked to the rhythm; times are read like `add_event`'s (`eventInstant`, household-local without an offset, all-day by date) |

**Weekly planning** (`tools/planning.ts`, `tools/planning-steps.ts`, module `weeklyPlanning`).
The session record is planning's own (`planning:*`). A step read that shows another
module's rows also needs that module's read scope, the way `get_today`'s sections do, and a
step write into another module declares that module's write scope in `alsoNeeds` (now a
list), so `planning:write` reaches no further than the grant. A write that answers with a step's
view (kids, connection) needs that step's read scopes too. Every step write that names a session refuses a saved
one (reopen it with `go_to_planning_step`) and one for a past week; `go_to_planning_step` won't
reopen a past week. `nextDueAt` and `completedAt` without an offset are household-local, as event times are; a plain date means the start of that local day. The routes check no
capability beyond the shopping trip's `chore.manage`, which the tool repeats.

| Tool | Scope (+ also needs) | Service (route) |
|---|---|---|
| `get_weekly_plan(weekStart?)` | `planning:read` | `getView`: session, steps in catalog order with `available` and `status` |
| `get_planning_step(step, sessionId?)` | `planning:read` + the step's module reads | each step's read: `getLooseEnds` (items from a module the grant lacks are left out and named in `omitted`), the week's events, `getHorizon`, `getFamilyNightBoard` (+ `calendar:read`), `getConnectionBoard` / `getConnectionSlots(people)`, `getGoalsStepView`, `mealsStepView`, `getTasksBoard`, `getKidsStepView`, `getRecap` |
| `start_planning_session` | `planning:write` | `startSession` (idempotent per week; the audit names a created session only when this call created it) |
| `finish_planning_step(sessionId, status)` | `planning:write` | the kiosk's primary / Skip: `settleStep` (status only, so it can't overwrite data the step's own writes stored), then `currentStep` = the next available step, or `completeSession` after the last; refused on a saved session (`go_to_planning_step` reopens it) |
| `go_to_planning_step` | `planning:write` | the agenda jump (`patchSession`); reopens a completed session |
| `discard_planning_session` | `planning:write` | `deleteSession`; destructive |
| `route_loose_end` | `planning:write` | `routeLooseEnd`; the routes it returns leave out kinds the grant can't read |
| `resolve_loose_end` | `planning:write` + the item's module write scope | `resolveLooseEnd` |
| `park_planning_note`, `update_planning_note` | `planning:write` | `parkItem`, `updateParkedItem` |
| `link_connection_event` | `planning:write` + `calendar:read` | `writeConnectionLinks`, merging one pairing's link (keyed as the kiosk keys it) |
| `set_goal_focus`, `set_goal_week_target` | `planning:write` + `goals:write` | `setGroupFocus`, `setWeekTarget` |
| `fill_empty_dinners`, `undo_filled_dinners` | `planning:write` + `meals:write` | `fillEmptyDinners`, `undoFilledDinners`; at most 14 cards; undo is destructive |
| `set_shopping_trip` | `planning:write` + `meals:read` + `chores:write` | `setShoppingTrip`; destructive (`dueOn: null` removes the trip chore) |
| `answer_kid_week`, `repeat_kids_last_week` | `planning:write` + the kids read scopes | `answerKid`, `repeatLastWeek` |

The calendar and tasks steps have no writes of their own in the kiosk either: an agent adds
events and hands out chores with the event and chore tools. `rhythms:*` and `planning:*` are
MCP-only scopes (no path prefixes), so `/api/rhythms` and `/api/weekly-planning` stay
unreachable to keys over REST (`UNSCOPED_YET`).

**Meal plan:** `unplan_meal(date, mealType)` (`meals:write`, destructive) clears a slot
through `unplanMealSlot`, which `DELETE /api/meals/plan` now calls too, so the calendar event
and prep reminder go with it either way.

**Lists, pantry, meals, countdowns, family night** (the §8 batch B). Every tool runs the
service its route runs; where the logic lived in a route it moved into a function both call
(`pantry.ts`'s item service, `countdowns.ts`'s create / update / delete,
`cookbook/planned-nights.ts` for reroll, picks and mark cooked). Any member may use them, as
in the app.

| Tool | Scope (+ also needs) | Module | Service (route) |
|---|---|---|---|
| `delete_list` | `lists:write` | lists | `softDeleteList`; refuses the grocery list; destructive |
| `clear_checked_items` | `lists:write` | lists | `clearCompletedItems` (custom lists only); destructive |
| `clear_grocery_checks(week?)`, `rebuild_grocery_list(week?)` | `lists:write` (rebuild + `meals:read`) | lists | `clearGroceryChecks`, `rebuildGroceryFromWeek` (rebuild is destructive: dropped rows are gone) |
| `remove_recipe_from_grocery_list(recipeId \| mealId, week?)` | `lists:write` + `meals:read` | lists | `removeRecipeFromGrocery` / `removeMealFromGrocery`; destructive |
| `list_list_templates(templateId?)`, `apply_list_template`, `save_list_as_template`, `unmark_list_template` | `lists:read` / `lists:write` | lists | `listTemplates`, `applyTemplate`, `convertToTemplate`, `convertToList` |
| `list_pantry_staples`, `add_pantry_staple`, `remove_pantry_staple` | `lists:read` / `lists:write` | lists | the `/api/pantry-staples` functions |
| `bulk_update_list_items(itemIds ≤ 100)` | `lists:write` | lists | `bulkPatchItems`; the assignee checked against the household |
| `list_pantry`, `add_pantry_item`, `update_pantry_item`, `delete_pantry_item`, `use_pantry_items` | `pantry:read` / `pantry:write` | pantry | `listPantryItems`, `createPantryItem`, `updatePantryItem`, `deletePantryItem` (destructive), `consumePantryItems` |
| `what_can_i_cook` | `pantry:read` + `meals:read` | pantry | `cookableRecipes` |
| `update_recipe`, `delete_recipe` | `meals:write` | meals | `updateRecipe` (ingredients / steps replace the list), `softDeleteRecipe` (destructive) |
| `update_meal`, `delete_meal` | `meals:write` | meals | `updateMeal`, `softDeleteMeal` (destructive; refuses a night's own unsaved copy, which `unplan_meal` clears) |
| `log_cook(recipeId)`, `mark_meal_cooked(entryId)` | `meals:write` | meals | `markRecipeCooked`, `markEntryCooked` (idempotent per dish) |
| `list_collections(collectionId?)`, `create_collection`, `update_collection`, `delete_collection` | `meals:read` / `meals:write` | meals | `collections.ts`; ids checked before a create; delete is destructive |
| `suggest_meal_plan(range)` | `meals:read` | meals | `shuffleWeek` / `shuffleMonth`; writes nothing and never calls the household's AI provider (the agent is the model); apply with `plan_meal` |
| `reroll_meal(entryId \| start)`, `set_meal_pick` | `meals:write` | meals | `rerollEntry` / `rerollRange`, `setEntryPick`; `get_meal_plan` entries carry their `picks` |
| `list_countdowns`, `add_countdown`, `update_countdown`, `delete_countdown` | `calendar:read` / `calendar:write` | — | `listCountdowns` and the countdown service (a core calendar feature); only standalone countdowns are editable; delete is destructive |
| `get_family_night`, `plan_family_night` | `familyNight:read` / `familyNight:write` (+ `calendar:write` for `addToCalendar`) | familyNight | `getView` (`members` only with `family:read`), `upsertOccurrence`, `createOccurrenceEvent` (a household-local time through `zonedToUtc`) |

`familyNight:*` is MCP-only like `rhythms:*`, so `/api/family-night` stays unreachable to keys.

**Natural-language questions need no LLM on our side** — the agent reads with the tools
and answers. `platform/llm.ts` is not involved.

**Left out on purpose** (and the remaining gaps) are listed in the UI parity inventory, §8.

---

## 4. Auth — sign in like a user (works with claude.ai connectors)

**Yes, this uses the same login as the app.** Claude connectors require the MCP
authorization spec (2025-11-25): OAuth 2.1 with PKCE. In that flow the user is sent to a
browser page *we* serve to sign in, so that page is simply the existing Waffled login —
password or Google/OIDC — followed by a consent screen. Nobody copies a key anywhere.

### The flow

1. Client calls `/mcp` without a token → **401** with
   `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp", scope="…"`.
   (Claude ignores the header on any other status.)
2. **Protected-resource metadata** (RFC 9728), served at both the path-inserted
   `/.well-known/oauth-protected-resource/mcp` and the root: `resource` = the exact MCP URL
   (`<origin>/mcp`, no trailing slash), one `authorization_servers` entry (Claude uses only
   the first), `scopes_supported`.
3. **Authorization-server metadata** (RFC 8414, `/.well-known/oauth-authorization-server`):
   `code_challenge_methods_supported: ["S256"]` (clients refuse without it),
   `token_endpoint_auth_methods_supported: ["none"]`,
   `client_id_metadata_document_supported: true`, plus the endpoints.
4. **Client registration**, both ways Claude uses:
   - **Client ID Metadata Documents** (preferred by the spec): the `client_id` is an HTTPS
     URL; we fetch it (HTTPS only, no private addresses, size and time limits, cached per
     HTTP headers), require `client_id` to equal the URL and the requested `redirect_uri` to
     exactly match its list. Claude Code publishes one with loopback redirects, whose port
     varies.
   - **Dynamic Client Registration** (RFC 7591, `POST /api/oauth/register`, JSON). Claude
     registers a fresh public client on every new connection, so unused registrations are
     pruned.
   - Redirect URIs must be HTTPS or loopback. claude.ai, Desktop and mobile all use
     `https://claude.ai/api/mcp/auth_callback`.
5. Browser opens `/oauth/authorize?…&code_challenge=…&resource=<origin>/mcp` — a **web SPA
   route**:
   - not signed in → the **existing login screen** (password or OIDC; the OIDC return
     router-navigates back to `/oauth/authorize`);
   - signed in → **consent**: client name and the redirect URI's **hostname** (the spec
     requires showing it), household picker for multi-household accounts, and scope
     checkboxes. Only scopes some registered tool uses are offered, each with a plain
     sentence of what it allows; reads on by default, writes opt-in.
   - the person lacks the `ai.connect` capability → a refusal page, no code issued.
6. Approve → `POST /api/oauth/authorize` (authenticated with the user's normal session)
   stores a one-time code bound to client, redirect URI, PKCE challenge, `resource`, person,
   household and scopes, then redirects to the `redirect_uri`.
7. Client → `POST /api/oauth/token` (form-encoded; `authorization_code` + verifier +
   `resource`, later `refresh_token`) → an MCP access token + a refresh token. A dead refresh
   token answers `invalid_grant`.

### The tokens — confined by audience, stored apart

- **Access token:** a new `mintMcpAccess`, not `mintAccess`. `mintAccess` hard-sets the
  configured audience, and the normal `requireAuth` verifies against it — which is exactly
  what confines an MCP token: its `aud` is `<origin>/mcp`, so **every REST route rejects it
  with 401** with no further code. `/mcp` gets its own verify path that accepts only that
  audience (canonical form: lowercase host, no trailing slash) and reads `scope`,
  `grant_id`. Short-lived.
- **Refresh tokens live in their own table** (`oauth_refresh_tokens`, keyed to an
  `oauth_grants` row: client, person, household, scopes, created, last used, revoked), never
  in `refresh_tokens`. So `/api/auth/refresh` cannot turn a connector's refresh token into
  a full user session, and rotation keeps the `grant_id`. Rotation on every use (the spec
  requires it for public clients).
- **Scope gate:** `/mcp` keeps the per-tool check from §3. A token holding a scope no tool
  uses grants nothing, because MCP tokens reach nothing but `/mcp`.
- **Revocation:** **Settings → Connected apps** lists grants and revokes them (in the
  Account group, not beside the admin-only API Keys tab: any adult may connect, so any adult
  must be able to disconnect). Revoking kills the grant's refresh tokens, and `/mcp` checks
  the grant is unrevoked on each call, so the access token dies with it.

### Who may connect

A new capability **`ai.connect`** in the permissions matrix (default: adults on, kids off;
admins can change it per role like any other). It is checked at consent, on every refresh,
and on every `/mcp` call — so turning it off takes effect within one call, not at the next
login.

### Reach — the limit to say out loud

**claude.ai connectors (and Duet, mobile, Desktop's hosted connectors) call from
Anthropic's cloud.** Both the MCP host and the auth host must be **public HTTPS with an
IPv4 A record** — private, CGNAT and loopback addresses are refused, and the MCP URL must
not redirect to another host. Most compose and Mac installs are LAN-only today, so those
households **finish this phase and still cannot use claude.ai** until they give Waffled a
public hostname (a tunnel, or a domain with Caddy TLS like `demo.waffled.app`; the Mac's
"a hostname Caddy actually serves" is still planned in `mac-settings-redesign.md`). Claude
Code and local MCP clients work on the LAN. The how-to must lead with this.

### As built (PR 3)

- **Where it lives:** `modules/oauth/` — `metadata.ts` (both discovery documents, the
  `WWW-Authenticate` challenge, the scope copy), `clients.ts` (DCR + CIMD), `tokens.ts`
  (`mintMcpAccess`, `verifyMcpAccess`), `oauth.ts` (consent, token endpoint, grants, the
  per-call grant check). Tables in `0109_oauth_mcp_grants.sql`: `oauth_clients`,
  `oauth_grants` (composite household FK to `persons`), `oauth_codes`,
  `oauth_refresh_tokens`, plus the `mcp_audit.grant_id` FK.
- **Origins:** every URL comes from `PUBLIC_BASE_URL`, else the forwarded Host/Proto (the
  `baseUrl` OIDC uses). The resource is `<origin>/mcp` and a token minted for one host is
  refused at another. Caddy routes `/.well-known/oauth-*` to the api on the `@mcp` matcher.
- **How `/mcp` tells callers apart:** a `waffled_…` Bearer (or `x-api-key`) is an API key; a
  JWT carrying `grant_id` goes to `verifyMcpAccess` (same secret and issuer, audience = the
  MCP resource) and then the grant is re-read: unrevoked, its person still signed in as the
  token's account, `ai.connect` still held, else 401; anything else is a user session via
  `requireAuth`. Grant scopes are the token's `scope` claim intersected with the grant's, fed
  to the registry as `CallerScopes`; write audits carry `grant_id`.
- **Every 401 from `/mcp`** carries the `WWW-Authenticate` challenge, with
  `error="invalid_token"` when a credential was presented.
- **Insufficient scope stays an `isError` result**, not `403 insufficient_scope`: scopes are
  fixed at consent, so there is nothing to step up to, and the tool is hidden from
  `tools/list` anyway.
- **Requested scopes:** only tool scopes are offered; `offline_access` is accepted and dropped
  (we always issue a refresh token); an empty request offers every tool scope.
- **Lifetimes:** code 60 s, single use (a replay revokes its grant); access token 1 h
  (`MCP_ACCESS_TOKEN_TTL_SECONDS`); refresh token 30 days (`MCP_REFRESH_TOKEN_TTL_DAYS`),
  rotated every use, replay revokes the grant. Never-used DCR clients are pruned after 7 days
  on the next registration; registration is rate limited per address.
- **CIMD fetch:** https only, the resolved address checked inside the connection (so DNS
  rebinding cannot swap it), private/loopback/link-local/CGNAT/mapped addresses refused, no
  redirects, 5 s, 64 KB, cached per `Cache-Control` (5 min default, 24 h cap).
- **Consent and the web:** `/oauth/authorize` renders outside the kiosk shell; an OIDC sign-in
  keeps the consent URL in `sessionStorage` and router-navigates back to it. The server builds
  every redirect, including Cancel's `access_denied`. Connected apps sits in the Account group,
  open to every signed-in member, and lists the account's grants across its households.
- **Auth0 mode:** the authorization server still signs with the local secret, which
  production already requires to be set; consent uses whatever session the web has. Pointing
  the metadata at Auth0 instead is not built.

---

## 5. Safety

- **Two gates, same as API keys:** scope (granted at consent) and capability (the
  person's role). Neither is new.
- **Destructive tools** (`delete_*`, `redeem_reward`, `unplan_meal`, `discard_planning_session`,
  `undo_filled_dinners`, `set_shopping_trip`, and `plan_meal`, which replaces the slot's
  meal, calendar event and prep reminder) carry `destructiveHint: true` so clients
  confirm; `delete` on a recurring series states the scope in its result.
- **Attribution without touching every table:** `mcp_audit` (`0108_mcp_audit.sql`) —
  household, person, `api_key_id`, `grant_id` (FK to `oauth_grants` since 0109), tool,
  `target_ids`, outcome `ok | error | denied`, error text, time. `tools/call` writes one
  row for every call to a `:write`-scoped tool, including scope, module and capability
  refusals (a 403 is `denied`). `target_ids` keeps only id-shaped arguments plus the
  created row's id, never free text. Reads are not audited. No `source` column on events,
  chores, list items or meal plans.
- **Rate limits** (built, PR 4), on the sensitive-route limiter's buckets
  (`platform/rate-limit.ts`, process-local like the others):
  - `tools/call`: per API key, grant, or signed-in subject (`key:` / `grant:` / `sub:`
    buckets, so a person's two connections don't share one), 120 a minute
    (`RATE_LIMIT_MCP_CALL_MAX`). Over it: HTTP 429, `Retry-After`, JSON-RPC error `-32000`
    with `data.retryAfter`. Checked before the tool lookup, so unknown-tool spam counts.
  - `tools/list`, `ping` and `initialize` are not counted: each is as cheap as any REST read
    (which are unlimited), and clients re-list on every reconnect.
  - A refused call is not audited; a row per flooded call is the load the limit prevents.
  - `POST /api/oauth/token`: per client+address (30 / 10 min, `RATE_LIMIT_OAUTH_TOKEN_MAX`)
    and per address (300 / 10 min, `RATE_LIMIT_OAUTH_TOKEN_IP_MAX`), since `client_id` is
    unauthenticated input. Over it: 429, `Retry-After`, `{"error":"temporarily_unavailable"}`
    (`slow_down` is device-flow only, and `invalid_grant` would make a client drop its tokens).
  - The Mac runtime forwards the four connector limits from `config.env` (its env allowlist
    in `apps/runtime/internal/services/services.go`); `SettingsCatalog.swift` has no rows
    for them yet.
- **Prompt injection:** household text (list items, event notes, recipe bodies) reaches
  the agent as data. Every tool description that returns household text says so (a guard
  test checks), the `initialize` instructions repeat it, and tools return structured
  fields, not free-form prose that mixes data and instructions.
- **No secrets in tool output:** never return tokens, OIDC config, invite codes or other
  members' account emails. `mcp-secrets.integration.test.ts` runs every read and find tool
  (as a session and as a key) against a household holding an API key, a grant and its
  refresh token, login refresh tokens, an invite, a kiosk pairing code, OIDC config, a
  calendar account, an ICS feed URL, a PIN hash and another member's account email, and
  fails on any of those values or a secret-named field; a read tool with no argument
  fixture fails it too. It found no leak.
- The "household text is data" rule above is enforced by the registry guard test in
  `mcp.integration.test.ts` (every description must say so).

---

## 6. Change notifications — tier A built, B and C deferred

What they would add: MCP by itself is pull-only, so the agent learns things only when
asked. Notifications would let an agent *react* ("tell me when the kids finish their
chores", a morning digest of what changed, nudging when a reward is redeemed).

**Proactive agents poll.** Claude Duet (research preview, 2026-10) checks connected
accounts every few hours rather than holding a connection open. What it needs from us is a
cheap, accurate "what changed since my last check" read, not push. Three tiers:

| Tier | What | Size |
|---|---|---|
| A | `whats_new(since)` read tool derived from existing columns: every domain table already has `household_id`, `updated_at`, soft-delete `deleted_at`; plus `chore_instances.completed_at`, goal logs and ledger entries (stars earned/spent). No migration. | Built (PR 5) |
| B | A real change log: one generic trigger (same pattern as `set_updated_at`) on ~15 tables into `household_changes` (cursor, entity, op, changed columns, actor, source), a pruning job beside the existing schedulers in `server.ts`, and `changes_since(cursor)`. Catches all three write paths (REST, PowerSync uploads, calendar sync) and gives "who changed what". | ~1 week |
| C | Push: webhooks per grant, or MCP resource subscriptions over SSE fed by LISTEN/NOTIFY. No current client benefits. | ~1 week, skip |

Tier A's limits: it reports current state, so an edit shows as "updated" without what
changed or who did it, and hard deletes are invisible (most tables soft-delete). Tier B's
hard part is **actor attribution**: a trigger only knows the actor if the write path sets
it (`set_config('waffled.actor', …, true)` inside the transaction), so each of the three
write paths needs that one line.

**Both tiers must filter by what the reading person may see.** A private calendar event
(`0074_calendar_visibility`) must not leak through the feed to another member's agent, so
the feed reuses each module's read filters rather than returning raw rows.

### As built (PR 5): `whats_new(since)`

`modules/mcp/tools/whats-new.ts`. `since` is an ISO timestamp with an offset, at most 14
days back and not in the future (60 s of clock skew allowed); anything else is an
`isError`. Like `get_today` it is `family:read` and each section also needs its own scope
and module (`sectionOn` in the registry, shared with `get_today`); left-out sections are
named in `omitted`. Items are `{ kind, at, who, title, ids, … }`, oldest first, capped at
200; a cut result says so and returns `nextSince` (the last item's `at`) to continue from.
A call reports changes with `since < at <= until`, and every section's query is bounded by
the same `until`. `until` is the database clock minus 5 s (`SETTLE_MS`), never earlier
than `since`: a row is stamped with its transaction's start time, so a write still in
flight would otherwise commit behind the cursor and never be reported. Results therefore
lag real time by a few seconds, and a write transaction longer than that (a very large
calendar-feed sync) can still slip behind the cursor. `at` is microsecond UTC text and `since` is passed to SQL as given, since a millisecond
`Date` cursor would land below its own row and repeat it. A page ends before the instant it
would split, so paging never repeats or skips one; if a single instant holds more than 200
changes (one bulk statement), the page shows 200 of them, names it in `partialAt`, and the
next page moves past it — the rest of that instant are skipped rather than loop forever.
Calendar-feed (`origin = 'ics'`) events report only adds and removals: every poll rewrites
each feed row, so their `updated_at` is not a change.

| Section | Scope / module | Kinds (source columns) | Visibility |
|---|---|---|---|
| events | `calendar:read` | `event_added` / `_updated` / `_cancelled` (one per event, at its latest change: `created_at`, `updated_at`, `deleted_at`, synced `status = 'cancelled'`); `occurrence_changed` / `_cancelled` (`event_overrides`) | `visibleTo` (personal events only to their owner); no `who` (events record no author) |
| chores | `chores:read`, chores | `chore_completed` (`completed_at`, `completed_by`, awaiting approval flagged); `chore_added` (`chores.created_at`) | none beyond the household (chores are family-wide) |
| lists | `lists:read`, lists | `list_item_added` (`created_by`), `_checked` (`checked_at`, `checked_by`), `_removed` (`deleted_at`; removals matching an auto-clear rule are the sweep's and left out: on a custom list `deleted_at >= checked_at + auto_clear_checked`, on the grocery list a checked hand-added row (`week_start is null`) checked before the household week of its removal began) | templates and suggestions left out; meal-plan-built (`auto`) rows' adds and removals left out as rebuild noise |
| goals | `goals:read`, goals | `goal_logged` (`goal_logs.created_at`, amount, unit, the goal's `goalDisplay` progress) | `goalsVisibleTo`: no goal in a private list the caller isn't in |
| rewards | `rewards:read`, rewards on | `reward_earned` / `reward_spent` (`ledger_entries`, sign of `amount`) | household-wide, like `get_reward_balances` |
| meals | `meals:read`, meals | `meal_planned` / `meal_changed` / `meal_removed` (`meal_plan_entries`) | household-wide |

---

## 7. The PR stack

Web + api only; iOS (Connected apps in Settings, any native consent) follows after.
Each PR is based on the previous one and ships its own tests, changelog line and docs.

| PR | Section | Delivers | Size |
|---|---|---|---|
| plan | — | this document | — |
| 1 | §2 | `/mcp` endpoint (stateless JSON-RPC, version + Origin checks), tool registry with per-tool scopes + guard tests, the `/mcp` API-key carve-out, one `whoami` tool. Usable from Claude Code with an API key sent as `Authorization: Bearer waffled_…`. | ~2–3 days |
| 2 | §3 | Read tools, `find_*` + capture-verb write tools, create tools (service functions lifted out of their routes), `mcp_audit`. | ~1–2 weeks |
| 3 | §4 | OAuth 2.1: metadata, CIMD + DCR, authorize/token, `mintMcpAccess` + the `/mcp` verify path, `oauth_grants` / `oauth_refresh_tokens`, `ai.connect`, web consent route, Settings → Connected apps, the "Connect Claude" how-to. | ~2 weeks |
| 4 | §5 | Rate limits, the secrets-in-output guard test. (Audit rows already carry `grant_id`, from PR 3.) | ~2–3 days |
| 5 | §6 A | `whats_new(since)`, filtered through each module's read rules; roadmap item → Done. | ~2–3 days |
| 6 | §3 | Meal authoring: `create_recipe`, `create_meal`, `search_meals`, `plan_meal` taking a saved meal, `add_recipe_to_grocery_list`. Added after live testing showed recipes and combined meals were a first use case. | ~1 day |
| 7 | §3, §8 | Rhythms (9 tools), weekly planning (18 tools), `unplan_meal`, the MCP-only `rhythms:*` / `planning:*` scopes, `alsoNeeds` as a list, and the UI parity inventory. | ~2 days |
| 8 | §8 | Parent actions: chore delete / undo / send back; the reward catalog, redemption queue, awards, saving toward and conversions; goal, goal-list, step, log and calendar-recap writes (28 tools). Goal create/edit/delete validation moved into `goals-writes.ts` and the reward routes' SQL into `rewards.ts` services, shared with the routes. Planning focus and week target now need `goal.manage` unless the goal is the caller's alone. | ~1 day |

---

## 8. UI parity — every user action, mapped to a tool

Inventory taken 2026-12-11 from the web client (`apps/web/src/lib/api/*.ts`) and the
routes it calls, plus iOS where it reaches a route the web doesn't. **Tool** names the MCP
tool; **gap** is a candidate for the next batch; **out** is left out on purpose (reasons
below the tables). Gates: *tenant* = any member, *admin*, or a capability.

### Today, calendar, people

| Action | Gate | Tool |
|---|---|---|
| See today (events, chores, meals, grocery count) | tenant | `get_today` |
| See one member's overview | tenant | gap (minor: `list_family` + `get_today`) |
| Today card layout, weather | tenant | out (UI layout, ambient) |
| See events in a range / find one | tenant | `list_events`, `find_events` |
| Add / edit an event or series / move or cancel one occurrence | tenant | `add_event`, `update_event`, `reschedule_event`, `delete_event` |
| Edit fields on just this or the following occurrences | tenant | gap (`update_event` edits the whole series) |
| Event AI insight, heads-up, Sync now, list ICS feeds | tenant | gap (low) |
| ICS feeds, Google / Outlook connect | admin | out (admin, OAuth secrets) |
| See the family / whoami | tenant | `list_family`, `whoami` |
| Add / edit / remove members, household settings, modules, invites, logins, PINs, permissions | admin / self | out |

### Chores and rewards

| Action | Gate | Tool |
|---|---|---|
| See a day's chores / find one | tenant | `list_chores`, `find_chores` |
| Create / edit a chore (this, following, all) | `chore.manage` for others | `create_chore`, `update_chore` |
| Complete / claim / assign an occurrence | tenant / self-or-`chore.manage` | `complete_chore`, `reassign_chore` |
| Approve a submitted chore | `chore.approve` | `approve_chore` |
| Delete a chore (all, this day, following) | `chore.manage` | `delete_chore` |
| Undo a completion; reject (send back) a submission | own chore or `chore.approve` / `chore.approve` | `undo_chore`, `reject_chore` |
| Complete with a photo proof | tenant | out (camera) |
| Chore settings, proof photos | admin | out |
| See balances / the catalog / find a reward | tenant | `get_reward_balances`, `list_rewards`, `find_rewards` |
| Redeem a reward | self-or-`reward.manage` | `redeem_reward` |
| Create / edit / archive / restore a reward; see the archive | `reward.manage` | `create_reward`, `update_reward`, `archive_reward`, `restore_reward`, `list_rewards` (`archived`) |
| See redemptions; approve / deny one | tenant / `reward.approve` (a kid or teen never approves their own) | `list_redemptions`, `approve_redemption`, `deny_redemption` |
| Award a balance (spot award; there is no negative adjust in the app) | `reward.grant` (a kid or teen never awards themselves) | `award_balance` (chores module, works with the shop off) |
| Set "saving toward"; see and apply a conversion | self, an adult, or `reward.manage` / self-or-`reward.manage` | `set_saving_toward`, `list_conversions`, `apply_conversion` |
| Currencies, conversions setup, rewards settings | admin / `reward.manage` | out |

### Lists, pantry

| Action | Gate | Tool |
|---|---|---|
| See lists / the grocery list / find an item | tenant | `list_lists`, `get_grocery_list`, `find_list_items` |
| Create / rename a list | tenant | `create_list`, `update_list` |
| Add / edit / check / remove an item | tenant | `add_list_item`, `update_list_item`, `complete_list_item`, `delete_list_item` |
| Add a recipe's or meal's ingredients to grocery | tenant | `add_recipe_to_grocery_list` |
| Delete a list; clear checked items; clear grocery checks; rebuild grocery from the plan | tenant | `delete_list`, `clear_checked_items`, `clear_grocery_checks`, `rebuild_grocery_list` |
| Remove a recipe's or meal's ingredients from grocery | tenant | `remove_recipe_from_grocery_list` |
| Templates (list, apply, save as, unmark); pantry staples; bulk-edit items | tenant | `list_list_templates`, `apply_list_template`, `save_list_as_template`, `unmark_list_template`, `list_pantry_staples`, `add_pantry_staple`, `remove_pantry_staple`, `bulk_update_list_items` |
| Previously used store names | tenant | gap (low; `update_list_item` takes any store) |
| Pantry: see, add, edit, delete, consume, what can I cook | tenant | `list_pantry`, `add_pantry_item`, `update_pantry_item`, `delete_pantry_item`, `use_pantry_items`, `what_can_i_cook` |
| Pantry barcode / photo scan, locations and config | tenant | out (camera, settings) |

### Meals and recipes

| Action | Gate | Tool |
|---|---|---|
| See the plan | tenant | `get_meal_plan` |
| Plan a slot (recipe, saved meal, free text) | tenant | `plan_meal` |
| **Clear a slot** | tenant | `unplan_meal` |
| Auto-plan a week or month (library shuffle, applied with `plan_meal`); reroll; change pool picks; mark an entry cooked | tenant | `suggest_meal_plan`, `reroll_meal`, `set_meal_pick`, `mark_meal_cooked` |
| Search / read recipes, saved meals | tenant | `search_recipes`, `get_recipe`, `search_meals` |
| Create a recipe / a saved meal | tenant | `create_recipe`, `create_meal` |
| Edit / delete a recipe; edit / delete a saved meal; log a cook; collections | tenant | `update_recipe`, `delete_recipe`, `update_meal`, `delete_meal`, `log_cook`, `list_collections`, `create_collection`, `update_collection`, `delete_collection` |
| Pairings; edit or delete a logged cook | tenant | gap (low) |
| Meal builder fine edits (dishes, pool slots, order) | tenant | gap (low) |
| Recipe import (markdown, voice, photo), view pings, cookbook row prefs | tenant | out (the agent is the parser; binary; UI state) |
| Meal calendar settings | admin | out |

### Goals

| Action | Gate | Tool |
|---|---|---|
| See goals / find one | tenant | `list_goals`, `find_goals` |
| Log progress | self-or-`goal.manage` | `log_goal` |
| See one goal in full; create / edit / delete a goal | tenant / `goal.manage` unless self-only | `get_goal`, `create_goal`, `update_goal`, `delete_goal` (validation shared with the route in `goals-writes.ts`) |
| Tick a checklist step; edit / delete a log | tenant / `goal.manage` unless self-only | `set_goal_step`, `update_goal_log`, `delete_goal_log` |
| Goal lists: see, create; edit, delete | tenant / `goal.manage` | `list_goal_lists`, `create_goal_list`, `update_goal_list`, `delete_goal_list` |
| Goal-calendar recap: see, confirm, skip | tenant | `list_goal_recap`, `confirm_goal_recap`, `skip_goal_recap` |
| Goal-calendar suggestion tuning, note suggestions, Apple Health sync | tenant | out (UI tuning, device) |

### Rhythms

| Action | Gate | Tool |
|---|---|---|
| See rhythms / one with history / what needs attention | tenant | `list_rhythms`, `get_rhythm`, `list_rhythm_attention` |
| Add / edit / pause / resume / retire | tenant | `create_rhythm`, `update_rhythm`, `delete_rhythm` |
| Mark done / skip a period / book on the calendar | tenant | `complete_rhythm`, `skip_rhythm_period`, `book_rhythm` |

### Weekly planning (in the kiosk's order)

| Step · action | Gate | Tool |
|---|---|---|
| Open the week; start, jump, answer (primary or Skip), save, reopen, discard | tenant | `get_weekly_plan`, `start_planning_session`, `go_to_planning_step`, `finish_planning_step`, `discard_planning_session` |
| 1 Loose ends · read, route, settle (done / drop), park, fix a note | tenant | `get_planning_step`, `route_loose_end`, `resolve_loose_end`, `park_planning_note`, `update_planning_note` |
| 2 Calendar · read the week, add events | tenant | `get_planning_step`, event tools |
| 3 Horizon · read, park against a tag | tenant | `get_planning_step`, `park_planning_note` |
| 4 Family night · read, plan the night | tenant | `get_planning_step`, `plan_family_night` |
| 5 Connection · read, free slots for a pairing, link an event | tenant | `get_planning_step` (`people`), `add_event`, `link_connection_event` |
| 6 Goals · read, focus, week target | tenant / `goal.manage` unless self-only | `get_planning_step`, `set_goal_focus`, `set_goal_week_target` |
| 7 Meals · read, fill empty dinners, undo, shopping trip | tenant / `chore.manage` for someone else's trip | `get_planning_step`, `fill_empty_dinners`, `undo_filled_dinners`, `set_shopping_trip` |
| 8 Tasks · read, hand out chores | tenant | `get_planning_step`, chore tools |
| 9 Kids · read, answer, same as last week | tenant | `get_planning_step`, `answer_kid_week`, `repeat_kids_last_week` |
| 10 Recap · read, save the week | tenant | `get_planning_step`, `finish_planning_step` |
| Planning config (day, time, steps, Today card; which lists step 1 asks about) | admin / `planning.manage` | out (settings) |

### Elsewhere

| Action | Gate | Tool |
|---|---|---|
| Countdowns: see, add, edit, delete | tenant | `list_countdowns`, `add_countdown`, `update_countdown`, `delete_countdown` |
| Family night: see, plan an occurrence | tenant | `get_family_night`, `plan_family_night` |
| Family night config and schedule | admin | out |
| Photos: see, edit caption, delete | tenant | gap (low) |
| Photo upload | tenant | out (binary) |
| Waffled-Bite timers, quiet time, nudge | tenant | gap (optional) |
| Capture bar | tenant | out (the MCP client is the LLM; the find + action tools reuse its resolvers) |
| Account, password, email, API keys, Connected apps, OIDC, kiosk, updates, health | self / admin | out |

### Left out on purpose

- **Credentials and secrets:** passwords, email changes, PINs, member logins, API keys,
  OAuth grants and consent, OIDC and AI-provider config, calendar OAuth. An agent never
  mints or changes a credential.
- **Membership and permissions:** invites, adding or removing members, the permissions grid,
  module toggles. A prompt-injected agent holding these could widen its own reach.
- **Instance and devices:** kiosk and Waffled-Bite pairing, updates, the health report.
- **Admin configuration:** chore, rewards, meal-calendar, family-night and planning settings;
  currencies and conversion setup; ICS feeds; proof retention.
- **Destructive household-wide actions:** nothing that wipes a module or the household.
- **Binary and camera flows, UI-only state and telemetry:** photo, voice and barcode
  intake, chore photo proofs, HealthKit, layouts and row prefs, view pings, capture warm-up.

The gaps above are the candidates for the next batch.
