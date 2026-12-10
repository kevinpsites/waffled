import { useMemo, useEffect, useSyncExternalStore } from 'react'

// App-wide toasts. The queue is a module store, not context, so `reportFailure` works
// from lib/api hooks and other non-component code; <Toaster /> is mounted once in
// main.tsx. MealBuilder keeps its own `.mb-toast` because its toasts carry links.

export type ToastTone = 'info' | 'error'
export type Toast = { id: number; message: string; tone: ToastTone }

export const TOAST_MS = 5000
const MAX_VISIBLE = 3

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function notify(message: string, opts: { tone?: ToastTone } = {}): void {
  const tone = opts.tone ?? 'info'
  // A retried action that fails again shouldn't stack a wall of identical toasts.
  const rest = toasts.filter((t) => !(t.message === message && t.tone === tone))
  toasts = [...rest, { id: nextId++, message, tone }].slice(-MAX_VISIBLE)
  emit()
}

export function dismissToast(id: number): void {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

/** Surface a failed user action: the plain-language `message` goes on screen, the raw error to the console. */
export function reportFailure(err: unknown, message: string): void {
  console.warn(message, err)
  notify(message, { tone: 'error' })
}

/** Test-only: clear the module queue between specs. */
export function resetToasts(): void {
  toasts = []
  emit()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function useNotify() {
  return useMemo(
    () => ({
      notify: (message: string) => notify(message),
      error: (message: string) => notify(message, { tone: 'error' }),
      reportFailure,
    }),
    [],
  )
}

function ToastItem({ toast }: { toast: Toast }) {
  useEffect(() => {
    const t = setTimeout(() => dismissToast(toast.id), TOAST_MS)
    return () => clearTimeout(t)
  }, [toast.id])
  return (
    <div className={`toast toast-${toast.tone}`}>
      <span className="toast-msg">{toast.message}</span>
      <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => dismissToast(toast.id)}>
        ×
      </button>
    </div>
  )
}

export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => toasts, () => toasts)
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {list.map((t) => (
        <ToastItem key={t.id} toast={t} />
      ))}
    </div>
  )
}
