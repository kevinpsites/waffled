// A 4xx a service can throw from any entry point (a route, the capture bar, an MCP tool).
// The app error handler answers it as { error: name, message } with its statusCode, so a
// route that moved its validation into a service keeps the exact same response; `details`
// are extra fields that response carries (e.g. the series-only fields a patch named).
export type HttpError = Error & { statusCode: number; details?: Record<string, unknown> }

export function httpError(statusCode: number, message: string, name?: string, details?: Record<string, unknown>): HttpError {
  const err = new Error(message) as HttpError
  err.statusCode = statusCode
  if (name) err.name = name
  if (details) err.details = details
  return err
}

export const badRequest = (message: string) => httpError(400, message, 'BadRequest')

// The 4xx a thrown error carries, or null when it isn't one: anything else is ours (a 500),
// and its message must not be relayed as a client error.
export function clientErrorStatus(err: unknown): number | null {
  const status = (err as { statusCode?: unknown } | null | undefined)?.statusCode
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 500 ? status : null
}
