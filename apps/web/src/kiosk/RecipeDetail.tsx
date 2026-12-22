import { useParams } from 'react-router'
import { RecipeView } from './components/RecipeView'

// Full-screen recipe route: the shared RecipeView adds a back button to its photo header
// when `fullScreen` is set. Keyed by id so opening a paired recipe starts fresh (servings,
// sheets, cook log).
export function RecipeDetail() {
  const { id } = useParams()
  if (!id) return <div className="muted" style={{ padding: 30 }}>Recipe not found.</div>
  return <RecipeView key={id} id={id} fullScreen />
}
