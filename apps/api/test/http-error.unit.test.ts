import { describe, it, expect } from 'vitest'
import { clientErrorStatus, httpError } from '../src/platform/http-error'

describe('clientErrorStatus', () => {
  it('returns the status of a thrown 4xx', () => {
    expect(clientErrorStatus(httpError(404, 'gone'))).toBe(404)
    expect(clientErrorStatus(Object.assign(new Error('x'), { statusCode: 499 }))).toBe(499)
  })

  it('is null for anything that is not a client error', () => {
    for (const err of [
      new Error('plain'),
      httpError(500, 'boom'),
      Object.assign(new Error('x'), { statusCode: 399 }),
      Object.assign(new Error('x'), { statusCode: '404' }),
      Object.assign(new Error('x'), { statusCode: 404.5 }),
      null,
      undefined,
      'string',
    ]) {
      expect(clientErrorStatus(err)).toBeNull()
    }
  })
})
