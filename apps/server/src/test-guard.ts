/**
 * Runs in every test file (vitest.config.ts, `setupFiles`). main.ts ends the process for an error
 * nobody caught and for a promise that rejected with nobody listening. A test that causes either
 * has found a way to take the office down, even when everything it looked at was right. So both
 * are collected here and fail the test they happened in, or the file when they come after its
 * last test (a timer that fires once the server is closed).
 */
import { afterAll, afterEach } from 'vitest';

const caught: string[] = [];
const note = (kind: string) => (err: unknown) => { caught.push(`${kind}: ${err instanceof Error ? err.stack ?? err.message : String(err)}`); };
const uncaught = note('uncaughtException'), unhandled = note('unhandledRejection');
process.on('uncaughtException', uncaught);
process.on('unhandledRejection', unhandled);

/** What was caught since the last look, and forgets it. For a test that provokes one on purpose. */
export function takeFatalErrors(): string[] { return caught.splice(0); }

/**
 * Refusals a test server sent as JSON without a `code` (testkit.ts collects them, here they fail
 * the test). Shared through `globalThis`, so that this file does not load the server for test
 * files that have nothing to do with it.
 */
const uncoded = (): string[] => ((globalThis as any).__voUncodedAnswers ??= []);

const check = () => {
  const found = takeFatalErrors();
  if (found.length) throw new Error(`the process would have ended (main.ts treats these as fatal):\n${found.join('\n')}`);
  const answers = uncoded().splice(0);
  if (answers.length) throw new Error(`every refusal carries a code the page chooses its words by, these did not:\n${[...new Set(answers)].join('\n')}`);
};
afterEach(check);
afterAll(async () => {
  // One turn of the timers, so that what a closing server left behind has had its chance to fail.
  await new Promise(resolve => setTimeout(resolve, 20));
  check();
  process.off('uncaughtException', uncaught);
  process.off('unhandledRejection', unhandled);
});
