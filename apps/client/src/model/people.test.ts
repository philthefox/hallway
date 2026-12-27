import { describe, expect, it } from 'vitest';
import { visitorName } from './people.ts';

describe('the name of a visitor figure', () => {
  it('is "Guest", then numbered, and never anything else', () => {
    const say = (key: string, params?: Record<string, string | number>) => (key === 'visitor.name' ? 'Gast' : `Gast ${params?.n}`);
    expect(visitorName(1, say)).toBe('Gast');
    expect(visitorName(2, say)).toBe('Gast 2');
    expect(visitorName(7, say)).toBe('Gast 7');
  });
});
