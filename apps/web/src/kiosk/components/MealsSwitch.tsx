import { useNavigate } from 'react-router'

// The Meals area's two destinations. Plan is the week/month planner at /meals; Cookbook is
// the browsing home at /meals/cookbook.
export function MealsSwitch({ current }: { current: 'plan' | 'cookbook' }) {
  const navigate = useNavigate()
  return (
    <div className="seg meals-switch" role="group" aria-label="Plan or Cookbook">
      <button type="button" className={current === 'plan' ? 'on' : ''} aria-pressed={current === 'plan'} onClick={() => navigate('/meals')}>
        Plan
      </button>
      <button type="button" className={current === 'cookbook' ? 'on' : ''} aria-pressed={current === 'cookbook'} onClick={() => navigate('/meals/cookbook')}>
        Cookbook
      </button>
    </div>
  )
}
