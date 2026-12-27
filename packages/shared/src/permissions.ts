import type { Role } from './records.ts';

export type Permission =
  | 'move' | 'presence' | 'social' | 'interact'
  | 'outfit' | 'desk.claim' | 'group.lock'
  | 'admin.desks' | 'admin.guests' | 'admin.members';

const EVERYONE: Permission[] = ['move', 'presence', 'social', 'interact'];
// Members take and give back a desk of their own (`desk.claim`). Giving a desk to someone else, or
// taking one away, is for owners (`admin.desks`).
const MEMBER: Permission[] = [...EVERYONE, 'outfit', 'desk.claim', 'group.lock', 'admin.guests'];
const OWNER: Permission[] = [...MEMBER, 'admin.desks', 'admin.members'];

const TABLE: Record<Role, ReadonlySet<Permission>> = {
  guest: new Set(EVERYONE),
  member: new Set(MEMBER),
  owner: new Set(OWNER),
};

export const can = (role: Role, permission: Permission): boolean => TABLE[role].has(permission);
export const permissionsOf = (role: Role): Permission[] => [...TABLE[role]];
