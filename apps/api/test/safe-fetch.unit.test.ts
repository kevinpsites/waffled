import { describe, it, expect, afterEach } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { safeGet } from '../src/platform/safe-fetch'

let server: http.Server | undefined
afterEach(() => new Promise<void>((r) => {
  if (!server) return r()
  server.closeAllConnections()
  server.close(() => r())
}))

describe('safeGet deadline', () => {
  it('closes the connection when the overall deadline passes, not just the promise', async () => {
    let closed = false
    server = http.createServer((_req, res) => {
      res.writeHead(200)
      const drip = setInterval(() => res.write('x'), 20) // never idle, never done
      res.on('close', () => { clearInterval(drip); closed = true })
    })
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()))
    const port = (server.address() as AddressInfo).port

    await expect(safeGet(`http://127.0.0.1:${port}/`, {
      maxBytes: 1_000_000, timeoutMs: 200, protocols: ['http:'], check: () => true,
    })).rejects.toThrow(/timed out/)
    await new Promise((r) => setTimeout(r, 150))
    expect(closed).toBe(true)
  })
})
