/**
 * THE SEAM between the tests and the interface: every way a test gets somewhere or does something
 * in the office is ONE function here, and the specs use these functions only. Everything is found
 * by test id or role, never by a CSS class.
 *
 * The old interface (rail, panels, tour, dialogs for settings and rooms) is gone since the
 * integration of release A; this file drives the redesign only.
 *
 * `Scope` is the page, or the frame the office runs in inside Teams.
 */
import { expect, type Frame, type Locator, type Page } from '@playwright/test';

export type Scope = Page | Frame;
/** The page that owns mouse and keyboard for a scope. */
export const pageOf = (s: Scope): Page => ('mainFrame' in s ? s : s.page());

export type PaneView = 'people' | 'rooms' | 'today' | 'room' | 'book';
/** The sections of Einstellungen and Verwaltung (store.ts `FullSection`). */
export type Section = 'me' | 'look' | 'language' | 'display' | 'teams' | 'notifications' | 'help' | 'account' | 'members' | 'guests' | 'invites' | 'desks' | 'rooms' | 'switches' | 'feierabend' | 'aya' | 'avatars' | 'busy' | 'log';
/** The parts of what owners look after, by the ids the section links keep (`manage-tab-…`). `blocked` is a filter inside the members. */
export type ManageTab = 'members' | 'blocked' | 'guests' | 'desks' | 'rooms' | 'office' | 'log';

// ---- what is on screen ----------------------------------------------------------------------------

export const shell = (s: Scope) => s.getByTestId('shell');
export const map = (s: Scope) => s.getByTestId('map');
export const floorCanvas = (s: Scope) => s.locator('[data-testid="map"] canvas');
/**
 * The dialog in front: shortcuts, messages, the catalogue, deleting the account, a question. Not
 * the full view of the settings (a dialog too, but a place of its own: `fullView`), and not one
 * that something lies on top of (`inert`).
 */
export const dialog = (s: Scope) => s.locator('[role="dialog"][aria-modal="true"]:not([data-testid="full"]):not([inert]):not([inert] *)');
/** The pane with one of its views. */
const paneOf = (s: Scope, view: PaneView) => s.locator(`[data-testid="pane"][data-view="${view}"]`);
/** The full view of Einstellungen and Verwaltung. */
export const fullView = (s: Scope) => s.getByTestId('full');
export const peoplePane = (s: Scope) => paneOf(s, 'people');
export const roomsPane = (s: Scope) => s.getByTestId('places');
export const todayPane = (s: Scope) => paneOf(s, 'today');
export const peopleList = (s: Scope) => s.getByTestId('people-list');
/** What scrolls in the list of people: the body of the pane, around the lines (it has no id of its own; `roster-lines` inside it says with `data-total` how many lines the list has, drawn or not). */
export const peopleScroller = (s: Scope) => s.getByTestId('roster-lines').locator('xpath=..');
/** Unfolds the people who are not in: that part of the list is folded at the start. */
export async function showAbsent(s: Scope): Promise<void> {
  const fold = s.getByTestId('absent-toggle');
  await expect(fold).toBeVisible();
  // The click is sent to the button and not made with the pointer: the line can stand at the edge of the list, and the test tool then
  // scrolls it to the middle of the window first, which inside a frame moves the page around the frame too. A person's click moves nothing.
  if (await fold.getAttribute('aria-expanded') !== 'true') await fold.dispatchEvent('click');
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
}
/** "3 people here" over the list of people. */
export const presentCount = (s: Scope) => s.getByTestId('present-count');
/** The line over the list of rooms that says how many people are in the office. */
export const roomsSummary = (s: Scope) => s.getByTestId('places-summary');
export const searchField = (s: Scope) => s.getByTestId('people-search');
export const personRow = (s: Scope, name: string) => peoplePane(s).getByTestId('person-row').filter({ hasText: name });
/** The Profil of a person. */
export const memberCard = (s: Scope) => s.getByTestId('member-card');
export const cardStatus = (s: Scope) => memberCard(s).getByTestId('card-status');
/** The note that someone is in a Teams meeting, in a line of the people list or in the Profil. */
export const meetingMark = (within: Locator) => within.getByTestId('row-meeting');
export const roomEntry = (s: Scope, areaId: number) => roomsPane(s).locator(`[data-testid="place-room"][data-room="${areaId}"]`);
/** What the list of rooms says about where the person is walking to. */
export const roomsGoing = (s: Scope) => roomsPane(s).getByTestId('places-going');
export const agendaRows = (s: Scope) => s.getByTestId('agenda-row');
/** The conversation: the deck above the dock. */
export const conversationCard = (s: Scope) => s.getByTestId('conversation');
export const talkAction = (s: Scope) => conversationCard(s).getByTestId('talk-action');
/** A control of the dock, or of its "more" menu, by what it does: busy, hand, lock, leave, sit, desk, take-desk, release-desk. */
export const tool = (s: Scope, id: string) => s.getByTestId(`tool-${id}`);
export const roomDetails = (s: Scope) => paneOf(s, 'room');
export const bookingForm = (s: Scope) => paneOf(s, 'book');
export const settingsView = fullView;
export const manageView = fullView;

// ---- the dock's menus -------------------------------------------------------------------------------

/** Opens the Ich menu of the dock, if it is not open. */
export async function openIchMenu(s: Scope): Promise<Locator> {
  const menu = s.getByTestId('ich-menu');
  if (!await menu.isVisible()) await s.getByTestId('dock-ich').click();
  await expect(menu).toBeVisible();
  return menu;
}
/** Opens the "more" menu of the dock, if it is not open. */
export async function openMoreMenu(s: Scope): Promise<Locator> {
  const menu = s.getByTestId('more-menu');
  if (!await menu.isVisible()) await s.getByTestId('dock-more').click();
  await expect(menu).toBeVisible();
  return menu;
}
async function ichItem(s: Scope, id: string): Promise<void> { await (await openIchMenu(s)).getByTestId(id).click(); }
/**
 * A place action of the dock (sit, desk, take-desk, release-desk): the dock shows one of them as a
 * button, the others are in the "more" menu. Pressed wherever it is.
 */
export async function pressTool(s: Scope, id: string): Promise<void> {
  if (!await tool(s, id).isVisible()) await openMoreMenu(s);
  await tool(s, id).click();
}

/**
 * A control about seats and desks ("go to my desk", "take this desk", "give up my desk", sit, stand).
 * The dock has room for one of them at rest; the others are in the "more" menu, and giving a desk up
 * is always there. Waits until the control is offered and resolves to it, with the menu open where it is inside.
 */
export async function placeTool(s: Scope, id: string, timeout = 10_000): Promise<Locator> {
  const control = tool(s, id);
  await expect(async () => {
    if (await control.isVisible()) return;
    await openMoreMenu(s);
    if (await control.isVisible()) return;
    await pageOf(s).keyboard.press('Escape');
    await expect(s.getByTestId('more-menu')).toHaveCount(0);
    throw new Error(`"${id}" is neither on the dock nor in the "more" menu`);
  }).toPass({ timeout });
  return control;
}
/** That control is offered nowhere: not on the dock and not in the "more" menu. */
export async function expectNoPlaceTool(s: Scope, id: string, timeout = 10_000): Promise<void> {
  await expect(async () => {
    expect(await tool(s, id).isVisible(), `"${id}" on the dock`).toBe(false);
    await openMoreMenu(s);
    const inside = await tool(s, id).isVisible();
    await pageOf(s).keyboard.press('Escape');
    await expect(s.getByTestId('more-menu')).toHaveCount(0);
    expect(inside, `"${id}" in the "more" menu`).toBe(false);
  }).toPass({ timeout });
}

// ---- panes: people, rooms, today ------------------------------------------------------------------------

/** The button of the cluster at the top right that shows and hides one of the three lists. */
export const paneToggle = (s: Scope, view: 'people' | 'rooms' | 'today') => s.getByTestId(`cluster-${view}`);
/**
 * Whether the pane is docked: from 1024 px of map area it stands beside the map and is always there (`data-docked`). It has no close
 * button then, the cluster is its top row and the only view switch, and its buttons say which view is shown (`aria-pressed`). Below that
 * width the pane opens when asked for and closes again, and the buttons of the cluster say whether it is open (`aria-expanded`).
 */
export const isDocked = async (s: Scope): Promise<boolean> => await s.locator('[data-testid="pane"][data-docked]').count() > 0;
/** Whether that button says its view is shown: `aria-pressed` in a docked pane, `aria-expanded` where the pane opens when asked for. */
export async function expectPaneToggle(s: Scope, view: 'people' | 'rooms' | 'today', open: boolean): Promise<void> {
  await expect(paneToggle(s, view)).toHaveAttribute(await isDocked(s) ? 'aria-pressed' : 'aria-expanded', String(open));
}
const paneFor = (s: Scope, view: 'people' | 'rooms' | 'today') => (view === 'people' ? peoplePane(s) : view === 'rooms' ? paneOf(s, 'rooms') : todayPane(s));

/** Shows one of the three lists, if it is not on screen already. */
export async function openPane(s: Scope, view: 'people' | 'rooms' | 'today'): Promise<Locator> {
  const target = paneFor(s, view);
  // Whatever stands at the right is there first: the cluster, or a pane (under 1024 px an open pane hides the cluster).
  await expect(paneToggle(s, 'people').or(s.getByTestId('pane')).first()).toBeVisible();
  if (await target.isVisible()) return target;
  // Docked, the cluster at the top of the pane is the only view switch, and every view has its button there.
  if (await isDocked(s)) { await paneToggle(s, view).click(); await expect(target).toBeVisible(); return target; }
  // While a view is open on a narrow map the cluster is hidden: then the tabs of the pane lead on, or the way back.
  const cluster = paneToggle(s, view), tab = s.getByTestId(`pane-tab-${view}`);
  if (await tab.isVisible()) await tab.click();
  else if (await cluster.isVisible()) await cluster.click();
  else if (await s.getByTestId('pane-close').isVisible()) { await s.getByTestId('pane-close').click(); await cluster.click(); }
  // No pane is open and the cluster has no button for this view (the calendar, while Teams is not connected): through the people, whose pane has the tab.
  else { await paneToggle(s, 'people').click(); await tab.click(); }
  await expect(target).toBeVisible();
  return target;
}
export const openPeople = (s: Scope) => openPane(s, 'people');
export const openRooms = (s: Scope) => openPane(s, 'rooms');
export const openToday = (s: Scope) => openPane(s, 'today');

/** Puts whatever the pane shows away: the map is all there is. */
export async function closePane(s: Scope): Promise<void> {
  // A docked pane does not close: what can be put away is a view one level down (a room, the booking form), back to the first level.
  if (await isDocked(s)) {
    for (let i = 0; i < 3 && await s.getByTestId('pane-back').isVisible(); i++) await s.getByTestId('pane-back').click();
    await expect(s.locator('[data-testid="pane"][data-docked]')).toHaveAttribute('data-view', /^(people|rooms|today)$/);
    return;
  }
  const close = s.getByTestId('pane-close');
  if (await close.isVisible()) await close.click();
  await expect(s.getByTestId('pane')).toHaveCount(0);
}

/**
 * The line of one person, found the way a person finds it in a full office: by typing the name into
 * the search of the people list. A long list draws only the lines in view, so a line further down is
 * not on the page until it is searched for or scrolled to. The search stays filled.
 */
export async function lookUp(s: Scope, name: string): Promise<Locator> {
  await openPeople(s);
  await searchField(s).fill(name);
  const row = personRow(s, name);
  await expect(row).toBeVisible();
  return row;
}

/** Opens what there is to know about a room, from its entry in the list of rooms. */
export async function openRoomDetails(s: Scope, areaId: number): Promise<Locator> {
  await openRooms(s);
  await roomEntry(s, areaId).getByTestId('place-details').click();
  await expect(roomDetails(s).getByTestId('room-detail')).toBeVisible();
  return roomDetails(s);
}
/** Leaves the details of a room: the pane goes back to the list of rooms. */
export async function closeRoomDetails(s: Scope): Promise<void> {
  await s.getByTestId('pane-back').click();
  await expect(roomDetails(s)).toHaveCount(0);
}
/** Opens the form to book a room from its entry in the list of rooms. */
export async function openBooking(s: Scope, areaId: number): Promise<Locator> {
  await openRooms(s);
  await roomEntry(s, areaId).getByTestId('place-book').click();
  await expect(bookingForm(s).getByTestId('book-form')).toBeVisible();
  return bookingForm(s);
}
/** The form to book a room is gone: booked, or cancelled. */
export async function expectBookingClosed(s: Scope): Promise<void> {
  await expect(bookingForm(s)).toHaveCount(0);
}
/** The room chosen in the booking form: the id of its area, or '' while none is (`data-room` of the group `book-room`). */
export const bookedRoom = async (s: Scope): Promise<string> => (await bookingForm(s).getByTestId('book-room').getAttribute('data-room')) ?? '';
/** A room in the booking form: a radio, with whether it is free at the chosen time (`data-free`). */
export const bookPick = (s: Scope, areaId?: number) => bookingForm(s).locator(`[data-testid="book-pick"]${areaId === undefined ? '' : `[data-room="${areaId}"]`}`);

// ---- settings, owner tools, and the smaller dialogs ----------------------------------------------------

/** The control the focus goes back to when the settings are closed: the Ich button of the dock. */
export const settingsOpener = (s: Scope) => s.getByTestId('dock-ich');
export const manageOpener = settingsOpener;

/** Goes to a section of the full view that is open. Narrow, the full view is one page at a time: the list of sections, or one section. */
async function toSection(s: Scope, link: string): Promise<void> {
  const nav = s.getByTestId(link);
  if (!await nav.isVisible()) await s.getByTestId('full-back').click();
  await nav.click();
}
/** Opens the person's own settings, at one of their sections. */
export async function openSettings(s: Scope, section?: Section): Promise<Locator> {
  const view = fullView(s);
  if (!await view.isVisible()) await ichItem(s, 'open-settings');
  await expect(view).toBeVisible();
  if (section && (await view.getAttribute('data-section') !== section || await s.getByTestId('full-back').count() === 0 && await s.getByTestId(`full-nav-${section}`).getAttribute('aria-current') !== 'page')) {
    await toSection(s, `full-nav-${section}`);
    await expect(view).toHaveAttribute('data-section', section);
  }
  return view;
}
/** Leaves the settings or what owners look after, by its own button. */
export async function closeSettings(s: Scope): Promise<void> {
  await s.getByTestId('full-close').click();
  await expect(fullView(s)).toHaveCount(0);
}
export const closeManage = closeSettings;

/** Signs out, the way a person does it. */
export async function signOut(s: Scope): Promise<void> {
  await (await openSettings(s, 'account')).getByTestId('sign-out').click();
}

/** Whether the person is offered what owners look after: an entry of the Ich menu, which is opened to look and closed again. */
export async function expectOwnerTools(s: Scope, offered: boolean): Promise<void> {
  const menu = await openIchMenu(s);
  if (offered) await expect(s.getByTestId('open-manage')).toBeVisible(); else await expect(s.getByTestId('open-manage')).toHaveCount(0);
  await pageOf(s).keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

/** The question the office asks before something serious: a dialog of its own, on top of what asked. */
export const question = (s: Scope) => s.getByRole('dialog').filter({ has: s.getByTestId('confirm-no') });

/** Moves the focus forward with Tab until it is on the element with this test id. */
export async function tabTo(s: Scope, testId: string, limit = 60): Promise<void> {
  for (let i = 0; i < limit; i++) {
    if (await s.evaluate(id => (document.activeElement as HTMLElement | null)?.dataset.testid === id, testId)) return;
    await pageOf(s).keyboard.press('Tab');
  }
  throw new Error(`Tab did not reach "${testId}" within ${limit} stops`);
}
/** Opens what owners look after with the keyboard alone: Tab to the Ich button, Enter, the arrow keys to the entry, Enter. */
export async function openManageByKeyboard(s: Scope): Promise<void> {
  const keyboard = pageOf(s).keyboard;
  await tabTo(s, 'dock-ich');
  await keyboard.press('Enter');
  await expect(s.getByTestId('ich-menu')).toBeVisible();
  for (let i = 0; i < 12 && !await s.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid === 'open-manage'); i++) await keyboard.press('ArrowDown');
  await expect(s.getByTestId('open-manage')).toBeFocused();
  await keyboard.press('Enter');
  await expect(fullView(s)).toBeVisible();
}

/** Opens what owners look after, at one of its parts. Returns the body of that part. */
export async function manage(s: Scope, tab: ManageTab): Promise<Locator> {
  if (!await fullView(s).isVisible()) await ichItem(s, 'open-manage');
  await expect(fullView(s)).toBeVisible();
  const body = s.getByTestId('manage-body');
  if (tab === 'members' || tab === 'blocked') {
    if (!await body.isVisible() || !['members', 'blocked'].includes((await body.getAttribute('data-tab')) ?? '')) await toSection(s, 'manage-tab-members');
    // The blocked accounts are a filter of the members.
    await s.getByTestId(tab === 'blocked' ? 'manage-tab-blocked' : 'members-all').click();
  } else if (!await body.isVisible() || await body.getAttribute('data-tab') !== tab) await toSection(s, `manage-tab-${tab}`);
  await expect(body).toHaveAttribute('data-tab', tab);
  return body;
}

/** The line of one member in the owner's list, found by searching for the name as a person would. */
export async function manageMember(s: Scope, name: string): Promise<Locator> {
  await manage(s, 'members');
  await s.getByTestId('manage-search').fill(name);
  const row = s.getByTestId('manage-member').filter({ hasText: name });
  await expect(row).toBeVisible();
  return row;
}

/** Opens the choice of the person's outfit: the section "look" of the settings. */
export async function openOutfit(s: Scope): Promise<Locator> {
  await ichItem(s, 'open-outfit');
  const view = s.locator('[data-testid="full"][data-section="look"]');
  await expect(view).toBeVisible();
  return view;
}
/** Opens the list of keyboard shortcuts, by its entry in the Ich menu (the key `?` on the map is the other way). */
export async function openShortcuts(s: Scope): Promise<Locator> {
  await ichItem(s, 'open-shortcuts');
  await expect(dialog(s)).toBeVisible();
  return dialog(s);
}
/** Where an invitation for a guest is made. */
export const inviteView = (s: Scope) => s.locator('[data-testid="full"][data-section="invites"]');
/** Opens the making of an invitation for a guest. Only there for whoever may invite. */
export async function openInvite(s: Scope): Promise<Locator> {
  await ichItem(s, 'open-invite');
  await expect(inviteView(s)).toBeVisible();
  return inviteView(s);
}
/** Opens the messages of before (what the toasts said): an entry of the "more" menu. */
export async function openMessages(s: Scope): Promise<Locator> {
  await (await openMoreMenu(s)).getByTestId('messages').click();
  await expect(s.getByTestId('messages-log').or(s.getByTestId('messages-empty'))).toBeVisible();
  return dialog(s);
}
/** The field for what the person is working on, in the Ich menu. */
export async function statusField(s: Scope): Promise<Locator> {
  await openIchMenu(s);
  const field = s.getByTestId('status-text');
  await expect(field).toBeVisible();
  return field;
}
/** Done with that field: the Ich menu is put away, so that the keys of the map act again. */
export async function leaveStatusField(s: Scope): Promise<void> {
  if (await s.getByTestId('ich-menu').isVisible()) await pageOf(s).keyboard.press('Escape');
  await expect(s.getByTestId('ich-menu')).toHaveCount(0);
}

// ---- messages -------------------------------------------------------------------------------------------------

export const toast = (s: Scope, text: string) => s.getByTestId('toast').filter({ hasText: text });
/** The button of a message that offers something: `undo`, `unlock`, `open`, … (`data-action`). */
export const toastAction = (s: Scope, action: string) => s.locator(`[data-testid="toast-action"][data-action="${action}"]`);
/**
 * A message with these words was said. One message is shown at a time, the newest, and the rest
 * is counted ("+2") and kept in the list of recent messages: where the one looked for is not the
 * one on screen, it is looked for in that list, opened the way a person does it, by the "+n".
 */
export async function expectToast(s: Scope, text: string, timeout = 10_000): Promise<void> {
  const wanted = toast(s, text);
  await expect(async () => {
    if (await wanted.isVisible()) return;
    const more = s.getByTestId('toast-more');
    expect(await more.isVisible(), `the message "${text}" is on screen, or others are waiting with it`).toBe(true);
    await more.click();
    const log = s.getByTestId('messages-log');
    await expect(log).toBeVisible({ timeout: 2000 });
    const there = await log.getByText(text).count();
    await dialog(s).getByTestId('dialog-done').click();
    expect(there, `the message "${text}" among the recent ones`).toBeGreaterThan(0);
  }).toPass({ timeout });
}

// ---- zoom ---------------------------------------------------------------------------------------------------------

/** The zoom control at the bottom right. Not there under 640 px: the map itself says the zoom at any width. */
export const zoomControl = (s: Scope) => s.getByTestId('zoom');
export const zoomButton = (s: Scope, which: 'in' | 'out' | 'fit') => s.getByTestId(`zoom-${which}`);
/** The zoom in per cent (the map says it as a factor, at any width), the lowest the office allows, and the point of the office in the middle of the view. */
export const zoomOf = async (s: Scope) => Math.round(Number(await map(s).getAttribute('data-zoom')) * 100);
export const zoomMin = async (s: Scope) => Number(await zoomControl(s).getAttribute('data-min'));
export const centerOf = (s: Scope) => zoomControl(s).getAttribute('data-center');
/** How the map is drawn: the authored `overview`, or `close`. */
export const lodOf = (s: Scope) => map(s).getAttribute('data-lod');
/** Shows the whole office: the overview. The button switches between it and where the person was, so it is pressed only when the overview is not on. */
export async function showWholeOffice(s: Scope): Promise<void> {
  if (await lodOf(s) === 'overview') return;
  if (await zoomControl(s).isVisible()) await zoomButton(s, 'fit').click();
  else await (await openMoreMenu(s)).getByTestId('more-overview').click();
  await expect(map(s)).toHaveAttribute('data-lod', 'overview');
}

// ---- the first visit ----------------------------------------------------------------------------------------------

/**
 * What comes up for someone who is in the office for the first time: the lights going on, then
 * the hints (`data-first` on the map says which). Where the map cannot be drawn, the hints alone
 * are the first visit.
 */
export const firstVisit = (s: Scope) => s.locator('[data-testid="map"][data-first="lights"], [data-testid="map"][data-first="hints"], [data-testid="hint"]');
export async function expectFirstVisit(s: Scope, timeout = 10_000): Promise<void> {
  await expect(firstVisit(s).first()).toBeAttached({ timeout });
}
/** Puts the first visit out of the way, as a person who has seen enough does: any input ends the lights, "Skip" on a hint ends the hints. */
export async function dismissFirstVisit(s: Scope): Promise<void> {
  await expect(async () => {
    const skip = s.getByTestId('hint-skip');
    if (await skip.isVisible()) await skip.click(); else await pageOf(s).keyboard.press('Escape');
    await expect(firstVisit(s)).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}
/**
 * Gets through the first visit with the keyboard alone. Nothing takes the focus: a key ends the
 * lights, and "Skip" on the hint is reached with Tab and pressed with Enter. (Escape is the
 * shorter way; first-visit.spec.ts looks at that.)
 */
export async function firstVisitByKeyboard(s: Scope): Promise<void> {
  const keyboard = pageOf(s).keyboard;
  await expectFirstVisit(s);
  await expect(async () => { await keyboard.press('Shift'); await expect(s.getByTestId('hint-skip')).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 15_000 });
  await tabTo(s, 'hint-skip', 80);
  await keyboard.press('Enter');
  await expect(firstVisit(s)).toHaveCount(0);
}

/**
 * The first visit does not come up. It starts in the moment the page knows who the person is and
 * that they have not seen it, which is also when the tools of the person appear. So: the tools are
 * there, the page has drawn twice since, and there is nothing of a first visit. No fixed time is
 * waited: one that comes would be up by then.
 */
export async function expectNoFirstVisit(s: Scope): Promise<void> {
  await expect(tool(s, 'busy')).toBeVisible();
  await s.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0)))));
  await expect(firstVisit(s)).toHaveCount(0);
}
/** Asks for the first visit once more, where the settings offer it. */
export async function replayFirstVisit(s: Scope): Promise<void> {
  await (await openSettings(s, 'help')).getByTestId('replay-tour').click();
  await expect(fullView(s)).toHaveCount(0);
  await expectFirstVisit(s);
}

// ---- themes ----------------------------------------------------------------------------------------------------------

export type Theme = 'light' | 'dark' | 'contrast';
/**
 * Names a theme on the root element the way the page itself does it (inside Teams: the theme Teams
 * asks for), or with `null` puts back what the page had chosen. What is drawn in the page follows
 * the attribute; the world on the map follows the page's own switch (themes.spec.ts goes that way).
 */
export async function forceTheme(s: Scope, theme: Theme | null): Promise<void> {
  await s.evaluate(wanted => {
    const root = document.documentElement, w = window as unknown as { __voThemeWas?: string | null };
    if (wanted) { if (w.__voThemeWas === undefined) w.__voThemeWas = root.dataset.theme ?? null; root.dataset.theme = wanted; return; }
    if (w.__voThemeWas === undefined) return;
    if (w.__voThemeWas === null) delete root.dataset.theme; else root.dataset.theme = w.__voThemeWas;
    delete w.__voThemeWas;
  }, theme);
}

// ---- being in the office ------------------------------------------------------------------------------------------

export async function expectInOffice(s: Scope, timeout = 10_000): Promise<void> {
  await expect(shell(s)).toBeVisible({ timeout });
  await expect(floorCanvas(s)).toBeVisible();
}

/** Leaves the conversation by its button. */
export async function leaveConversation(s: Scope): Promise<void> {
  await tool(s, 'leave').click();
}

/** A toggle shows that it is chosen with `aria-pressed`. */
export async function isChosen(button: Locator): Promise<boolean> {
  return button.evaluate(el => el.getAttribute('aria-pressed') === 'true');
}

/** Nothing on the page is wider than the window: no sideways scrolling, nothing cut off at the right. */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'pixels the page is wider than the window').toBeLessThanOrEqual(0);
}

/**
 * Escape leads back to the map: each press puts away what is on top (a card, a view of the pane that was
 * opened from another, the pane itself), and the last one leaves the focus on the map. Never more than three.
 */
export async function escapeToMap(s: Scope): Promise<void> {
  const focused = () => map(s).evaluate(el => el === document.activeElement);
  // Where nothing has the focus yet (a page that was only looked at), a person gets to the map with Tab or a click: Escape is for what is open.
  if (await s.evaluate(() => document.activeElement === document.body)) await map(s).focus();
  for (let i = 0; i < 3 && !await focused(); i++) { await pageOf(s).keyboard.press('Escape'); await pageOf(s).waitForTimeout(150); }
  await expect(map(s)).toBeFocused();
}

/**
 * A moment after a click with the mouse, as long as a hand needs for the next key. The page looks at a click once more a moment later
 * (whether it opened something, and whether the focus goes back to the map: input/controls.ts, `clicked`). A key that a test sends a few
 * thousandths of a second after the click arrives before that look, which no person manages, and the focus then lands where it would not.
 */
export async function afterClick(s: Scope): Promise<void> {
  await pageOf(s).waitForTimeout(150);
}
