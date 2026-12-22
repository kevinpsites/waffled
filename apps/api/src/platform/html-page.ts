import type { Response } from 'lambda-api'

// Server-rendered pages (the OAuth result pages) are public and echo provider
// query values, so every interpolation goes through escapeHtml and the response
// is locked down: no scripts, no caching.
export const HTML_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]!)
}

export function secureHtmlPage(res: Response): Response {
  return res.header('Content-Security-Policy', HTML_PAGE_CSP).header('Cache-Control', 'no-store')
}
