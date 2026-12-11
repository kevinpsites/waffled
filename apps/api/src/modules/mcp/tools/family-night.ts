// Family night: see the next gathering and plan it. Config and the standing weekly series
// stay admin settings (out of scope, docs/product/mcp-plan.md §8).
import { createOccurrenceEvent, getConfig, getView, readOccurrenceEventDetails, upsertOccurrence, type FamilyNightView } from '../../familyNight/familyNight'
import { assertPersonsInHousehold } from '../../../platform/household-refs'
import { callerHas, defineTool, ToolInputError } from '../registry'
import { clip, DATE_SCHEMA, ID_SCHEMA, isIsoDate, isUuid, optEnum, optString } from '../args'
import { DATA_NOTE, READ, WRITE } from './shared'

const MAX_PARTS = 20
const STATUSES = ['planned', 'done', 'skipped'] as const

function presentNext(v: FamilyNightView) {
  const n = v.next
  return {
    date: n.date,
    theme: n.theme,
    notes: clip(n.notes),
    status: n.status,
    eventId: n.eventId,
    parts: n.assignments.map((a) => ({ partId: a.partId, label: a.label, emoji: a.emoji, personId: a.personId, personName: a.personName, detail: a.detail, suggested: a.suggested })),
  }
}

function describeNext(n: ReturnType<typeof presentNext>): string {
  const parts = n.parts.map((p) => `${p.label}: ${p.personName ?? 'nobody'}${p.detail ? ` (${p.detail})` : ''}${p.suggested ? ' (suggested)' : ''}`).join('; ')
  return `Family night ${n.date}${n.theme ? `, "${n.theme}"` : ''}: ${parts || 'no parts'}.`
}

defineTool({
  name: 'get_family_night',
  description:
    "The next family night: its date, theme, notes, calendar event and each part of the agenda (activity, treat, check-in…) with who has it and what it is. suggested: true marks a person the rotation proposes that nobody has confirmed yet. members lists who can take a part (with family:read). Plan it with plan_family_night." +
    DATA_NOTE,
  scope: 'familyNight:read',
  module: 'familyNight',
  annotations: { title: 'Get family night', ...READ },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (tenant, _args, ctx) => {
    const view = await getView(tenant.householdId)
    const next = presentNext(view)
    const members = callerHas(ctx, 'family:read') ? { members: view.members.map((m) => ({ id: m.id, name: m.name })) } : {}
    return { data: { next, ...members }, summary: describeNext(next) }
  },
})

defineTool({
  name: 'plan_family_night',
  description:
    "Plan a family night (default the next one; date picks another): set its theme, notes or status, and hand out parts. Each part in parts names a partId from get_family_night with personId (a member id; null for nobody) and/or detail (what it is, e.g. \"Uno\"; \"\" clears it); a part left out keeps what it had. addToCalendar puts this one night on the calendar (needs calendar:write): time HH:MM in the household's time zone and durationMin default to the family night settings; a night that already has an event keeps it." +
    DATA_NOTE,
  scope: 'familyNight:write',
  module: 'familyNight',
  annotations: { title: 'Plan family night', ...WRITE },
  inputSchema: {
    type: 'object',
    properties: {
      date: { ...DATE_SCHEMA, description: 'The family night to plan, YYYY-MM-DD (default the next one)' },
      theme: { type: 'string', maxLength: 200 },
      notes: { type: 'string', maxLength: 2000 },
      status: { type: 'string', enum: [...STATUSES] },
      parts: {
        type: 'array',
        maxItems: MAX_PARTS,
        items: {
          type: 'object',
          properties: {
            partId: { type: 'string', maxLength: 60 },
            personId: { ...ID_SCHEMA, type: ['string', 'null'] },
            detail: { type: 'string', maxLength: 200 },
          },
          required: ['partId'],
          additionalProperties: false,
        },
      },
      addToCalendar: {
        type: 'object',
        properties: {
          title: { type: 'string', maxLength: 200 },
          time: { type: 'string', pattern: '^\\d{2}:\\d{2}$' },
          durationMin: { type: 'integer', minimum: 1, maximum: 1440 },
        },
        additionalProperties: false,
      },
    },
    additionalProperties: false,
  },
  run: async (tenant, args, ctx) => {
    if (args.date !== undefined && !isIsoDate(args.date)) throw new ToolInputError('date must be a date as YYYY-MM-DD')
    const theme = optString(args, 'theme', 200)
    const notes = optString(args, 'notes', 2000)
    const status = optEnum(args, 'status', STATUSES)

    let assignments: { partId: string; personId?: string | null; detail?: string | null }[] | undefined
    if (args.parts !== undefined) {
      if (!Array.isArray(args.parts) || args.parts.length > MAX_PARTS) throw new ToolInputError(`parts must list at most ${MAX_PARTS} parts`)
      const known = new Set((await getConfig(tenant.householdId)).parts.map((p) => p.id))
      assignments = args.parts.map((raw, i) => {
        const p = (raw ?? {}) as Record<string, unknown>
        if (typeof p.partId !== 'string' || !known.has(p.partId)) throw new ToolInputError(`parts[${i}].partId must be one of ${[...known].join(', ')}`)
        const out: { partId: string; personId?: string | null; detail?: string | null } = { partId: p.partId }
        if (p.personId !== undefined) {
          if (p.personId !== null && !isUuid(p.personId)) throw new ToolInputError(`parts[${i}].personId must be a member id or null`)
          out.personId = p.personId as string | null
        }
        if (p.detail !== undefined) out.detail = optString(p, 'detail', 200) ?? ''
        if (!('personId' in out) && !('detail' in out)) throw new ToolInputError(`parts[${i}] needs personId or detail`)
        return out
      })
      await assertPersonsInHousehold(tenant.householdId, assignments.map((a) => a.personId).filter((id): id is string => typeof id === 'string'))
    }

    let eventDetails
    if (args.addToCalendar !== undefined) {
      if (!callerHas(ctx, 'calendar:write')) throw new ToolInputError('putting family night on the calendar needs the calendar:write scope')
      eventDetails = readOccurrenceEventDetails(args.addToCalendar)
      if (!eventDetails) throw new ToolInputError('addToCalendar needs an HH:MM time, a title up to 200 characters and a length in minutes, each optional')
    }

    if (theme === undefined && notes === undefined && !status && !assignments?.length && !eventDetails) {
      throw new ToolInputError('pass at least one of theme, notes, status, parts or addToCalendar')
    }

    const date = (args.date as string | undefined) ?? (await getView(tenant.householdId)).next.date
    const { id } = await upsertOccurrence(tenant, { date, theme, notes, status, assignments })
    const eventId = eventDetails ? (await createOccurrenceEvent(tenant, date, eventDetails)).eventId : undefined
    const next = presentNext(await getView(tenant.householdId))
    return {
      data: { planned: { date, occurrenceId: id, ...(eventId ? { eventId } : {}) }, next },
      summary: next.date === date ? `Saved. ${describeNext(next)}` : `Saved family night ${date}.`,
    }
  },
})
