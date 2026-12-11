// Outbound fetches of URLs a user typed (OAuth client metadata, ICS feeds). The address
// checked is the address dialed: the check runs inside the connection's DNS lookup, so a
// hostname that re-resolves to 127.0.0.1 between a check and a fetch cannot slip by, and
// every redirect hop is checked again.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

// Addresses never fetched from: anything that is not plainly on the public internet.
// IPv4-mapped and NAT64 IPv6 are refused outright rather than unwrapped.
const BLOCKED = new net.BlockList()
for (const [net4, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) BLOCKED.addSubnet(net4, bits, 'ipv4')
for (const [net6, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64],
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) BLOCKED.addSubnet(net6, bits, 'ipv6')

export function isPublicAddress(ip: string): boolean {
  const family = net.isIP(ip)
  if (family === 0) return false
  // BlockList treats an IPv4 rule as covering its IPv4-mapped form too, so a mapped
  // address cannot be listed as a v6 subnet without also blocking every v4 address.
  if (family === 6 && /^::ffff:/i.test(ip)) return false
  return !BLOCKED.check(ip, family === 4 ? 'ipv4' : 'ipv6')
}

// Decides whether a resolved address may be dialed for a given hostname.
export type AddressCheck = (hostname: string, address: string) => boolean
export const publicOnly: AddressCheck = (_host, address) => isPublicAddress(address)

export class BlockedAddressError extends Error {
  constructor(hostname: string) {
    super(`${hostname} resolves to a non-public address`)
    this.name = 'BlockedAddressError'
  }
}
export class ResponseTooLargeError extends Error {}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void

export function guardedLookup(check: AddressCheck = publicOnly) {
  return (hostname: string, options: { all?: boolean }, cb: LookupCb): void => {
    dnsLookup(hostname, { all: true }, (err, addresses) => {
      if (err) return cb(err, '')
      if (!addresses.length || !addresses.every((a) => check(hostname, a.address))) {
        return cb(Object.assign(new BlockedAddressError(hostname), { code: 'EREFUSED' }), '')
      }
      if (options.all) return cb(null, addresses)
      cb(null, addresses[0].address, addresses[0].family)
    })
  }
}

export interface SafeGetOptions {
  maxBytes: number
  timeoutMs: number
  headers?: Record<string, string>
  maxRedirects?: number
  check?: AddressCheck
  protocols?: Array<'http:' | 'https:'>
}

export interface SafeGetResult {
  status: number
  body: string
  headers: http.IncomingHttpHeaders
}

function getOnce(u: URL, opts: SafeGetOptions, signal: AbortSignal): Promise<SafeGetResult> {
  return new Promise((resolve, reject) => {
    const check = opts.check ?? publicOnly
    const literal = u.hostname.replace(/^\[|\]$/g, '')
    if (net.isIP(literal) && !check(literal, literal)) return reject(new BlockedAddressError(literal))
    const client = u.protocol === 'https:' ? https : http
    const req = client.get(u, { lookup: guardedLookup(check) as never, timeout: opts.timeoutMs, headers: opts.headers, signal }, (res) => {
      let size = 0
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => {
        size += c.length
        if (size > opts.maxBytes) {
          req.destroy(new ResponseTooLargeError('response is too large'))
          return
        }
        chunks.push(c)
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers }))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('timed out')))
    req.on('error', reject)
  })
}

// GET with every hop's address checked, a byte cap, and one deadline over the whole
// exchange (the socket timeout only measures idle gaps).
export async function safeGet(url: string, opts: SafeGetOptions): Promise<SafeGetResult> {
  const protocols = opts.protocols ?? ['https:']
  const maxRedirects = opts.maxRedirects ?? 0
  // Aborting tears down the socket in flight and stops further hops; rejecting alone
  // would leave it downloading after the caller had given up.
  const aborter = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('timed out'))
      aborter.abort()
    }, opts.timeoutMs)
  })
  const walk = async (): Promise<SafeGetResult> => {
    let current = new URL(url)
    for (let hop = 0; ; hop++) {
      if (aborter.signal.aborted) throw new Error('timed out')
      if (!protocols.includes(current.protocol as 'http:' | 'https:')) throw new Error(`unsupported protocol ${current.protocol}`)
      const res = await getOnce(current, opts, aborter.signal)
      const location = res.headers.location
      if (res.status >= 300 && res.status < 400 && location && hop < maxRedirects) {
        current = new URL(location, current)
        continue
      }
      return res
    }
  }
  try {
    return await Promise.race([walk(), deadline])
  } finally {
    clearTimeout(timer)
  }
}
