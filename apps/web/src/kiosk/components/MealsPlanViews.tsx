import type { EntryDish, WeekEntry } from '../../lib/api'
import { MEALS, MEAL_LABEL, type MealType } from './RecipeBrowser'
import { AddCell, DayAddMenu, MonthCell, PlannedCell, type CellProps } from './MealsPlanCells'

// The Plan's three bodies: the week grid (iPad / desktop), the day-card list (phone widths),
// and the month calendar of dinners. Meals owns the data, the picker and drag-to-swap.

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const dayName = (d: Date) => `${DOW[d.getDay()]} ${d.getDate()}`

type CellActions = Pick<CellProps, 'onCook'> & {
  onOpen: (entry: WeekEntry, d: Date, mealType: MealType) => void
  onAdd: (d: Date, mealType: MealType) => void
  onChange: (d: Date, mealType: MealType) => void
  onRemove: (date: string, mealType: MealType) => void
  onMarkCooked: (entry: WeekEntry) => void
  onSwap: (entry: WeekEntry, pick: EntryDish) => void
}

interface WeekProps extends CellActions {
  days: Date[]
  rows: MealType[]
  bySlot: Map<string, WeekEntry>
  today: string
}

// The ⋯ menu opens toward the middle of the week so it stays on the grid.
const alignFor = (col: number): 'left' | 'right' => (col < 3 ? 'left' : 'right')

function cellFor(p: CellActions & { today: string }, entry: WeekEntry, d: Date, mealType: MealType, menuAlign: 'left' | 'right' = 'right') {
  const date = ymd(d)
  return (
    <PlannedCell
      key={`${date}|${mealType}`}
      entry={entry}
      mealType={mealType}
      slotKey={`${date}|${mealType}`}
      today={p.today}
      menuAlign={menuAlign}
      onOpen={() => p.onOpen(entry, d, mealType)}
      onChange={() => p.onChange(d, mealType)}
      onRemove={() => p.onRemove(date, mealType)}
      onCook={p.onCook}
      onMarkCooked={() => p.onMarkCooked(entry)}
      onSwap={(pick) => p.onSwap(entry, pick)}
    />
  )
}

const addLabel = (mealType: MealType, d: Date) => `Add ${MEAL_LABEL[mealType].toLowerCase()} for ${dayName(d)}`

// The meals a day can still add from its header: never dinner (its row is always there).
const addable = (bySlot: Map<string, WeekEntry>, d: Date): MealType[] => MEALS.filter((m) => m !== 'dinner' && !bySlot.has(`${ymd(d)}|${m}`))

// Seven day columns. `rows` is Dinner plus whichever meals the week uses; each day header's ＋
// adds one of the others to that day, and the bar under the grid puts up a whole empty row.
export function MealsWeekGrid(p: WeekProps & { hiddenRows: MealType[]; onAddRow: (mealType: MealType) => void }) {
  const { days, rows, bySlot, today, hiddenRows } = p
  const template = ['auto', ...rows.map((m) => (m === 'dinner' ? 'minmax(240px, auto)' : 'auto')), ...(hiddenRows.length ? ['auto'] : [])].join(' ')
  return (
    <div className="meals-grid" style={{ gridTemplateRows: template }}>
      <div />
      {days.map((d, col) => {
        const isToday = ymd(d) === today
        return (
          <div key={d.toISOString()} className={`meals-dow${isToday ? ' is-today' : ''}`}>
            <span className="dow">{DOW[d.getDay()]}</span>
            <span className="date">{d.getDate()}</span>
            {isToday && <span className="pg-today">Today</span>}
            <DayAddMenu dayLabel={dayName(d)} slots={addable(bySlot, d)} align={alignFor(col)} onAdd={(m) => p.onAdd(d, m)} />
          </div>
        )
      })}
      {rows.map((mealType) => (
        <div key={mealType} className="meals-row" data-meal={mealType}>
          <div className="meals-rowlabel eyebrow">{MEAL_LABEL[mealType]}</div>
          {days.map((d, col) => {
            const entry = bySlot.get(`${ymd(d)}|${mealType}`)
            if (entry) return cellFor(p, entry, d, mealType, alignFor(col))
            return <AddCell key={ymd(d)} slotKey={`${ymd(d)}|${mealType}`} onAdd={() => p.onAdd(d, mealType)} label={addLabel(mealType, d)} />
          })}
        </div>
      ))}
      {hiddenRows.length > 0 && (
        <div className="pg-addrows" role="group" aria-label="Add a row">
          {hiddenRows.map((m) => (
            <button key={m} type="button" className="pill" onClick={() => p.onAddRow(m)}>
              {`＋ ${MEAL_LABEL[m]}`}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// Phone widths: one card per day: its dinner (or a dashed Add dinner), then any other meal
// planned that day under its eyebrow. The header's ＋ adds the rest.
export function MealsDayList(p: WeekProps) {
  const { days, bySlot, today } = p
  return (
    <div className="pg-daylist">
      {days.map((d) => {
        const date = ymd(d)
        const isToday = date === today
        const order: MealType[] = ['dinner', ...MEALS.filter((m) => m !== 'dinner')]
        const planned = order.filter((m) => bySlot.has(`${date}|${m}`))
        const dinner = bySlot.get(`${date}|dinner`)
        return (
          <section key={date} className={`card pg-daycard${isToday ? ' is-today' : ''}`} aria-label={dayName(d)}>
            <header className="pg-daycard-h">
              <span className="wf-serif pg-daycard-t">{dayName(d)}</span>
              {isToday && <span className="pg-today">Today</span>}
              <DayAddMenu dayLabel={dayName(d)} slots={addable(bySlot, d)} align="right" onAdd={(m) => p.onAdd(d, m)} />
            </header>
            {planned.map((m) => (
              <div key={m} className="pg-daycard-slot">
                <span className="eyebrow">{MEAL_LABEL[m]}</span>
                {cellFor(p, bySlot.get(`${date}|${m}`)!, d, m)}
              </div>
            ))}
            {!dinner && <AddCell slotKey={`${date}|dinner`} onAdd={() => p.onAdd(d, 'dinner')} label={addLabel('dinner', d)} text="Add dinner" />}
          </section>
        )
      })}
    </div>
  )
}

export function MealsMonthGrid({
  cells,
  month,
  dowLabels,
  bySlot,
  today,
  onOpen,
  onAdd,
  onChange,
  onRemove,
}: {
  cells: Date[]
  month: number
  dowLabels: string[]
  bySlot: Map<string, WeekEntry>
  today: string
  onOpen: (entry: WeekEntry, d: Date) => void
  onAdd: (d: Date) => void
  onChange: (d: Date) => void
  onRemove: (date: string) => void
}) {
  return (
    <div className="meals-month">
      {dowLabels.map((d) => (
        <div key={d} className="mm-dow">
          {d}
        </div>
      ))}
      {cells.map((d, i) => {
        const date = ymd(d)
        const entry = bySlot.get(`${date}|dinner`)
        return (
          <MonthCell
            key={date}
            date={d}
            slotKey={`${date}|dinner`}
            inMonth={d.getMonth() === month}
            isToday={date === today}
            today={today}
            entry={entry}
            menuAlign={alignFor(i % 7)}
            onOpen={() => entry && onOpen(entry, d)}
            onAdd={() => onAdd(d)}
            onChange={() => onChange(d)}
            onRemove={() => onRemove(date)}
          />
        )
      })}
    </div>
  )
}
