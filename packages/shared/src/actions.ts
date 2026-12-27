import { canStep, DX, DY, type CompiledFloor, type Dir } from './grid.ts';
import { FOCUS_MINUTES } from './constants.ts';
import { cleanLine } from './names.ts';
import type { Permission } from './permissions.ts';
import type { MemberRecord, Patch } from './records.ts';

export interface ActionContext {
  floor: CompiledFloor;
}

/** An action whose result the client can compute itself. */
export interface ActionDef<A> {
  permission: Permission;
  /** Returns the cleaned arguments, or null when they are malformed. */
  parse(args: unknown): A | null;
  /** Pure. Runs on the client as the prediction and on the server as the execution. */
  predict(ctx: ActionContext, self: MemberRecord, args: A): Patch[];
}

const isDir = (v: unknown): v is Dir => v === 0 || v === 1 || v === 2 || v === 3;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null);
const set = (self: MemberRecord, field: keyof MemberRecord, value: unknown): Patch[] =>
  self[field] === value ? [] : [['set', 'member', self.id, field, value]];

const step: ActionDef<{ dir: Dir; run: boolean }> = {
  permission: 'move',
  parse(args) {
    const a = obj(args);
    return a && isDir(a.dir) ? { dir: a.dir, run: a.run === true } : null;
  },
  predict(ctx, self, { dir, run }) {
    const out: Patch[] = [...set(self, 'dir', dir), ...set(self, 'running', run), ...set(self, 'seated', false)];
    // A step into a wall is not an error. It changes nothing but the direction.
    if (canStep(ctx.floor, self.x, self.y, dir)) {
      if (DX[dir]) out.push(['set', 'member', self.id, 'x', self.x + DX[dir]]);
      if (DY[dir]) out.push(['set', 'member', self.id, 'y', self.y + DY[dir]]);
    }
    return out;
  },
};

const face: ActionDef<{ dir: Dir }> = {
  permission: 'move',
  parse(args) {
    const a = obj(args);
    return a && isDir(a.dir) ? { dir: a.dir } : null;
  },
  predict: (_ctx, self, { dir }) => set(self, 'dir', dir),
};

/**
 * Sitting is not asked for: it follows from where the figure stands (design: a chair is sat on, a step off it stands up).
 * The direction a figure would sit in on the tile it stands on, or null: no seat there, or somebody else already sits on it
 * (then the figure stays standing on the tile). Pure, so the server and the tests read the same rule.
 */
export function seatFor(floor: CompiledFloor, self: Pick<MemberRecord, 'id' | 'x' | 'y'>, others: Iterable<Pick<MemberRecord, 'id' | 'x' | 'y' | 'seated' | 'online'>>): Dir | null {
  const dir = floor.seats.get(self.y * floor.width + self.x);
  if (dir == null) return null;
  for (const o of others) if (o.id !== self.id && o.online && o.seated && o.x === self.x && o.y === self.y) return null;
  return dir;
}

/** The patches that sit a figure down facing `dir` (from `seatFor`). */
export const sitPatches = (self: MemberRecord, dir: Dir): Patch[] => [...set(self, 'seated', true), ...set(self, 'dir', dir)];

const setBusy: ActionDef<{ busy: boolean }> = {
  permission: 'presence',
  parse(args) {
    const a = obj(args);
    return a && typeof a.busy === 'boolean' ? { busy: a.busy } : null;
  },
  predict: (_ctx, self, { busy }) => set(self, 'status', busy ? 'busy' : 'active'),
};

/** "Be right back": on, or off again. Either way the other own status (do not disturb) ends with it; off leaves any other status alone. */
const setBrb: ActionDef<{ brb: boolean }> = {
  permission: 'presence',
  parse(args) {
    const a = obj(args);
    return a && typeof a.brb === 'boolean' ? { brb: a.brb } : null;
  },
  predict: (_ctx, self, { brb }) => (brb ? set(self, 'status', 'brb') : self.status === 'brb' ? set(self, 'status', 'active') : []),
};

/** "Bin konzentriert": on, for a while (`minutes` of `FOCUS_MINUTES`) or until ended, or off again. It replaces any other own status; off leaves any other alone. */
const setFocus: ActionDef<{ focus: boolean; minutes: number | null }> = {
  permission: 'presence',
  parse(args) {
    const a = obj(args);
    if (!a || typeof a.focus !== 'boolean') return null;
    const minutes = a.minutes == null ? null : (FOCUS_MINUTES as readonly unknown[]).includes(a.minutes) ? (a.minutes as number) : undefined;
    return minutes === undefined ? null : { focus: a.focus, minutes: a.focus ? minutes : null };
  },
  predict: (_ctx, self, { focus }) => (focus ? set(self, 'status', 'focus') : self.status === 'focus' ? set(self, 'status', 'active') : []),
};

/** The longest status text, in code points. */
export const STATUS_TEXT_MAX = 80;

const setText: ActionDef<{ text: string }> = {
  permission: 'presence',
  parse(args) {
    const a = obj(args);
    // The rules of names.ts for what others read: nothing invisible, nothing that turns the direction of writing, 80 code points.
    return a && typeof a.text === 'string' ? { text: cleanLine(a.text, STATUS_TEXT_MAX) } : null;
  },
  predict: (_ctx, self, { text }) => set(self, 'statusText', text),
};

const raiseHand: ActionDef<{ raised: boolean }> = {
  permission: 'social',
  parse(args) {
    const a = obj(args);
    return a && typeof a.raised === 'boolean' ? { raised: a.raised } : null;
  },
  predict: (_ctx, self, { raised }) => set(self, 'handRaised', raised),
};

/** Actions that the client applies before the server answers. */
export const ACTIONS = {
  'move.step': step,
  'move.face': face,
  'presence.setBusy': setBusy,
  'presence.setBrb': setBrb,
  'presence.setFocus': setFocus,
  'presence.setText': setText,
  'social.raiseHand': raiseHand,
} as const satisfies Record<string, ActionDef<any>>;

export type ActionName = keyof typeof ACTIONS;
export const isActionName = (v: unknown): v is ActionName => typeof v === 'string' && Object.hasOwn(ACTIONS, v);

/** Actions that only the server can execute. The client sends them and waits for the patches. */
export const SERVER_ACTIONS = {
  'move.toDesk': 'move',
  'move.toMember': 'move',
  'presence.report': 'presence',
  /** "Feierabend" (docs/architecture/08-presence-end-of-day.md): out of the office for everyone at once; the page looks on until `presence.back`. Not for guests. */
  'presence.feierabend': 'presence',
  /** "Ich bin wieder da": back in after "Feierabend". */
  'presence.back': 'presence',
  /** "Rückgängig" within ten seconds of "Feierabend": back where one stood (`FEIERABEND_UNDO_MS`). */
  'presence.undo': 'presence',
  'social.wave': 'social',
  /** Someone focused lets in who asked to talk to them by walking up (groups.ts rule 5b): `{ memberId }`. */
  'social.admit': 'social',
  'social.follow': 'social',
  'social.unfollow': 'social',
  'group.lock': 'group.lock',
  'group.unlock': 'group.lock',
  'group.knock': 'social',
  'outfit.save': 'outfit',
  'desk.claim': 'desk.claim',
  'desk.release': 'desk.claim',
  'desk.assign': 'admin.desks',
  'desk.unassign': 'admin.desks',
  'guest.admit': 'admin.guests',
  'guest.deny': 'admin.guests',
  'member.setRole': 'admin.members',
  'member.kick': 'admin.members',
  /** Petting the office pet: hearts over it for everyone. */
  'pet.pat': 'social',
} as const satisfies Record<string, Permission>;

export type ServerActionName = keyof typeof SERVER_ACTIONS;
export const isServerActionName = (v: unknown): v is ServerActionName => typeof v === 'string' && Object.hasOwn(SERVER_ACTIONS, v);
