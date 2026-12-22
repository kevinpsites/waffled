// A recipe's course (docs/product/cookbook-redesign-plan.md, decision 4). Mirrors
// COURSES / courseFromMealType in apps/api/src/modules/meals/meals.service.ts.
export const COURSES = [
  { key: 'main', label: 'Main' },
  { key: 'side', label: 'Side' },
  { key: 'dessert', label: 'Dessert' },
  { key: 'snack', label: 'Snack' },
] as const

export type Course = (typeof COURSES)[number]['key']

// The course a legacy meal type names (AI suggestions and imports still speak meal type),
// or null when it names none ("dinner" says nothing about main vs side).
export function courseFromMealType(mealType: string | null | undefined): Course | null {
  const mt = (mealType ?? '').trim().toLowerCase()
  if (mt === 'side' || mt === 'dessert' || mt === 'snack' || mt === 'main') return mt
  if (mt === 'full-meal') return 'main'
  return null
}

export function asCourse(value: string | null | undefined): Course {
  return COURSES.some((c) => c.key === value) ? (value as Course) : 'main'
}
