import { describe, expect, it } from 'vitest';
import { MAX_REPORTS, buildOf, createReporter, reportOf, scrub, type ErrorReport } from './report.ts';

describe('what the page tells the office about an error', () => {
  it('names no site, no path, no parameters and no address of a person', () => {
    expect(scrub('Failed to fetch https://office.example.test/api/rooms/3/bookings?day=2026-03-10&token=secret')).toBe('Failed to fetch bookings');
    expect(scrub('at Rooms (https://office.example.test/assets/index-3f9a1c2b.js?invite=abc:10:5)')).toBe('at Rooms (index-3f9a1c2b.js:10:5)');
    expect(scrub('at https://office.example.test/assets/index-3f9a1c2b.js:1:2345')).toBe('at index-3f9a1c2b.js:1:2345');
    expect(scrub('opened https://office.example.test/?to=member:abc#x')).toBe('opened (link)');
    expect(scrub('no answer from ada.lovelace@example.test today')).toBe('no answer from (address) today');
    expect(scrub('wss://office.example.test/ws?token=abc closed')).toBe('ws closed');
    expect(scrub('nothing to hide')).toBe('nothing to hide');
  });
  it('sends the message and the top of the stack, cut short, with the build', () => {
    const err = new TypeError('Cannot read properties of undefined (reading "x") at https://office.example.test/?invite=secret');
    err.stack = ['TypeError: Cannot read properties', ...Array.from({ length: 20 }, (_, i) => `    at fn${i} (https://office.example.test/assets/index-3f9a1c2b.js?to=room:3:${i}:1)`)].join('\n');
    const report = reportOf('render', err, '3f9a1c2b');
    expect(report).toMatchObject({ kind: 'render', build: '3f9a1c2b', message: 'TypeError: Cannot read properties of undefined (reading "x") at (link)' });
    expect(report.stack.split('\n')).toHaveLength(6);
    expect(report.stack).toContain('at fn0 (index-3f9a1c2b.js:0:1)');
    expect(JSON.stringify(report)).not.toMatch(/https?:|example\.test|secret|room:3/);
    expect(reportOf('error', new Error('x'.repeat(1000)), '').message).toHaveLength(300);
    // Something thrown that is no error.
    expect(reportOf('rejection', 'just a text', 'b')).toEqual({ kind: 'rejection', message: 'just a text', stack: '', build: 'b' });
    expect(reportOf('rejection', undefined, 'b').message).toBe('unknown error');
    expect(reportOf('rejection', { message: 7 }, 'b').message).toBe('unknown error');
  });
  it('reads the build from the name of the script', () => {
    expect(buildOf('https://office.example.test/assets/index-3f9a1c2b.js')).toBe('3f9a1c2b');
    expect(buildOf('/assets/index-B_x9-Kq2.js?v=1')).toBe('B_x9-Kq2');
    expect(buildOf('http://localhost:5173/src/main.tsx')).toBe('dev');
    expect(buildOf('')).toBe('');
  });
  it('says the same error once, and only a few in all', () => {
    const sent: ErrorReport[] = [];
    const report = createReporter(r => { sent.push(r); }, 'b');
    const boom = new Error('boom');
    expect(report('error', boom)).toBe(true);
    // A page that draws itself again and fails again says nothing new.
    expect(report('error', boom)).toBe(false);
    expect(report('render', boom)).toBe(false);
    for (let n = 0; n < 10; n++) report('rejection', new Error(`other ${n}`));
    expect(sent).toHaveLength(MAX_REPORTS);
    expect(sent.map(r => r.message)).toEqual(['boom', 'other 0', 'other 1']);
    // A way of sending that fails takes nothing down with it.
    expect(createReporter(() => { throw new Error('offline'); }, 'b')('error', boom)).toBe(true);
  });
});
