-- Up Migration
-- Cookbook + Plan redesign (docs/product/cookbook-redesign-plan.md): course, To try, a
-- cook log, pairings, collections, pool slots + picks on meals, and typed plan entries.
-- meal_recipes stays exactly as it is: it IS the list of fixed slots.

-- ── Recipes: course + To try; the never-settable single rating goes ─────────────
alter table recipes add column if not exists course text;
update recipes set course = case
    when lower(coalesce(overrides->'meta'->>'mealType', meal_type)) in ('side', 'dessert', 'snack')
      then lower(coalesce(overrides->'meta'->>'mealType', meal_type))
    when lower(coalesce(overrides->'meta'->>'mealType', meal_type)) in ('main', 'full-meal', 'full meal', 'dinner', 'lunch', 'breakfast')
      then 'main'
    when lower(category) in ('dessert', 'snack') then lower(category)
    else 'main'
  end
  where course is null;
alter table recipes alter column course set default 'main';
alter table recipes alter column course set not null;
alter table recipes add constraint recipes_course_check check (course in ('main', 'side', 'dessert', 'snack'));

alter table recipes add column if not exists to_try boolean not null default false;
alter table recipes drop column if exists rating;

-- A recipe's tags as the app shows them: source tags plus the user's added tags, minus
-- the removed ones (recipes.overrides). Pools and filters match on this.
create or replace function recipe_effective_tags(tags text[], overrides jsonb)
returns text[] language sql immutable as $$
  select coalesce(array_agg(distinct t), '{}')
    from unnest(coalesce(tags, '{}') || coalesce(
           array(select jsonb_array_elements_text(coalesce(overrides->'addedTags', '[]'::jsonb))), '{}')) as t
   where lower(t) not in (
     select lower(x) from jsonb_array_elements_text(coalesce(overrides->'removedTags', '[]'::jsonb)) as x)
$$;

-- ── Cook log ────────────────────────────────────────────────────────────────────
-- One row per "Mark cooked". recipes.cooked_count stays the counter (history before
-- this table is not reconstructed). Ratings are one set per household per cook.
create table if not exists recipe_cooks (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references households(id) on delete cascade,
  recipe_id     uuid not null references recipes(id) on delete cascade,
  cooked_on     date not null default current_date,
  note          text,
  taste         smallint check (taste between 1 and 5),
  filling       smallint check (filling between 1 and 5),
  cost          smallint check (cost between 1 and 5),
  entry_id      uuid references meal_plan_entries(id) on delete set null,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  foreign key (household_id, created_by) references persons (household_id, id) on delete set null (created_by)
);
create index if not exists recipe_cooks_recipe_idx on recipe_cooks (recipe_id, cooked_on desc, created_at desc);

-- ── Pairings: "pairs well with" a recipe OR a tag ──────────────────────────────
create table if not exists recipe_pairings (
  id                uuid primary key default gen_random_uuid(),
  household_id      uuid not null references households(id) on delete cascade,
  recipe_id         uuid not null references recipes(id) on delete cascade,
  paired_recipe_id  uuid references recipes(id) on delete cascade,
  paired_tag        text,
  sort_order        int not null default 0,
  created_at        timestamptz not null default now(),
  check ((paired_recipe_id is null) <> (paired_tag is null)),
  check (paired_recipe_id is distinct from recipe_id)
);
create index if not exists recipe_pairings_recipe_idx on recipe_pairings (recipe_id, sort_order);

-- ── Collections ─────────────────────────────────────────────────────────────────
-- User-made groupings of recipes and meals. recipes.collection (the ingest source
-- folder) seeds them below and stays as provenance.
create table if not exists collections (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references households(id) on delete cascade,
  name          text not null,
  emoji         text,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  foreign key (household_id, created_by) references persons (household_id, id) on delete set null (created_by)
);
create unique index if not exists collections_household_name_uniq
  on collections (household_id, lower(name)) where deleted_at is null;

create table if not exists collection_items (
  id             uuid primary key default gen_random_uuid(),
  collection_id  uuid not null references collections(id) on delete cascade,
  recipe_id      uuid references recipes(id) on delete cascade,
  meal_id        uuid references meals(id) on delete cascade,
  added_at       timestamptz not null default now(),
  check ((recipe_id is null) <> (meal_id is null))
);
create unique index if not exists collection_items_recipe_uniq on collection_items (collection_id, recipe_id) where recipe_id is not null;
create unique index if not exists collection_items_meal_uniq on collection_items (collection_id, meal_id) where meal_id is not null;
create index if not exists collection_items_recipe_idx on collection_items (recipe_id) where recipe_id is not null;
create index if not exists collection_items_meal_idx on collection_items (meal_id) where meal_id is not null;

insert into collections (household_id, name)
select distinct on (household_id, lower(btrim(collection))) household_id, btrim(collection)
  from recipes
 where deleted_at is null and collection is not null and btrim(collection) <> ''
 order by household_id, lower(btrim(collection)), btrim(collection)
on conflict do nothing;

insert into collection_items (collection_id, recipe_id)
select c.id, r.id
  from recipes r
  join collections c on c.household_id = r.household_id and c.deleted_at is null
                    and lower(c.name) = lower(btrim(r.collection))
 where r.deleted_at is null
on conflict do nothing;

-- ── Meals: template link, pool slots, picks ─────────────────────────────────────
-- Scheduling a saved meal copies it, so the copy is that night's instance; template_id
-- points it back at the saved meal. Existing copies are linked by name.
alter table meals add column if not exists template_id uuid references meals(id) on delete set null;
update meals c set template_id = (
    select t.id from meals t
     where t.household_id = c.household_id and t.is_saved and t.deleted_at is null
       and lower(t.name) = lower(c.name) and t.created_at <= c.created_at
     order by t.created_at desc limit 1)
 where not c.is_saved and c.template_id is null;
create index if not exists meals_template_idx on meals (template_id) where template_id is not null;

-- "Pick N from a pool" slots. A pool is a tag, a collection, or a hand-picked list.
-- sort_order shares one sequence with meal_recipes so fixed and pool slots interleave.
create table if not exists meal_pool_slots (
  id                  uuid primary key default gen_random_uuid(),
  meal_id             uuid not null references meals(id) on delete cascade,
  role                text not null default 'side',
  sort_order          int not null default 0,
  pick_count          int not null default 1 check (pick_count between 1 and 10),
  pool_kind           text not null check (pool_kind in ('tag', 'collection', 'recipes')),
  pool_tag            text,
  pool_collection_id  uuid references collections(id) on delete set null,
  pool_recipe_ids     uuid[] not null default '{}',
  avoid_last_pick     boolean not null default true,
  -- On a scheduled copy: the template slot it was copied from ("avoid last pick").
  source_slot_id      uuid references meal_pool_slots(id) on delete set null,
  created_at          timestamptz not null default now()
);
create index if not exists meal_pool_slots_meal_idx on meal_pool_slots (meal_id, sort_order);
create index if not exists meal_pool_slots_source_idx on meal_pool_slots (source_slot_id) where source_slot_id is not null;

create table if not exists meal_pool_picks (
  slot_id     uuid not null references meal_pool_slots(id) on delete cascade,
  pick_index  int not null check (pick_index >= 0),
  recipe_id   uuid not null references recipes(id) on delete cascade,
  locked      boolean not null default false,
  picked_at   timestamptz not null default now(),
  primary key (slot_id, pick_index)
);

-- ── Plan entries: a typed kind + a subtitle ─────────────────────────────────────
-- The title regexes mirror isLeftovers / isEatingOut / isTryNew in the web's
-- components/MealsColumn.tsx, so existing nights keep their look.
alter table meal_plan_entries add column if not exists kind text;
alter table meal_plan_entries add column if not exists detail text;
update meal_plan_entries set kind = case
    when recipe_id is not null then 'recipe'
    when meal_id is not null then 'meal'
    when title ~* '^\s*leftovers\s*$' then 'leftovers'
    when title ~* '\y(eating|eat|dining|going)\s*out|take\s*-?out|order(ing)?\s+in|delivery|takeaway\y' then 'eating_out'
    when title ~* 'try something new|try new' then 'try_new'
    else 'note'
  end
  where kind is null;
alter table meal_plan_entries alter column kind set default 'note';
alter table meal_plan_entries alter column kind set not null;
alter table meal_plan_entries add constraint meal_plan_entries_kind_check
  check (kind in ('recipe', 'meal', 'leftovers', 'eating_out', 'try_new', 'note'));

-- ── One expansion of a planned night into its recipes ──────────────────────────
-- A direct recipe, or the night's meal: its fixed recipes plus its picks. Grocery,
-- the week grid, the calendar title, the entry lookup and cook logging read this.
create or replace view meal_plan_entry_dishes as
select e.id as entry_id, e.household_id, e.date, e.meal_type, e.recipe_id,
       'main'::text as role, 'recipe'::text as source, null::uuid as slot_id,
       null::int as pick_index, false as locked, 0 as sort_order
  from meal_plan_entries e
 where e.deleted_at is null and e.recipe_id is not null
union all
select e.id, e.household_id, e.date, e.meal_type, mr.recipe_id,
       mr.role, 'fixed', null, null, false, mr.sort_order
  from meal_plan_entries e
  join meals m on m.id = e.meal_id and m.deleted_at is null
  join meal_recipes mr on mr.meal_id = m.id
 where e.deleted_at is null
union all
select e.id, e.household_id, e.date, e.meal_type, p.recipe_id,
       s.role, 'pick', s.id, p.pick_index, p.locked, s.sort_order
  from meal_plan_entries e
  join meals m on m.id = e.meal_id and m.deleted_at is null
  join meal_pool_slots s on s.meal_id = m.id
  join meal_pool_picks p on p.slot_id = s.id
 where e.deleted_at is null;

-- Down Migration
drop view if exists meal_plan_entry_dishes;
alter table meal_plan_entries drop constraint if exists meal_plan_entries_kind_check;
alter table meal_plan_entries drop column if exists detail;
alter table meal_plan_entries drop column if exists kind;
drop table if exists meal_pool_picks;
drop table if exists meal_pool_slots;
drop index if exists meals_template_idx;
alter table meals drop column if exists template_id;
drop table if exists collection_items;
drop table if exists collections;
drop table if exists recipe_pairings;
drop table if exists recipe_cooks;
drop function if exists recipe_effective_tags(text[], jsonb);
alter table recipes add column if not exists rating numeric;
alter table recipes drop column if exists to_try;
alter table recipes drop constraint if exists recipes_course_check;
alter table recipes drop column if exists course;
