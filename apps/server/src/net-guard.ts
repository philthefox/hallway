/**
 * Requests to an address an owner typed in (the base address of a connection to Aya). Owners are trusted
 * with the office, not with the network it runs in: such a request must not reach the server itself,
 * the private network around it or the metadata service of a cloud (SSRF). So the name is resolved here,
 * and the connection is made only to the address that was looked at, never to one a second lookup
 * might give (DNS rebinding). And an answer is read only up to a size: a server that sends without end
 * does not fill the memory of the office.
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  // Unspecified and loopback, NAT64, 6to4 and Teredo (both carry an IPv4 address of any kind inside), discard, documentation,
  // unique local (ULA), link-local, site-local and multicast.
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['2002::', 16], ['2001::', 32], ['64:ff9b:1::', 48], ['100::', 64], ['2001:db8::', 32],
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
] as const) PRIVATE.addSubnet(net, bits, 'ipv6');

/** Whether an address is one no request to an address typed in may reach: loopback, private, link-local, ULA, CGNAT, multicast, reserved. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return PRIVATE.check(address, 'ipv4');
  if (family !== 6) return true;
  // IPv4 written the IPv6 way (::ffff:10.0.0.1, ::ffff:a00:1): judged as that IPv4 address. The old compatible form (::10.0.0.1) never is public.
  const mapped = /^::ffff:(.+)$/i.exec(address)?.[1];
  if (mapped !== undefined) {
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(mapped);
    const v4 = hex ? [parseInt(hex[1], 16) >> 8, parseInt(hex[1], 16) & 255, parseInt(hex[2], 16) >> 8, parseInt(hex[2], 16) & 255].join('.') : mapped;
    return isIP(v4) !== 4 || PRIVATE.check(v4, 'ipv4');
  }
  if (/^::[0-9.]+$/.test(address)) return true;
  return PRIVATE.check(address, 'ipv6');
}

export class BlockedAddress extends Error {
  readonly code = 'EADDRBLOCKED';
  constructor() { super('the address is not reachable from the office'); this.name = 'BlockedAddress'; }
}
export class TooLarge extends Error {
  constructor(max: number) { super(`the answer is larger than ${max} bytes`); this.name = 'TooLarge'; }
}

export interface GuardedFetchOptions {
  /** Private addresses are allowed (a server on a development machine, the tests). Never in production (AYA_PRIVATE_HOSTS). */
  allowPrivate: boolean;
  /** The most bytes of an answer that are read. */
  maxBytes: number;
}

/**
 * A `fetch` for GET requests to addresses typed in: no redirects (one is answered as it is), a refused address fails like a
 * network that is not there, an answer larger than `maxBytes` fails too. Takes what AyaClient sends: headers as an object and a signal.
 */
export function guardedFetch(o: GuardedFetchOptions): typeof fetch {
  const lookup = (host: string, options: { all?: boolean; family?: number }, done: (err: Error | null, address?: string | LookupAddress[], family?: number) => void) => {
    dnsLookup(host, { family: options.family ?? 0, all: true }, (err, addresses) => {
      if (err) return done(err);
      const list = addresses as LookupAddress[];
      if (!list.length || (!o.allowPrivate && list.some(a => isPrivateAddress(a.address)))) return done(new BlockedAddress());
      if (options.all) done(null, list); else done(null, list[0].address, list[0].family);
    });
  };
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BlockedAddress();
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    // An address written as numbers is not looked up by Node at all: it is checked here.
    if (isIP(literal) && !o.allowPrivate && isPrivateAddress(literal)) throw new BlockedAddress();
    const headers = Object.fromEntries(new Headers(init.headers ?? {}).entries());
    return new Promise<Response>((resolve, reject) => {
      const req = (url.protocol === 'https:' ? https : http).request(url, { method: init.method ?? 'GET', headers, lookup: lookup as never, signal: init.signal ?? undefined }, res => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > o.maxBytes) { res.destroy(); req.destroy(); reject(new TooLarge(o.maxBytes)); return; }
          chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          const out = new Headers();
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) out.set(k, Array.isArray(v) ? v.join(', ') : v);
          try { resolve(new Response(status === 204 || status === 304 ? null : Buffer.concat(chunks), { status, headers: out })); } catch (err) { reject(err); }
        });
      });
      req.on('error', reject);
      req.end();
    });
  }) as typeof fetch;
}
