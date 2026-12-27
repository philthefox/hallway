import type { BusyItem, BusyLine } from '@vo/shared';
import { useRef } from 'react';
import { create } from 'zustand';
import type { Role } from '@vo/shared';
import type { Consent } from './model/office.ts';
import type { OutReason } from './model/feierabend.ts';
import { EMPTY as NO_TOASTS, close as closeToast, missed as missedToast, push as pushToast, tick as tickToasts, ACTIONS_MAX, type Queue as ToastQueue, type Toast, type ToastAction } from './model/toasts.ts';
import type { Problem } from './net/problem.ts';
import type { PickerState } from './render/contract.ts';
import { docksAt } from './ui/pane/paneModel.ts';
import { pageWidth, sizeOf } from './ui/shell/breakpoints.ts';

export type Phase = 'loading' | 'signin' | 'connecting' | 'live' | 'reconnecting' | 'ended';

export type { Toast, ToastAction } from './model/toasts.ts';

/** What the pane on the right shows. `room` and `book` are one level down: the pane keeps where they were opened from. */
export type PaneView =
  | { kind: 'people' }
  | { kind: 'rooms' }
  /** `fromMap`: opened by a click on the room on the map beside a docked pane, where the person sees it already: the map does not move to it. */
  | { kind: 'room'; areaId: number; fromMap?: boolean }
  | { kind: 'today' }
  | { kind: 'book'; areaId: number | null; start?: number; end?: number; /** What the meeting is about, where the form is opened for one that exists already: another room for a declined booking. */ subject?: string }
  /** The busy office (docs/architecture/06-aya-busy-office.md): what a thing on the map stands for (the deals of today at the gong, the wall's stages, the Flurfunk). Members only. */
  | { kind: 'busy'; what: BusyWhat }
  /** One thing of it as a card: what it is, a line or two, and the way into Aya. */
  | { kind: 'busyItem'; item: BusyItem; line?: BusyLine };
export type BusyWhat = 'gong' | 'pipeline' | 'mailbox' | 'planes' | 'rocket' | 'bell' | 'ticker' | 'darts' | 'foosball' | 'events' | 'okr' | 'sprint' | 'streak' | 'bugs';
/** A section of the full view "Einstellungen" (everyone) and "Verwaltung" (owners). */
export type FullSection = 'me' | 'look' | 'language' | 'display' | 'teams' | 'notifications' | 'help' | 'account'
  | 'members' | 'guests' | 'invites' | 'desks' | 'rooms' | 'switches' | 'feierabend' | 'aya' | 'avatars' | 'busy' | 'log';
/** What the map is being used for besides walking, said by the mode line. */
export type Mode = { kind: 'pickDesk'; forMember: string | null } | { kind: 'pickRoom' } | { kind: 'follow'; id: string } | null;
/** The first visit: the lights go on, then the hints, then nothing more. */
export type FirstStage = 'lights' | 'hints' | 'done';

export type TeamsChoice = 'unset' | 'on' | 'off';

/** What a sign-in by hand ended with, as a code. The card chooses its words from it. */
export type SignInProblem = 'generic' | 'rate' | 'name' | 'invite' | 'microsoft' | 'guestAccount' | 'otherTenant' | 'notSetUp' | 'expired' | 'desktopOutdated' | 'blocked' | 'offline'
  | 'demoName' | 'demoBlocked' | 'demoTaken' | 'demoFull' | 'demoAddress' | 'demoRate';

export interface UiState {
  phase: Phase;
  endReason: string;
  /** Why a sign-in by hand did not work, and the technical words that came with it, for whoever runs the office. */
  signInError: SignInProblem | null;
  signInDetail: string;
  /** With `demoRate`: in how many minutes the demo lets this address sign up again. */
  signInWait: number;
  /** The office ended the session because the person signed out, here or in another window. */
  signedOut: boolean;
  /** Why signing in did not work, as a code the screens choose their words from. Null when nothing is wrong. */
  problem: Problem | null;
  /** Technical words that came with the problem, for the person who runs the office. Never shown as the explanation. */
  problemDetail: string;
  /** How one gets in. `demo`: the office is the public demo (README, "Demo mode"), with how long a visit lasts idle and how many fit in. */
  methods: { devLogin: boolean; sso: boolean; demo?: { idleMinutes: number; maxVisitors: number } };
  /** `msName`: the name Microsoft gives; `chosenName`: whether `name` is one the person chose themselves. */
  me: { memberId: string; name: string; role: Role; msName?: string; chosenName?: boolean } | null;
  permissions: string[];
  /** Increments whenever the mirrored state changed. Components read the mirror when it does. */
  tick: number;
  /** Increments whenever Teams shows the page again after suspending it: a deep link may point somewhere new (ui/links.tsx). */
  resumed: number;
  /** The toasts on screen and waiting, with the time each has left: the one place that knows (model/toasts.ts). Shown by ui/dock/Toasts.tsx. */
  toasts: ToastQueue;
  /** Toasts that left without having been seen, since the list of recent messages was last opened. */
  unseen: number;
  /** The last things said in passing, oldest first: a toast is gone after a few seconds, this is where to read it again. */
  log: Toast[];
  selected: string | null;
  /** The card of the office pet is open (a click on it on the map). */
  petCard: boolean;
  /** The dialog over everything. The settings, the owners' part and the look are sections of the full view (`full`), rooms and booking views of the pane. */
  dialog: 'catalogue' | 'shortcuts' | 'messages' | 'deleteAccount' | null;
  /** The section "Mitglieder" of the full view shows its second list, the people who are kept out. */
  blockedShown: boolean;
  /** The member an owner is handing a desk to in the section "Plätze", kept while the full view steps aside for the map and comes back. */
  deskFor: string;
  /** An owner is choosing a desk for this member on the map: the next click on a desk gives it to them. */
  picking: { memberId: string; name: string } | null;
  /** The people list under the headings of the teams instead of "in the office" and "not in". */
  rosterByTeam: boolean;
  /** Teams notifications of the office: whether it sends any to this person at all, and whether they want them. */
  notifications: { available: boolean; enabled: boolean };
  /** The office remembers that this person has seen the tour of the first visit, on whatever device. */
  tourSeen: boolean;
  /** The office said it is restarting: the connection comes back by itself. */
  restarting: boolean;
  /** The office runs a newer version than this page, and the page has not loaded itself anew yet (a dialog is open, or it just did). */
  newVersion: boolean;
  /**
   * Microsoft Teams: offered to this user, connected by them, and what they chose when asked:
   * 'unset' until they answered, 'on' after connecting, 'off' after declining or disconnecting.
   */
  teams: { available: boolean; connected: boolean; choice: TeamsChoice };
  /** Who decides about Teams: the organisation for everyone, or each person for themselves. */
  consent: Consent;
  /**
   * Whether the office is told by Microsoft who is inside which meeting. Without that nobody is ever
   * marked as being in one, and nothing on screen may pretend to know.
   */
  meetingEvents: boolean;
  rtt: number;
  /** The map could not be drawn (no WebGL in this browser): the office goes on as a list. */
  mapFailed: boolean;

  // ---- the redesign --------------------------------------
  /** The pane on the right (a sheet from the bottom where the map area is narrow). Null: closed, which it never is while it is docked. */
  pane: PaneView | null;
  /**
   * The pane stands beside the map and is always there: the map area is wide enough for both (from
   * 1024 px, said by the pane itself with `dockPane`). It has no way to close then; below that
   * width it opens when asked for and closes again.
   */
  paneDocked: boolean;
  /** The view of the first level that was shown last: where a docked pane goes back to from a view that was opened from elsewhere. */
  paneHome: PaneRoot;
  /** The views the open one was drilled into from, oldest first: `backPane` returns to the last. */
  paneStack: PaneView[];
  /** Counts up each time the pane is asked for with `focus` (the skip link, the key L), so its list takes the focus. */
  paneFocus: number;
  /** The full view over the office, and its section. Null: closed. */
  full: FullSection | null;
  /** The command palette is open. */
  palette: boolean;
  /** The map as room picker while booking. Null: off. Mirrored to the stage by the shell. */
  picker: PickerState | null;
  /** Where the first visit stands, and which hint is showing (0: none). */
  first: FirstStage;
  hint: 0 | 1 | 2 | 3;
  /** The theme and the host on the page, as ui/theme.ts resolved them. */
  theme: 'light' | 'dark' | 'contrast';
  host: 'web' | 'teams';
  /** The deck of the dock is up (a conversation, or a room with something to do). Written by the dock, read through `selDeckShown`. */
  deckShown: boolean;

  // ---- "Feierabend" (docs/architecture/08-presence-end-of-day.md) ---------------------------------------------------------------
  /** The person is out, and why, as the office said (`{ kind: 'out' }`). Null while they are in. */
  out: OutReason | null;
  /** Out and looking around ("Umsehen"): the self card is a slim bar at the top of the map. */
  outLook: boolean;
  /** "Feierabend" by hand can be undone until then (ms since the epoch), with the toast that offers it. Null: nothing to undo. */
  undo: { until: number; toast: number } | null;
  /** The bubble over the entrance door asks "Feierabend machen?". */
  doorAsk: boolean;
  /** The evening hint over the Ich button is up. */
  eveningHint: boolean;

  set(patch: Partial<UiState>): void;
  /** Says something in passing. Returns the id of the toast, for `dismissToast`. */
  toast(text: string, tone?: Toast['tone'], o?: { actions?: ToastAction[]; /** Stays until it is answered or taken back. */ stays?: boolean }): number;
  /** Takes exactly this toast back, on screen or waiting: who said it does (the undo was done), or the person closed it. Nothing happens when it is gone already. */
  dismissToast(id: number): void;
  /** Time passes for the toast on screen, unless the pointer or the focus holds it (`paused`). The only clock a toast has. */
  passToasts(ms: number, paused?: boolean): void;
  /** Shows a view in the pane. Drilling in (rooms to a room, a room to its booking) keeps the way back; anything else starts anew. Closes the Profil. */
  openPane(v: PaneView, o?: { focus?: boolean }): void;
  /** One level up; from its first level it closes the pane, or shows the last first-level view where the pane is docked. */
  backPane(): void;
  /** Closes the pane. A docked pane does not close: it shows its last first-level view. */
  closePane(): void;
  /** The map area crossed the width from which the pane stands beside it (`nextDock`). */
  dockPane(docked: boolean): void;
  /** Opens the full view at a section (the person's own first section by default). */
  openFull(s?: FullSection): void;
  closeFull(): void;
  /** A room was chosen on the map while the picker is on. */
  pickRoom(areaId: number): void;
  /** The first visit once more, asked for in the settings. */
  replayFirst(): void;
}

let toastId = 0;

/** How many past messages are kept to read again. */
export const LOG_SIZE = 20;

/** The views of the first level: what the cluster and the tabs of the pane switch between. */
export type PaneRoot = 'people' | 'rooms' | 'today';
export const isPaneRoot = (v: PaneView | null): v is Extract<PaneView, { kind: PaneRoot }> => !!v && (v.kind === 'people' || v.kind === 'rooms' || v.kind === 'today');

/**
 * What the pane shows after the map area crossed the width from which it stands beside the map.
 * Growing past it docks the pane: what was open stays, else the last first-level view (people at
 * the start). Shrinking under it makes the pane one that opens when asked for: it closes, except
 * for a booking form, which stays open over the map so that what was filled in is not lost.
 */
export function nextDock(s: Pick<UiState, 'pane' | 'paneStack' | 'paneHome'>, docked: boolean): Pick<UiState, 'pane' | 'paneStack' | 'paneDocked'> {
  if (docked) return { paneDocked: true, pane: s.pane ?? { kind: s.paneHome }, paneStack: s.pane ? s.paneStack : [] };
  return s.pane?.kind === 'book' ? { paneDocked: false, pane: s.pane, paneStack: s.paneStack } : { paneDocked: false, pane: null, paneStack: [] };
}

/**
 * Whether Escape belongs to the pane: it goes one level up, or closes a pane that was opened when
 * asked for. Not a docked pane at its first level, which has nothing to go back to and does not
 * close: Escape goes on to what comes next (a card, the conversation, the hints).
 */
export const selPaneEscapes = (s: Pick<UiState, 'pane' | 'paneStack' | 'paneDocked'>): boolean => !!s.pane && (!s.paneDocked || s.paneStack.length > 0 || !isPaneRoot(s.pane));
/**
 * Whether Escape pressed outside the pane (the focus on the map, on the page itself, on a button
 * elsewhere) goes to the pane. Only to a pane that was opened when asked for: a docked pane takes
 * Escape only from inside, at any level, so from the map the key goes on to the Profil, the
 * conversation, the hint, even while the docked pane shows a room or the booking form.
 */
export const selPaneEscapesFromOutside = (s: Pick<UiState, 'pane' | 'paneStack' | 'paneDocked'>): boolean => !s.paneDocked && selPaneEscapes(s);
/** Whether the pane has a way back: a level it was drilled into from, or, docked, the first level under a view that was opened from elsewhere. */
export const selPaneBack = (s: Pick<UiState, 'pane' | 'paneStack' | 'paneDocked'>): boolean => s.paneStack.length > 0 || (s.paneDocked && !!s.pane && !isPaneRoot(s.pane));

/** Whether going from one pane view to another is drilling in: the list of rooms to one room, anything to a booking form about a room. */
export function drillsIn(from: PaneView | null, to: PaneView): boolean {
  if (!from) return false;
  if (to.kind === 'room') return from.kind === 'rooms' || from.kind === 'today';
  if (to.kind === 'book') return from.kind === 'room' || from.kind === 'rooms' || from.kind === 'today';
  return false;
}

/** Whether the pane stands beside the map from the start: only where the page can be measured (not in a test) and is at least 1024 px wide. */
function startsDocked(): boolean { const w = pageWidth(); return w !== null && docksAt(sizeOf(w)); }

export const useUi = create<UiState>((set, get) => ({
  phase: 'loading', endReason: '', signInError: null, signInDetail: '', signInWait: 0, signedOut: false, problem: null, problemDetail: '', methods: { devLogin: false, sso: false }, me: null, permissions: [],
  tick: 0, resumed: 0, toasts: NO_TOASTS, unseen: 0, log: [], selected: null, petCard: false, dialog: null, restarting: false, newVersion: false, rtt: 0,
  teams: { available: false, connected: false, choice: 'off' }, consent: 'personal', meetingEvents: false,
  blockedShown: false, deskFor: '', picking: null, rosterByTeam: false, notifications: { available: false, enabled: true }, tourSeen: false, mapFailed: false,
  // Decided from the width of the page before the shell is first drawn, so that the cluster is mounted once, in the right place, and the day is fetched once.
  // The pane confirms it from the map area in its layout effect and follows it from then on; below 1024 px it stays closed until asked for.
  ...nextDock({ pane: null, paneStack: [], paneHome: 'people' }, startsDocked()), paneHome: 'people', paneFocus: 0, full: null, palette: false, picker: null, first: 'done', hint: 0, theme: 'light', host: 'web', deckShown: false,
  out: null, outLook: false, undo: null, doorAsk: false, eveningHint: false,
  set: patch => set(patch),
  toast(text, tone = 'info', o) {
    // At most two things to do in a toast (docs/architecture/03-rendering.md).
    const actions = o?.actions?.slice(0, ACTIONS_MAX);
    const toast: Toast = { id: ++toastId, text, tone, at: Date.now(), ...(actions?.length ? { actions } : {}), ...(o?.stays ? { stays: true } : {}) };
    const r = pushToast(get().toasts, toast);
    set({ toasts: r.queue, unseen: get().unseen + r.dropped.filter(d => missedToast('dropped', d)).length, log: [...get().log.slice(-(LOG_SIZE - 1)), toast] });
    return toast.id;
  },
  dismissToast(id) { const queue = closeToast(get().toasts, id); if (queue !== get().toasts) set({ toasts: queue }); },
  passToasts(ms, paused = false) {
    const r = tickToasts(get().toasts, ms, paused);
    if (r.queue !== get().toasts) set({ toasts: r.queue, unseen: get().unseen + (r.expired && missedToast('expired', r.expired) ? 1 : 0) });
  },
  openPane(v, o) {
    const { pane, paneStack, paneFocus } = get();
    set({ pane: v, paneStack: drillsIn(pane, v) ? [...paneStack, pane!] : [], selected: null, ...(isPaneRoot(v) ? { paneHome: v.kind } : {}), ...(o?.focus ? { paneFocus: paneFocus + 1 } : {}) });
  },
  backPane() {
    const { paneStack: stack, paneDocked, paneHome } = get();
    set(stack.length ? { pane: stack[stack.length - 1], paneStack: stack.slice(0, -1) } : { pane: paneDocked ? { kind: paneHome } : null, paneStack: [] });
  },
  closePane() { const { paneDocked, paneHome } = get(); set({ pane: paneDocked ? { kind: paneHome } : null, paneStack: [] }); },
  dockPane(docked) { if (get().paneDocked !== docked || (docked && !get().pane)) set(nextDock(get(), docked)); },
  openFull(s = 'me') { set({ full: s, selected: null, palette: false }); },
  closeFull() { set({ full: null }); },
  pickRoom(areaId) { const picker = get().picker; if (picker && picker.rooms.has(areaId)) set({ picker: { ...picker, chosen: areaId } }); },
  replayFirst() { set({ first: 'lights', hint: 0, full: null, dialog: null, selected: null }); },
}));

// ---- selectors: asked the same way everywhere, so no part of the page derives them again ---------

/**
 * What the map is being used for besides walking. Whom the person follows is kept by the office,
 * not by this store: whoever asks hands it in (`office.me?.following`).
 */
export function selMode(s: Pick<UiState, 'picking' | 'picker'>, following: string | null = null): Mode {
  if (s.picking) return { kind: 'pickDesk', forMember: s.picking.memberId };
  if (s.picker) return { kind: 'pickRoom' };
  return following ? { kind: 'follow', id: following } : null;
}
export const selDeckShown = (s: Pick<UiState, 'deckShown'>): boolean => s.deckShown;

export const ui = () => useUi.getState();

/**
 * A value read from the office (who the person is, where they stand, how many wait), for a part of
 * the page that shows only that. It is asked again whenever the office says something changed
 * (`tick`) or the connection did, and the part is drawn again only when the answer is another one:
 * someone else taking a step changes the tick sixty times a second, and none of these answers.
 * Not asked in between, where a snapshot may be half loaded.
 */
export function useOffice<T>(read: () => T): T {
  const kept = useRef<{ tick: number; phase: Phase; value: T } | null>(null);
  return useUi(s => {
    const k = kept.current;
    if (!k || k.tick !== s.tick || k.phase !== s.phase) kept.current = { tick: s.tick, phase: s.phase, value: read() };
    return kept.current!.value;
  });
}
