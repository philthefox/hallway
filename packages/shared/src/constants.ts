/** Raised whenever records or events change shape. A page that says another number is told to reload. */
export const PROTOCOL_VERSION = 8;
export const TILE = 32;
/** The shortest meeting a room is booked for, in minutes: the office refuses a shorter one (`too_short`), and the form says so before it asks. */
export const BOOKING_MIN_MINUTES = 5;
export const STEP_MS = 140;
export const RUN_STEP_MS = 70;
export const TURN_TAP_MS = 90;
export const SETTLE_MS = 300;
/** How long a figure stands still on a chair before it sits down by itself: longer than a step, so a walk across a chair does not sit, even with a slow connection. */
export const SIT_DWELL_MS = 500;
/** The times "Bin konzentriert" can be set for, in minutes. Without one it holds until the member ends it. */
export const FOCUS_MINUTES = [30, 60, 90] as const;
/** How long a request to talk to someone focused waits before the same person may ask again by walking up, ms. */
export const FOCUS_ASK_GAP_MS = 60_000;
/** How long "Annehmen" of such a request lets the two talk before they stand together, ms: once together, they stay so. */
export const FOCUS_ADMIT_MS = 120_000;
export const FLUSH_MS = 50;
export const PING_MS = 5000;
export const TIMEOUT_MS = 15000;
export const HELLO_TIMEOUT_MS = 5000;
export const RECONNECT = { startMs: 500, factor: 1.5, capMs: 30000, jitter: 0.2 };
export const PERSIST_POSITION_MS = 2000;
export const OFFLINE_GRACE_MS = 10000;
export const DESK_RETURN_MS = 10 * 60 * 1000;
/** Step budget in tokens. A running step costs 1, a walking step 2. */
export const STEP_BUCKET = { capacity: 8, refillMs: RUN_STEP_MS, walkCost: 2, runCost: 1 };
export const ACTION_BUCKET = { capacity: 20, refillMs: 100 };
export const PATH_MAX_NODES = 10000;
export const FOLLOW_MAX_TILES = 12;
export const SESSION_DAYS = 7;
export const SOCKET_TOKEN_MS = 60000;
export const IDLE_MINUTES = 5;
