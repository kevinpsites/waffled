// 0110_cookbook backfills: course from meal_type/category, collections from the
// free-text recipes.collection, plan-entry kinds from the old title conventions, and
// template links for meal-builder copies. Migrates to just before 0110, seeds
// legacy-shaped rows, then runs it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { Client } from 'pg'
import { readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from './helpers/pg'
import { runMigrations } from '../src/migrate'

const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const countBefore = () => readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql') && f < '0110_').length

let pg: StartedPostgreSqlContainer
let client: Client
const id: Record<string, string> = {}

async function one<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T> {
  return (await client.query(text, params)).rows[0] as T
}

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16').start()
  const url = pg.getConnectionUri()
  await runMigrations(url, MIGRATIONS_DIR, countBefore())
  client = new Client({ connectionString: url })
  await client.connect()

  id.h = (await one<{ id: string }>(`insert into households (name, timezone) values ('Legacy','UTC') returning id`)).id
  const recipe = async (title: string, cols: Record<string, unknown>) => {
    const keys = Object.keys(cols)
    const r = await one<{ id: string }>(
      `insert into recipes (household_id, title${keys.map((k) => `, ${k}`).join('')})
       values ($1, $2${keys.map((_, i) => `, $${i + 3}`).join('')}) returning id`,
      [id.h, title, ...Object.values(cols)]
    )
    return r.id
  }
  id.fullMeal = await recipe('Pot roast', { meal_type: 'full-meal', category: 'dinner', collection: 'Sunday dinners' })
  id.side = await recipe('White rice', { meal_type: 'side', category: 'dinner', collection: 'Rice dishes' })
  id.dessert = await recipe('Brownies', { meal_type: null, category: 'dessert' })
  id.snack = await recipe('Trail mix', { meal_type: null, category: 'snack' })
  id.plain = await recipe('Tacos', { meal_type: null, category: 'dinner', collection: 'Rice dishes' })
  id.blankCollection = await recipe('Toast', { category: 'breakfast', collection: '  ' })

  const plan = await one<{ id: string }>(
    `insert into meal_plans (household_id, start_date, end_date) values ($1, current_date, current_date + 6) returning id`,
    [id.h]
  )
  const entry = async (offset: number, mealType: string, title: string | null, recipeId: string | null = null, mealId: string | null = null) =>
    (
      await one<{ id: string }>(
        `insert into meal_plan_entries (household_id, meal_plan_id, date, meal_type, title, recipe_id, meal_id)
         values ($1,$2,current_date + $3::int,$4,$5,$6,$7) returning id`,
        [id.h, plan.id, offset, mealType, title, recipeId, mealId]
      )
    ).id
  id.eLeft = await entry(0, 'lunch', 'Leftovers')
  id.eOut = await entry(1, 'dinner', 'Eating out')
  id.eTry = await entry(2, 'dinner', 'Try something new')
  id.eNote = await entry(3, 'dinner', 'Fish')
  id.eRecipe = await entry(4, 'dinner', null, id.plain)

  id.template = (await one<{ id: string }>(`insert into meals (household_id, name, is_saved, created_at) values ($1,'Taco night',true, now() - interval '2 days') returning id`, [id.h])).id
  id.copy = (await one<{ id: string }>(`insert into meals (household_id, name, is_saved) values ($1,'Taco night',false) returning id`, [id.h])).id
  id.oneOff = (await one<{ id: string }>(`insert into meals (household_id, name, is_saved) values ($1,'Random plate',false) returning id`, [id.h])).id
  id.eMeal = await entry(5, 'dinner', 'Taco night', null, id.copy)

  await runMigrations(url, MIGRATIONS_DIR)
}, 120_000)

afterAll(async () => {
  await client?.end()
  await pg?.stop()
})

describe('0110 cookbook backfill', () => {
  it('derives course from meal_type, then category, else main', async () => {
    const rows = (await client.query<{ id: string; course: string }>(`select id, course from recipes where household_id=$1`, [id.h])).rows
    const course = Object.fromEntries(rows.map((r) => [r.id, r.course]))
    expect(course[id.fullMeal]).toBe('main')
    expect(course[id.side]).toBe('side')
    expect(course[id.dessert]).toBe('dessert')
    expect(course[id.snack]).toBe('snack')
    expect(course[id.plain]).toBe('main')
  })

  it('keeps every existing recipe (nothing lands in To try)', async () => {
    const r = await one<{ n: number }>(`select count(*)::int as n from recipes where household_id=$1 and to_try`, [id.h])
    expect(r.n).toBe(0)
  })

  it('drops the never-settable single rating column', async () => {
    const r = await one<{ n: number }>(
      `select count(*)::int as n from information_schema.columns where table_name='recipes' and column_name='rating'`
    )
    expect(r.n).toBe(0)
  })

  it('turns each distinct recipes.collection into a collection holding its recipes', async () => {
    const cols = (
      await client.query<{ name: string; ids: string[] }>(
        `select c.name, array_agg(ci.recipe_id order by ci.recipe_id) as ids
           from collections c join collection_items ci on ci.collection_id = c.id
          where c.household_id=$1 group by c.name order by c.name`,
        [id.h]
      )
    ).rows
    expect(cols.map((c) => c.name)).toEqual(['Rice dishes', 'Sunday dinners'])
    expect(cols[0].ids.sort()).toEqual([id.side, id.plain].sort())
    expect(cols[1].ids).toEqual([id.fullMeal])
  })

  it('types plan entries by the old title conventions', async () => {
    const rows = (await client.query<{ id: string; kind: string }>(`select id, kind from meal_plan_entries where household_id=$1`, [id.h])).rows
    const kind = Object.fromEntries(rows.map((r) => [r.id, r.kind]))
    expect(kind[id.eLeft]).toBe('leftovers')
    expect(kind[id.eOut]).toBe('eating_out')
    expect(kind[id.eTry]).toBe('try_new')
    expect(kind[id.eNote]).toBe('note')
    expect(kind[id.eRecipe]).toBe('recipe')
    expect(kind[id.eMeal]).toBe('meal')
  })

  it('links a scheduled copy to the saved meal it was copied from (by name)', async () => {
    const copy = await one<{ template_id: string | null }>(`select template_id from meals where id=$1`, [id.copy])
    expect(copy.template_id).toBe(id.template)
    const oneOff = await one<{ template_id: string | null }>(`select template_id from meals where id=$1`, [id.oneOff])
    expect(oneOff.template_id).toBeNull()
    const tpl = await one<{ template_id: string | null }>(`select template_id from meals where id=$1`, [id.template])
    expect(tpl.template_id).toBeNull()
  })
})
