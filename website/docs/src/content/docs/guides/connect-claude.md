---
title: Connect Claude to Waffled
description: Add Waffled as a connector in Claude so it can read and update your household — signed in with your normal Waffled login.
---

You'll end up with Claude able to answer "what's for dinner Thursday?" or "which chores
are still open?", and to do things like "add milk to the grocery list" or "move soccer to
5pm" — acting as you, signed in with your ordinary Waffled login.

## Before you start: Claude has to be able to reach your server

**Connectors in claude.ai, Claude Desktop and the Claude mobile app call your server from
Anthropic's cloud, not from your computer.** So Waffled has to be on the public internet:

- reachable over **HTTPS** at a public hostname (for example `https://waffled.example.com`),
- with an **IPv4 address** (an `A` record) — private, CGNAT and loopback addresses are
  refused,
- and the URL must not redirect to another host.

Most installs are LAN-only, at an address like `http://192.168.1.20:8080`. That works for
everything else in Waffled, but not for these connectors. To give Waffled a public
hostname, put it behind a tunnel or a domain with Caddy's automatic TLS — see
[Reverse proxy & TLS](/install/reverse-proxy/).

**LAN-only?** You can still use [Claude Code](#claude-code-with-an-api-key) on a computer
on the same network, with an API key.

## 1. Find your MCP URL

Your server's MCP endpoint is your Waffled address plus `/mcp`:

```
https://<your-host>/mcp
```

Use exactly the address you open Waffled at, with no trailing slash.

## 2. Add Waffled as a custom connector

In Claude, open **Settings → Connectors**, choose **Add custom connector**, give it a name
(Waffled), and paste the MCP URL. Claude finds the sign-in page on its own; there is no
client ID or secret to enter.

## 3. Sign in and approve

Claude opens a Waffled page in your browser:

1. **Sign in** the way you normally do — password or your SSO button. If you are already
   signed in, this step is skipped.
2. **Approve the connection.** The page shows the app's name and **the site it will send
   you back to** (for Claude, `claude.ai`) — check it before you approve. If you belong to
   more than one household, pick the one Claude should use.
3. **Choose what it may do.** Reading is switched on and changing things is switched off
   until you turn it on — for example, leave **Add, move and cancel calendar events** off
   if you only want Claude to read your calendar. Rhythms, weekly planning and family night appear only
   when a tool for them exists; their switches work for AI connections only.

Approve, and the browser returns to Claude, which can now use Waffled.

## What Claude can do

Claude can read today's overview, the calendar, chores, the grocery list and your other
lists, the meal plan, goals, rewards and balances, the family and the recipe library (a
whole recipe, ingredients and steps included). With the matching switches on, it can add an
event, a list item, a chore or a planned meal; create a new list or rename one; write a
new recipe into your library ("save this recipe" — paste it, or point Claude at a page and
it reads the page for you); combine recipes you already have into a meal like "Taco
Tuesday" and plan it on a day; put a recipe's or a meal's ingredients on the grocery list
(pantry staples like salt and rice are skipped, as they are in the app); complete,
edit or reassign a chore, and approve one a kid submitted (a parent only); edit, check off or
remove a list item; edit an event or a whole repeating series, or move or cancel one
occurrence; clear a planned meal; log goal progress; and redeem a reward. It can also ask **what's new since** a time — handy for an
agent that checks in on its own every few hours.

Claude can also do the parent jobs, when you are allowed to: delete a chore (or one day of
it), undo a completion, and send a submitted chore back to redo; add, edit, archive and
restore rewards, approve or deny a redemption, and award stars on the spot; set what someone
is saving toward and trade one currency for another. For goals it can create, edit and
delete a goal, tick a checklist step, fix or remove a logged entry, manage goal lists, and
answer the "did these happen?" recap for events linked to a goal. A kid's connection can
still change their own goals and spend their own balance, as in the app.

With **Rhythms** on, Claude can see what is due or still to book, and add, edit, pause,
complete, skip or book a rhythm (booking puts a real event on the calendar, so it also needs
the calendar switch). With **Weekly Planning** on, Claude can run the planning session with
you, step by step in the same order as the kiosk: sort last week's loose ends, read the week,
set each goal list's focus, fill the empty dinners and set the shopping trip, answer each
kid's week, and save it. A step that changes another part of Waffled (goals, meals, chores)
also needs that part's switch.

Claude can also look after the rest of lists, meals and the pantry: delete a list (never the
grocery list), clear checked items, start the grocery list over or rebuild it from the meal
plan, take a recipe back off it, use templates and pantry staples, and edit several items at
once. With the **Pantry** switch it can see, add, edit, use up and remove pantry items and
say what you can cook. It can edit and delete recipes, saved meals and collections, log a
cook or mark a planned night cooked, draft a week or month of dinners from your own recipes
(nothing is planned until you say so), and reroll a saved meal's side dishes. Countdowns use
the calendar switches. With **Family night** on it can see the next family night and plan it
(adding it to the calendar also needs the calendar switch). Deleting a list, recipe, meal or
collection, clearing checked items, rebuilding the grocery list and taking a recipe's ingredients
back off it are marked as destructive, so Claude should check with you first. The full list is in the
[feature matrix](/reference/features/#modules--extensibility).

It can never do more than you can: a tool is hidden when its module is off for the
household, and every change is held to your own [permissions](/concepts/permissions/). Each
change Claude makes is recorded against the connection that made it.

## Disconnect

Open **Settings → Connected apps** in Waffled, find the connection and choose **Revoke**.
Claude loses access on its very next request. To use it again, connect it again.

(The iPhone and iPad app does not show Connected apps yet; use the web app.)

## Kids and teens

Whether someone may connect an AI app is the **Connect AI apps** permission
(`ai.connect`). It is on for adults and off for teens and kids by default; an admin can
change it per role in **Settings → Family & People → Permissions**. Turning it off for a
role cuts off that role's existing connections on their next request too — not just new
ones.

## Claude Code with an API key

[Claude Code](https://claude.com/claude-code) can also connect with an API key instead of
signing in. This is the way to go when Waffled is only on your LAN, since Claude Code runs
on your own computer.

1. In Waffled, open **Settings → API Keys** (an admin tab; only admins can create keys) and
   create a key with the scopes Claude should have. A key expires after 90 days unless you
   pick a date (up to a year out), and you make a new key when it runs out. For an agent you
   don't want to renew, tick **Never expires**: anyone holding that key keeps access until you
   revoke it, so keep it somewhere safe.
2. Add the server to Claude Code:

   ```bash
   claude mcp add --transport http waffled https://<your-host>/mcp \
     --header "Authorization: Bearer waffled_..."
   ```

A key acts as the person who made it, limited to its scopes, exactly like a connection.
Revoke it in **Settings → API Keys**.
