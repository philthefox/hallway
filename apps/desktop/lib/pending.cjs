/**
 * The sign-in under way: the PKCE secret (RFC 7636 / RFC 8252) this app started it with, for which
 * office, until when. Kept in memory, and written to the user data folder (readable by this user
 * only) so that a sign-in finishes even when the app was quit, or crashed, while the browser was
 * open: the link back then starts the app anew. Used once, and void after ten minutes (the flow
 * cookie of the office lives as long; its one-time code two minutes).
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const TTL_MS = 10 * 60 * 1000;

function createPending(dir, { now = () => Date.now() } = {}) {
  const file = path.join(dir, 'signin-pending.json');
  let held = null;

  const forget = () => { held = null; try { fs.rmSync(file, { force: true }); } catch { /* gone already */ } };
  const load = () => {
    if (held) return held;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (typeof saved?.verifier === 'string' && typeof saved.base === 'string' && typeof saved.expires === 'number') held = saved;
    } catch { /* none */ }
    return held;
  };

  return {
    /** A new secret for a sign-in at `base`. Returns the challenge to send (S256). */
    start(base) {
      const verifier = crypto.randomBytes(32).toString('base64url');
      held = { verifier, base, expires: now() + TTL_MS };
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(held), { mode: 0o600 });
      } catch { /* memory is enough while the app runs */ }
      return crypto.createHash('sha256').update(verifier).digest('base64url');
    },
    /**
     * The secret for a link that came back, once. Null when no sign-in is under way, it ran out,
     * or it was started for another office than the one the app shows now.
     */
    take(base) {
      const entry = load();
      forget();
      if (!entry || entry.expires < now() || entry.base !== base) return null;
      return entry.verifier;
    },
    /** Whether a sign-in is under way (for messages only). */
    waiting: () => { const e = load(); return !!e && e.expires >= now(); },
    forget,
  };
}

module.exports = { createPending, TTL_MS };
