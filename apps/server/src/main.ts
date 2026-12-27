import { loadConfig, startErrors, startWarnings } from './config.ts';
import { createApp } from './app.ts';

const config = loadConfig();
// What would make the office unusable or unsafe for everyone is said before anything is opened.
const errors = startErrors(config);
if (errors.length) {
  // One message with everything in it: whoever reads it fixes all of it before the next attempt.
  console.error(`\n  NOT STARTING. ${errors.length === 1 ? 'One setting has' : `${errors.length} settings have`} to be fixed first:\n${errors.map((text, i) => `\n  ${i + 1}. ${text}`).join('\n')}\n`);
  process.exit(1);
}
const server = await createApp(config);
const port = await server.listen();
console.log(`Hallway server on http://${config.host}:${port}`);
console.log(`  sign-in: ${config.entra ? 'Microsoft Entra ID' : 'not configured'}${config.devLogin ? ' + development login' : ''}`);
console.log(`  calls:   ${config.teams ? `Teams meetings${config.meetingEvents ? ', with who is inside them (TEAMS_MEETING_EVENTS=1)' : ''}` : 'none: Teams meetings need the Microsoft sign-in settings'}`);
if (config.notifications) console.log('  Teams:   activity notifications for a knock, a wave and a waiting guest (TEAMS_NOTIFICATIONS=1)');
console.log(`  backup:  ${config.backup ? `once a day into ${config.backup.dir}, the newest ${config.backup.keep} kept` : 'none by the server itself (BACKUP_DIR is not set)'}`);
// Whose address counts decides the limits per address and what the log says. An operator checks it
// once after the first deployment: sign in, and compare "ip" in the sign-in line of the log.
console.log(`  proxies: ${config.trustProxy === 0 ? 'none trusted, the address of the connection counts (TRUST_PROXY=0)' : `${config.trustProxy} trusted, the client is read from X-Forwarded-For (TRUST_PROXY=${config.trustProxy})`}`);
server.app.log.info({ trustProxy: config.trustProxy, teamsApp: config.teamsApp }, 'started');
for (const text of startWarnings(config)) {
  console.warn(`\n  WARNING: ${text}\n`);
  server.app.log.warn(text);
}

let closing = false;
/** Closes what is open and ends the process. Something that hangs while closing does not keep it alive. */
async function shutdown(code: number): Promise<void> {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(code), 5000).unref();
  try { await server.close(); } catch (err) { console.error('error while closing', err); }
  process.exit(code);
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void shutdown(0));

// An error nobody caught leaves the process in a state nobody planned for: timers stopped halfway,
// a database statement that failed in the middle of a tick. It is written down and the process
// ends with an error, so that whatever runs it (Docker, Railway) starts a fresh one. The members'
// pages reconnect by themselves.
for (const event of ['uncaughtException', 'unhandledRejection'] as const) {
  process.on(event, (err: unknown) => {
    const error = err instanceof Error ? err : new Error(String(err));
    console.error(`fatal: ${event}`, error);
    server.app.log.fatal({ event, err: error.message, stack: error.stack }, 'fatal error, shutting down');
    void shutdown(1);
  });
}
