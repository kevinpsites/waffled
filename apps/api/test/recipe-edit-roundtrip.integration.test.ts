// The recipe editor round-trip: what the editor loads (effective tags and meta), what
// its PATCH writes, and what the recipe page and the Cookbook filters then show must
// agree. Also course from a legacy mealType, and collection membership on the recipe
// write itself.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startHarness, json, type Harness } from './helpers/app'

let h: Harness
let foreignCollectionId = ''

beforeAll(async () => {
  h = await startHarness()
  const other = await h.sql<{ id: string }>(`insert into households (name, timezone) values ('Other','UTC') returning id`)
  foreignCollectionId = (
    await h.sql<{ id: string }>(`insert into collections (household_id, name) values ($1, 'Theirs') returning id`, [other[0].id])
  )[0].id
}, 120_000)

afterAll(async () => {
  await h?.stop()
})

type Card = { type: string; id: string; tags: string[]; course: string; cuisine: string | null }

async function browse(query = '') {
  const res = await h.call('GET', `/api/cookbook/browse?set=recipes${query}`)
  expect(res.statusCode).toBe(200)
  return json(res) as { items: Card[]; filterOptions: { tags: string[]; cuisines: string[]; courses: string[] } }
}

async function collection(name: string): Promise<string> {
  const res = await h.call('POST', '/api/collections', { name })
  expect(res.statusCode).toBe(201)
  return json(res).collection.id
}

describe('editing tags and meta round-trips', () => {
  it('the recipe page, browse cards and filter options all show what the editor saved', async () => {
    // An imported recipe the family then customised through overrides (the recipe page's
    // old tag and meta edits): source tags rt-alpha, rt-beta, rt-gamma; rt-gamma hidden,
    // rt-added added, cuisine overridden; plus a swap that must survive the edit.
    const [{ id }] = await h.sql<{ id: string }>(
      `insert into recipes (household_id, title, tags, cuisine, overrides)
       values ($1, 'Rt curry', array['rt-alpha','rt-beta','rt-gamma'], 'RtSource',
               '{"addedTags":["rt-added"],"removedTags":["rt-gamma"],"meta":{"cuisine":"RtOverride"},"subs":{"rice":"cauliflower rice"}}')
       returning id`,
      [h.householdId]
    )
    const loaded = json(await h.call('GET', `/api/recipes/${id}`)).recipe
    expect([...loaded.tags].sort()).toEqual(['rt-added', 'rt-alpha', 'rt-beta'])
    expect(loaded.cuisine).toBe('RtOverride')

    // The editor drops a source tag (rt-alpha) and the added one, brings back the hidden
    // one, adds a new one, and changes course and cuisine.
    const res = await h.call('PATCH', `/api/recipes/${id}`, {
      tags: ['rt-beta', 'rt-gamma', 'rt-new'],
      course: 'side',
      cuisine: 'RtEdited',
    })
    expect(res.statusCode).toBe(200)
    const patched = json(res).recipe
    const want = ['rt-beta', 'rt-gamma', 'rt-new']
    expect([...patched.tags].sort()).toEqual(want)
    expect(patched.cuisine).toBe('RtEdited')
    expect(patched.course).toBe('side')
    // The clients re-send this blob on a swap or step-note edit, so it must come back clean.
    expect(patched.overrides.addedTags ?? []).toEqual([])
    expect(patched.overrides.removedTags ?? []).toEqual([])
    expect(patched.overrides.meta?.cuisine).toBeUndefined()
    expect(patched.overrides.subs).toEqual({ rice: 'cauliflower rice' })

    const page = json(await h.call('GET', `/api/recipes/${id}`)).recipe
    expect([...page.tags].sort()).toEqual(want)
    expect(page.cuisine).toBe('RtEdited')
    expect(page.course).toBe('side')

    const b = await browse()
    const card = b.items.find((c) => c.id === id)!
    expect([...card.tags].sort()).toEqual(want)
    expect(card.course).toBe('side')
    expect(card.cuisine).toBe('RtEdited')
    const rtTags = b.filterOptions.tags.filter((t) => t.startsWith('rt-'))
    expect(rtTags.sort()).toEqual(want)
    expect(b.filterOptions.cuisines).toContain('RtEdited')
    expect(b.filterOptions.cuisines).not.toContain('RtOverride')
    expect(b.filterOptions.courses).toContain('side')

    // The filters find it by its new values and not by the old ones.
    expect((await browse('&tag=rt-gamma')).items.map((c) => c.id)).toContain(id)
    expect((await browse('&tag=rt-alpha')).items.map((c) => c.id)).not.toContain(id)
    expect((await browse('&tag=rt-added')).items.map((c) => c.id)).not.toContain(id)
    expect((await browse('&course=side')).items.map((c) => c.id)).toContain(id)
  })

  it('an edited meta field wins over an older override, and dietary too', async () => {
    const [{ id }] = await h.sql<{ id: string }>(
      `insert into recipes (household_id, title, protein, dietary, overrides)
       values ($1, 'Rt tacos', 'beef', array['dairy-free'], '{"meta":{"protein":"pork","effort":"weekend"},"dietary":["gluten-free"]}')
       returning id`,
      [h.householdId]
    )
    const res = await h.call('PATCH', `/api/recipes/${id}`, { protein: 'chicken', dietary: ['vegetarian'] })
    expect(res.statusCode).toBe(200)
    const page = json(await h.call('GET', `/api/recipes/${id}`)).recipe
    expect(page.protein).toBe('chicken')
    expect(page.dietary).toEqual(['vegetarian'])
    // A field the edit did not send keeps its override.
    expect(page.effort).toBe('weekend')
  })

  it('a PATCH that does not send tags leaves the tag overrides alone', async () => {
    const [{ id }] = await h.sql<{ id: string }>(
      `insert into recipes (household_id, title, tags, overrides)
       values ($1, 'Rt soup', array['rt-soup'], '{"addedTags":["rt-cozy"]}') returning id`,
      [h.householdId]
    )
    await h.call('PATCH', `/api/recipes/${id}`, { isFavorite: true })
    const page = json(await h.call('GET', `/api/recipes/${id}`)).recipe
    expect([...page.tags].sort()).toEqual(['rt-cozy', 'rt-soup'])
  })
})

describe('malformed tag overrides', () => {
  it.each([
    ['nulls in the lists', { addedTags: ['rt-odd', null], removedTags: [null] }, ['rt-base', 'rt-odd']],
    ['objects instead of lists', { addedTags: { a: null }, removedTags: { b: 'x' } }, ['rt-base']],
  ])('%s: the recipe page and browse still load', async (_name, overrides, tags) => {
    const id = json(await h.call('POST', '/api/recipes', { title: `Rt odd ${_name}`, tags: ['rt-base'] })).recipe.id
    const patched = await h.call('PATCH', `/api/recipes/${id}`, { overrides })
    expect(patched.statusCode).toBe(200)
    expect([...json(await h.call('GET', `/api/recipes/${id}`)).recipe.tags].sort()).toEqual(tags)
    const card = (await browse()).items.find((c) => c.id === id)!
    expect([...card.tags].sort()).toEqual(tags)
  })

  it.each([
    ['a null list', '{"addedTags":null,"removedTags":null}', ['rt-stored']],
    ['an object for a list', '{"addedTags":{"a":1},"removedTags":{"b":1}}', ['rt-stored']],
    ['nulls in the lists', '{"addedTags":["rt-extra",null],"removedTags":[null]}', ['rt-extra', 'rt-stored']],
    ['numbers in the lists', '{"addedTags":[7],"removedTags":[7]}', ['rt-stored']],
  ])('already stored with %s: the page and browse agree', async (name, overrides, tags) => {
    const [{ id }] = await h.sql<{ id: string }>(
      `insert into recipes (household_id, title, tags, overrides) values ($1, $2, array['rt-stored'], $3) returning id`,
      [h.householdId, `Rt stored ${name}`, overrides]
    )
    const page = await h.call('GET', `/api/recipes/${id}`)
    expect(page.statusCode).toBe(200)
    expect([...json(page).recipe.tags].sort()).toEqual(tags)
    const card = (await browse()).items.find((c) => c.id === id)!
    expect([...card.tags].sort()).toEqual(tags)
    await h.sql(`delete from recipes where id = $1`, [id])
  })
})

describe('course from a legacy mealType', () => {
  it.each([
    ['side', 'side'],
    ['dessert', 'dessert'],
    ['snack', 'snack'],
    ['full-meal', 'main'],
    ['dinner', 'main'],
  ])('a create with mealType %s and no course lands as %s', async (mealType, course) => {
    const res = await h.call('POST', '/api/recipes', { title: `Rt legacy ${mealType}`, mealType })
    expect(res.statusCode).toBe(201)
    expect(json(res).recipe.course).toBe(course)
  })

  it('an explicit course wins over mealType', async () => {
    const res = await h.call('POST', '/api/recipes', { title: 'Rt explicit', mealType: 'side', course: 'main' })
    expect(json(res).recipe.course).toBe('main')
  })
})

describe('collections on the recipe write', () => {
  it('a new recipe joins the collections it is created with', async () => {
    const a = await collection('Rt weeknight')
    const b = await collection('Rt seafood')
    const res = await h.call('POST', '/api/recipes', { title: 'Rt shrimp', collectionIds: [a, b] })
    expect(res.statusCode).toBe(201)
    const id = json(res).recipe.id
    expect([...json(res).recipe.collectionIds].sort()).toEqual([a, b].sort())
    const page = json(await h.call('GET', `/api/recipes/${id}`)).recipe
    expect([...page.collectionIds].sort()).toEqual([a, b].sort())
  })

  it('PATCH replaces the membership, and leaving it out changes nothing', async () => {
    const a = await collection('Rt one')
    const b = await collection('Rt two')
    const id = json(await h.call('POST', '/api/recipes', { title: 'Rt pasta', collectionIds: [a] })).recipe.id

    const res = await h.call('PATCH', `/api/recipes/${id}`, { collectionIds: [b] })
    expect(res.statusCode).toBe(200)
    // The editor hands this straight to the recipe page, so it carries the membership.
    expect(json(res).recipe.collectionIds).toEqual([b])
    expect(json(await h.call('GET', `/api/recipes/${id}`)).recipe.collectionIds).toEqual([b])

    await h.call('PATCH', `/api/recipes/${id}`, { title: 'Rt pasta bake' })
    expect(json(await h.call('GET', `/api/recipes/${id}`)).recipe.collectionIds).toEqual([b])

    await h.call('PATCH', `/api/recipes/${id}`, { collectionIds: [] })
    expect(json(await h.call('GET', `/api/recipes/${id}`)).recipe.collectionIds).toEqual([])
  })

  it("another household's collection is refused, and the create writes nothing", async () => {
    const res = await h.call('POST', '/api/recipes', { title: 'Rt sneaky', collectionIds: [foreignCollectionId] })
    expect(res.statusCode).toBe(400)
    const rows = await h.sql(`select id from recipes where household_id = $1 and title = 'Rt sneaky'`, [h.householdId])
    expect(rows).toHaveLength(0)
    expect((await h.call('POST', '/api/recipes', { title: 'Rt bad id', collectionIds: ['nope'] })).statusCode).toBe(400)
  })

  it("a PATCH with another household's collection changes nothing", async () => {
    const a = await collection('Rt keep')
    const id = json(await h.call('POST', '/api/recipes', { title: 'Rt stew', collectionIds: [a] })).recipe.id
    const res = await h.call('PATCH', `/api/recipes/${id}`, { title: 'Rt stew renamed', collectionIds: [foreignCollectionId] })
    expect(res.statusCode).toBe(400)
    const page = json(await h.call('GET', `/api/recipes/${id}`)).recipe
    expect(page.title).toBe('Rt stew')
    expect(page.collectionIds).toEqual([a])
  })

  it('a deleted collection is refused', async () => {
    const a = await collection('Rt gone')
    expect((await h.call('DELETE', `/api/collections/${a}`)).statusCode).toBe(204)
    expect((await h.call('POST', '/api/recipes', { title: 'Rt orphan', collectionIds: [a] })).statusCode).toBe(400)
  })
})
