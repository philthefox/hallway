import { Unpackr, pack } from 'msgpackr';
import type { Patch } from './records.ts';
import type { BusyLine } from './busy.ts';

/**
 * Why the server ends a connection. `restart`: the server is being replaced, come back after
 * `retryInMs` of the same message. `blocked`: an owner signed the person out everywhere and blocked
 * them; signing in again is refused with the code `blocked`. `deleted`: the person deleted their
 * own account (`DELETE /api/me`); the page must not sign them in again by itself.
 */
export type ByeReason = 'restart' | 'kicked' | 'version' | 'replaced' | 'auth' | 'timeout' | 'denied' | 'blocked' | 'deleted';
export type AckError = 'rate' | 'unknown' | 'args' | 'denied' | 'failed';

/** Things that happen and leave no state. */
export type ServerEvent =
  | { kind: 'wave'; from: string }
  | { kind: 'knock'; from: string }
  /** Somebody walked up to the receiver, who is focused ("Bin konzentriert"): a quiet request to talk, to let them in (`social.admit`) or not. */
  | { kind: 'ask'; from: string }
  /** The receiver walked up to someone focused: they were asked, and talk once let in. */
  | { kind: 'asked'; to: string }
  /**
   * Something the member should be told. `code` says what, `params` carries what belongs into the
   * sentence: the page makes the sentence. Codes: `not_saved`. (`room_full` is no longer sent:
   * rooms have no limit. The name stays so that pages which still know it compile.) `text` is the English sentence older pages show; it goes once they read `code`.
   */
  | { kind: 'notice'; text: string; code?: NoticeCode; params?: Record<string, string | number | boolean> }
  /**
   * The receiver is out of the office now ("Feierabend", docs/architecture/08-presence-end-of-day.md): their page only looks on until
   * they come back (`presence.back`, or any input after an automatic leave). `reason`: `hand` (they
   * chose it), `teams` (Teams showed them offline), `night` (the reset at 04:00), `cap` (nothing heard for 12 hours).
   */
  | { kind: 'out'; reason: 'hand' | 'teams' | 'night' | 'cap' | 'away' }
  /**
   * Someone started the Teams meeting of the room or group the receiver is in. `id` is the area id
   * of the room or the id of the group. The link is not part of it: ask `POST /api/teams/meeting`.
   * `from` is empty when nobody in the office is known to have started it (Microsoft reported
   * someone inside a meeting whose opening never reached the office).
   */
  | { kind: 'meeting'; from: string; scope: 'room' | 'group'; id: number | string }
  /**
   * The office let go of a meeting whose link the receiver was handed (`key`: "room:<areaId>" or
   * "group:<groupId>", as the link was handed out). The page forgets a link it kept for that place.
   * Sent to who was handed the link only, and without it. `unopened`: nobody had opened it in the
   * office, it was only prepared. Pages that do not know this event ignore it.
   */
  | { kind: 'meetingGone'; key: string; unopened: boolean }
  /**
   * What the page was told about Teams when it started (`/api/me`) has changed on the server. Sent
   * to the member it concerns only. `connected`: whether their own Teams is connected.
   * `meetingEvents`: whether the office is told who is inside its meetings. Only what changed is named.
   */
  | { kind: 'teams'; connected?: boolean; meetingEvents?: boolean }
  /**
   * Something happened in the company (busy.ts): a deal won, a lead in, a rocket for a new
   * organisation. The page plays it on the map and shows the line on the ticker. Sent to members
   * only, never to a guest, and only while the feature's switch is on. Pages that do not know it ignore it.
   */
  | { kind: 'busy'; line: BusyLine };

/**
 * `booking_declined`: the room mailbox declined a booking of the member who is told. `params`: `room` (its name), `areaId`, and of the
 * booking `start` and `end` (milliseconds since 1970), `subject`, and `madeHere` (whether it was booked in the office and not in Outlook).
 * `booking_adopted`: a booking the member was told had failed (`booking_failed`) was made by Microsoft after all, and the office took
 * it up. Sent to its organiser only, and never for a booking that was answered as made. `params`: `room`, `areaId`, `start`, `end`, `subject`.
 */
/** `focus_over`: the time chosen with "Bin konzentriert" is up. */
export type NoticeCode = 'room_full' | 'not_saved' | 'booking_declined' | 'booking_adopted' | 'focus_over';

export type ClientMessage =
  /** `visible`: whether the page is in front of the person right now, see the message `visible`. Left out counts as true. */
  /** `embedded`: the page runs inside Microsoft Teams. Said for the record; a page in the background is held as any other (server `holdOf`). */
  | { type: 'hello'; token: string; spaceId: string; clientVersion: number; visible?: boolean; embedded?: boolean; /** The page asked for less motion: no walk in at the first arrival of the day. */ still?: boolean }
  /**
   * Whether the page is open in front of the person (`document.visibilityState === 'visible'`).
   * Sent whenever that changes. While it is false, a knock, a wave or a waiting guest may reach
   * the person as a notification in Microsoft Teams instead. A page that never says counts as visible.
   */
  | { type: 'visible'; visible: boolean }
  | { type: 'act'; tx: number; name: string; args: unknown }
  | { type: 'ping'; t: number; lastSeq: number };

export type Ack = [tx: number, ok: boolean, error?: AckError];

export type ServerMessage =
  | { type: 'welcome'; memberId: string; serverTime: number; protocolVersion: number; permissions: string[] }
  | { type: 'snapshot'; part: number; last: boolean; seq: number; records: Record<string, any[]> }
  | { type: 'delta'; seq: number; patches: Patch[]; acks: Ack[]; events?: ServerEvent[] }
  | { type: 'ping'; t: number; lastSeq: number }
  /** `retryInMs`: with `restart`, how long the page should wait before it connects again. */
  | { type: 'bye'; reason: ByeReason; retryInMs?: number };

export const encode = (m: ClientMessage | ServerMessage): Uint8Array => pack(m);
/**
 * What comes over the socket is plain data and nothing else: no records (shared structures), no structured clone, no
 * class instances of extensions (Date, Map, Set, Error, RegExp), only objects, arrays, strings, numbers, booleans, null
 * (and undefined, which the encoder writes for a field left empty).
 * Anything else, or an object whose prototype a `__proto__` key changed, is refused as a message that is not one.
 */
const unpackr = new Unpackr({ useRecords: false, structuredClone: false, mapsAsObjects: true, moreTypes: false, int64AsType: 'number' });
const MAX_DEPTH = 32;
function plain(v: unknown, depth: number): boolean {
  if (v === null || v === undefined || typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') return true;
  if (typeof v !== 'object' || depth > MAX_DEPTH) return false;
  if (Array.isArray(v)) return v.every(x => plain(x, depth + 1));
  if (Object.getPrototypeOf(v) !== Object.prototype) return false;
  for (const k of Object.keys(v)) if (k === '__proto__' || !plain((v as Record<string, unknown>)[k], depth + 1)) return false;
  return true;
}
export const decode = <T = ClientMessage | ServerMessage>(data: ArrayBuffer | Uint8Array): T => {
  const value = unpackr.unpack(data instanceof Uint8Array ? data : new Uint8Array(data));
  if (!plain(value, 0)) throw new Error('not a message');
  return value as T;
};
