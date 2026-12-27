/**
 * Limits on how often something may be tried, kept in memory: a counter per key and minute.
 * One process serves the office, so nothing has to be shared. A restart forgets the counters.
 */
import { isIP, isIPv4 } from 'node:net';

export class RateLimiter {
  /** Oldest window first: a key whose window starts anew moves to the end. */
  private hits = new Map<string, { n: number; reset: number }>();

  constructor(private windowMs = 60000, private maxKeys = 50000) {}

  /** Counts one attempt. Returns 0 when it may pass, otherwise the seconds until it may be tried again. */
  take(key: string, max: number, now = Date.now()): number {
    if (max <= 0) return 0;
    const h = this.hits.get(key);
    if (!h || h.reset <= now) {
      this.hits.delete(key);
      // Never more keys than fit: someone who comes from many addresses must not fill the memory.
      // What has run out goes first, then the oldest counters. The others keep counting, so
      // filling the table does not hand everyone a fresh budget.
      if (this.hits.size >= this.maxKeys) this.sweep(now);
      for (const oldest of this.hits.keys()) {
        if (this.hits.size < this.maxKeys) break;
        this.hits.delete(oldest);
      }
      this.hits.set(key, { n: 1, reset: now + this.windowMs });
      return 0;
    }
    return ++h.n > max ? Math.max(1, Math.ceil((h.reset - now) / 1000)) : 0;
  }

  /**
   * For what is counted only when it fails (sign-in): the seconds to wait when `max` attempts are
   * already counted, 0 otherwise. Asking does not count.
   */
  blocked(key: string, max: number, now = Date.now()): number {
    if (max <= 0) return 0;
    const h = this.hits.get(key);
    return h && h.reset > now && h.n >= max ? Math.max(1, Math.ceil((h.reset - now) / 1000)) : 0;
  }

  sweep(now = Date.now()): void {
    for (const [k, h] of this.hits) if (h.reset <= now) this.hits.delete(k);
  }
}

/**
 * A budget over several spans of time at once ("20 an hour and 100 a day"), for one thing that is
 * rare by nature. `take` says whether one more fits, and counts it when it does.
 */
export class Budget {
  private taken: number[] = [];
  constructor(private limits: [ms: number, max: number][]) {}
  take(now = Date.now()): boolean {
    const longest = Math.max(...this.limits.map(l => l[0]));
    this.taken = this.taken.filter(at => now - at < longest && at <= now);
    if (this.limits.some(([ms, max]) => this.taken.filter(at => now - at < ms).length >= max)) return false;
    this.taken.push(now);
    return true;
  }
}

/** How many addresses a request names in `X-Forwarded-For`. */
export function forwardedChain(forwarded: string | string[] | undefined): string[] {
  return String(Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '').split(',').map(s => s.trim()).filter(Boolean);
}

/**
 * The address a request comes from. Behind reverse proxies the connection is the proxy's, and the
 * client is named in `X-Forwarded-For`. Anyone can send that header, so only the entries written
 * by the `hops` proxies of the operator count: the client is the one just before them.
 */
export function clientIp(remote: string | undefined, forwarded: string | string[] | undefined, hops: number): string {
  const chain = forwardedChain(forwarded);
  chain.push(remote ?? '');
  return chain[Math.max(0, chain.length - 1 - Math.max(0, hops))] || remote || 'unknown';
}

/**
 * The eight groups of an IPv6 address or the four numbers of an IPv4 address, or null for anything
 * else. Proxies write addresses in several ways: with a port (`203.0.113.7:4711`,
 * `[2001:db8::1]:4711`), with a zone (`fe80::1%eth0`), and IPv4 inside IPv6 in two notations
 * (`::ffff:203.0.113.7`, `::ffff:cb00:7107`). `node:net` says what is an address at all.
 */
function parseAddress(raw: string): { v4: number[] } | { v6: number[] } | null {
  let s = raw.trim();
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(s);
  if (bracketed) s = bracketed[1];
  else if (isIP(s) === 0) {
    const port = /^(.+):\d{1,5}$/.exec(s);
    if (port && isIPv4(port[1])) s = port[1];
  }
  s = s.split('%')[0];
  const kind = isIP(s);
  if (kind === 4) return { v4: s.split('.').map(Number) };
  if (kind !== 6) return null;
  // The last 32 bits may be written as an IPv4 address.
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const [a, b, c, d] = dotted[2].split('.').map(Number);
    s = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = s.split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const groups = (tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]).map(g => parseInt(g, 16));
  if (groups.length !== 8) return null;
  // IPv4 written the IPv6 way is the IPv4 address.
  if (groups.slice(0, 5).every(g => g === 0) && groups[5] === 0xffff) return { v4: [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255] };
  return { v6: groups };
}

/**
 * An address made too coarse to name a connection: an IPv4 address by its /24, an IPv6 address by
 * its /48. For log lines that only need to say roughly where something came from (the demo's sign-ins).
 */
export function shortAddress(ip: string): string {
  const a = parseAddress(ip);
  if (!a) return 'unknown';
  if ('v4' in a) return `${a.v4.slice(0, 3).join('.')}.0/24`;
  return a.v6.slice(0, 3).map(g => g.toString(16)).join(':') + '::/48';
}

/**
 * What a limit per address counts by. One customer line holds a whole /64 of IPv6 addresses, so
 * those count as one. An IPv4 address written the IPv6 way counts as the IPv4 address, and a port
 * is not part of the address. What is no address at all shares one counter.
 */
export function addressKey(ip: string): string {
  const a = parseAddress(ip);
  if (!a) return 'unknown';
  if ('v4' in a) return a.v4.join('.');
  return a.v6.slice(0, 4).map(g => g.toString(16)).join(':') + '::/64';
}

/**
 * The same, coarser for IPv6, for the public demo, where strangers sign up: an IPv6 address counts by its /48,
 * which a single customer or server often has to themselves. IPv4 counts by the address, as above.
 */
export function demoAddressKey(ip: string): string {
  const a = parseAddress(ip);
  if (!a || 'v4' in a) return addressKey(ip);
  return a.v6.slice(0, 3).map(g => g.toString(16)).join(':') + '::/48';
}
