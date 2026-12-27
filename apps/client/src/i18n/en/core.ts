import type { Message } from '../types.ts';

/** The sentences of the page itself, and the words every part shares, in English. The German partial (de/core.ts) carries the same keys. */
export const core = {
  // ---- the page ------------------------------------------------------------------------------
  'app.title': 'Hallway · Virtual office',
  /** The hidden heading of the office page. The office has no name of its own, only the product. */
  'app.name': 'Hallway',
  'app.loading': 'Loading…',
  'app.opening': 'Opening the office…',
  'app.opening.title': 'Opening the office',
  'app.opening.text': 'The floor plan is loading, and the office is checking who is in.',
  'app.skipToList': 'Skip to the list of rooms and people',
  'app.map': 'Map of the office. Everything on it is also in the list of rooms and people.',
  'app.live': 'What just happened',
  'common.tryAgain': 'Try again',
  'common.close': 'Close',
  'common.done': 'Done',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.hide': 'Hide',
  'common.copy': 'Copy',
  'common.noAnswer': 'The office did not answer. Check your connection, then try again.',

  // ---- language ------------------------------------------------------------------------------
  'lang.label': 'Language',
  'lang.auto': 'Automatic',
  'lang.de': 'Deutsch',
  'lang.en': 'English',

  // ---- connection ----------------------------------------------------------------------------
  'banner.label': 'Connection to the office',
  'banner.reconnecting': 'Connection lost. The office is reconnecting you…',
  'banner.restarting': 'The office is restarting. It will be back in a moment.',
  'banner.offline': 'You are offline. The office comes back as soon as your connection does.',
  'banner.newVersion': 'New version: reload the page',
  'app.skipToMap': 'Skip to the map',
  'app.map.keys': 'The arrow keys walk, L opens the list of rooms and people, and the question mark shows all keys.',
  'map.failed.title': 'The map cannot be drawn',
  'map.failed.text': 'This browser does not support WebGL, which the map needs. Everything works without the map too, in the list “Rooms and people”.',
  'map.lost.title': 'The map has stopped',
  'map.lost.text': 'The graphics the map is drawn with stopped working. Reload the page to bring the map back. Until then everything works in the list “Rooms and people”.',
  'app.crashed.title': 'Something went wrong',
  'app.crashed.text': 'Hallway ran into an error and can no longer show this page. Reload it to go on. Your settings are kept.',
  'app.crashed.reload': 'Reload the page',

  // ---- status and roles ----------------------------------------------------------------------
  'status.active': 'Available',
  'status.away': 'Away',
  'status.busy': 'Do not disturb',
  'status.brb': 'Be right back',
  'status.focus': 'Focusing',
  'status.offline': 'Offline',
  'status.teams.call': 'In a Teams call',
  'status.teams.meeting': 'In a meeting',
  'status.teams.presenting': 'Presenting',
  'status.teams.dnd': 'Do not disturb',
  'status.teams.away': 'Away in Teams',
  'status.teams.brb': 'Be right back',
  'status.teams.offline': 'Offline in Teams',
  'role.owner': 'Owner',
  'role.member': 'Member',
  'role.guest': 'Guest',

  'announce.room': 'You are in “{room}”.',
  'announce.roomWith': { one: 'You are in “{room}”. {count} other person is here.', other: 'You are in “{room}”. {count} other people are here.' },
  'announce.leftRoom': 'You left “{room}”.',
  'announce.joined': '{name} joined your conversation.',
  'announce.talking': 'You are now in a conversation with {names}.',
  'announce.left': '{name} left your conversation.',
  'announce.alone': 'Your conversation has ended.',
  // ---- owners, one's own account, desks ---------------------------------------------------------
  'common.code': '{text} (code: {code})',
  // ---- the kit ----------------------------------------------------------------------------------
  'kit.back': 'Back',
  'kit.sheet.full': 'Show in full height',
  'kit.sheet.half': 'Show in half height',
  // ---- Feierabend (docs/architecture/08-presence-end-of-day.md) ----
  'status.feierabend': "Done for the day",
} as const satisfies Record<string, Message>;
