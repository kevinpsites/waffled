-- Up Migration
-- overrides is free-form JSON: a tag list that isn't a list made this throw, which failed
-- browse for the whole household, and a null in removedTags hid every tag. Same rule as
-- cleanOverrides in meals.service.ts: only text entries of a real list count.
create or replace function recipe_effective_tags(tags text[], overrides jsonb)
returns text[] language sql immutable as $$
  select coalesce(array_agg(distinct t), '{}')
    from unnest(coalesce(tags, '{}') || array(
           select e #>> '{}'
             from jsonb_array_elements(
                    case when jsonb_typeof(overrides->'addedTags') = 'array' then overrides->'addedTags' else '[]'::jsonb end) as e
            where jsonb_typeof(e) = 'string')) as t
   where lower(t) not in (
     select lower(e #>> '{}')
       from jsonb_array_elements(
              case when jsonb_typeof(overrides->'removedTags') = 'array' then overrides->'removedTags' else '[]'::jsonb end) as e
      where jsonb_typeof(e) = 'string')
$$;

-- Down Migration
create or replace function recipe_effective_tags(tags text[], overrides jsonb)
returns text[] language sql immutable as $$
  select coalesce(array_agg(distinct t), '{}')
    from unnest(coalesce(tags, '{}') || coalesce(
           array(select jsonb_array_elements_text(coalesce(overrides->'addedTags', '[]'::jsonb))), '{}')) as t
   where lower(t) not in (
     select lower(x) from jsonb_array_elements_text(coalesce(overrides->'removedTags', '[]'::jsonb)) as x)
$$;
