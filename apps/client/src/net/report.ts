/**
 * Telling the office that the page broke: what the error said and where it came from in the code,
 * and which build of the page it was. Nothing about the person: no address of the page (a link
 * may carry an invitation or a place), no name, nothing typed. The office writes one line into its
 * server log and keeps nothing else (`POST /api/client-error`). A page that fails in a loop says
 * so a few times and then stays quiet. Nothing here touches the page, so it runs in a test.
 */
export type ReportKind = 'render' | 'error' | 'rejection';
export interface ErrorReport { kind: ReportKind; message: string; stack: string; build: string }

/** At most this many reports from one page load. */
export const MAX_REPORTS = 3;
const MESSAGE_MAX = 300, STACK_LINES = 6, STACK_MAX = 1200;

/**
 * A text without what could say who or where: an address keeps the name of its file only (no
 * site, no path, nothing after "?" or "#"), and anything that looks like a mail address goes.
 */
export function scrub(text: string): string {
  return text
    .replace(/\b(?:https?|wss?|file|blob):\/\/[^\s)'"]+/gi, url => {
      const path = url.replace(/^[a-z]+:\/\/[^/]*/i, '').replace(/[?#].*$/, '');
      const file = path.split('/').filter(Boolean).pop() ?? '';
      // The line and column a stack names behind the file stay: they are what the report is for.
      const where = /(:\d+){1,2}$/.exec(url)?.[0] ?? '';
      return file ? file.replace(/(:\d+){1,2}$/, '') + where : '(link)';
    })
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '(address)');
}

/** The build of the page, from the name of the script it runs as ("index-3f9a1c.js" gives "3f9a1c"). */
export function buildOf(scriptUrl: string): string {
  const file = scriptUrl.replace(/[?#].*$/, '').split('/').pop() ?? '';
  const hash = /-([\w-]{6,})\.[cm]?js$/.exec(file)?.[1];
  return (hash ?? (file.endsWith('.ts') || file.endsWith('.tsx') ? 'dev' : '')).slice(0, 40);
}

/** What is sent about an error: its message and the top of its stack, both without links. */
export function reportOf(kind: ReportKind, err: unknown, build: string): ErrorReport {
  const e = err as { name?: unknown; message?: unknown; stack?: unknown } | null;
  const name = typeof e?.name === 'string' && e.name !== 'Error' ? `${e.name}: ` : '';
  const said = typeof e?.message === 'string' && e.message ? e.message : typeof err === 'string' ? err : 'unknown error';
  const stack = typeof e?.stack === 'string' ? e.stack.split('\n').map(l => l.trim()).filter(Boolean).slice(0, STACK_LINES).join('\n') : '';
  return { kind, message: scrub(name + said).slice(0, MESSAGE_MAX), stack: scrub(stack).slice(0, STACK_MAX), build };
}

/**
 * The reporter of one page load: the same error is said once, and no more than a few in all.
 * Says whether it sent. `send` never has to answer: a report that does not arrive is lost.
 */
export function createReporter(send: (report: ErrorReport) => void, build: string, max = MAX_REPORTS): (kind: ReportKind, err: unknown) => boolean {
  const said = new Set<string>();
  return (kind, err) => {
    const report = reportOf(kind, err, build);
    const key = `${report.message}\n${report.stack.split('\n')[1] ?? ''}`;
    if (said.has(key) || said.size >= max) return false;
    said.add(key);
    try { send(report); } catch { /* the report is lost */ }
    return true;
  };
}
