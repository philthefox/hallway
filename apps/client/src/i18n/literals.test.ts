import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Nothing a person can read or hear may be written into a component: every sentence goes through
 * `t()` and the catalogues, or it stays English for a German reader. This reads the components
 * under ui/ the way the compiler does and reports text that looks like words for a person.
 *
 * Reported: text between tags, and quoted text that reads like words (it starts with a capital
 * letter, or has a space between words). Not reported: what is plainly for the machine, namely
 * imports, class names and the other attributes below, keys handed to `t()`, things compared with
 * (`e.key === 'Enter'`), names of properties, and types. What is left and is right goes on the
 * list below, with the reason.
 */
const ALLOWED: Record<string, string> = {
  // 'Text as it stands in the component': 'why a person never reads it, or why it is the same in every language',
};
/** Attributes that never hold words for a person. */
const MACHINE_ATTRIBUTES = /^(className|class|key|id|htmlFor|type|role|href|target|rel|name|value|lang|autoComplete|viewBox|d|fill|stroke|strokeLinecap|strokeLinejoin|strokeWidth|width|height|x|y|cx|cy|r|rx|style|tabIndex|maxLength|scope|dateTime|data-[\w-]+|aria-(hidden|haspopup|live|atomic|modal|pressed|expanded|labelledby|describedby|controls|current))$/;
/** Functions whose words are for the machine: addresses, actions of the office, things to look up on the page. */
const MACHINE_CALLS = /^(t|say|sayNow|translate|isKey|act|api|querySelector|querySelectorAll|matchMedia|addEventListener|removeEventListener|getItem|setItem|removeItem|includes|startsWith|test|getContext|createElement|setAttribute|toISOString|focus)$/;

/** Functions that say a sentence of the catalogue: the key first (after the language, for `translate`), then what is filled in. */
const SAYING = /^(t|say|sayNow|translate)$/;

/**
 * Lists whose words are names for the machine first: the English names of the parts of a figure.
 * The page says them through i18n/names.ts, which has the German for each (catalogue.test.ts holds it complete).
 */
const NAME_LISTS = /^(HAIR_NAMES|TOP_NAMES|BOTTOM_NAMES|HAT_NAMES|GLASSES_NAMES|BEARD_NAMES)$/;
/** What a file under render/ writes on the map with. */
const DRAWS = /^(Text|BitmapText|HTMLText)$/;
/** In a text with something filled in, one word is enough: `${name} (you)`, `${n} people`. Only asked where text is drawn. */
const wordInTemplate = (parts: string[]): boolean => parts.some(part => /(^|[\s(„“"'·])\p{L}{2,}([)”"'.,!?:]*)(\s|$)/u.test(part) && !/[/|=_<>{}#]/.test(part));

const wordy = (text: string): boolean => /\p{L}{2,}/u.test(text) && (/\p{L}\s+\p{L}/u.test(text) || /^\p{Lu}\p{Ll}/u.test(text.trim()));

export function visibleLiterals(file: string, code: string, drawn = !file.endsWith('.tsx')): string[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const at = (node: ts.Node) => `${file.split('/').pop()}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const report = (node: ts.Node, text: string) => { const clean = text.trim(); if (!(clean in ALLOWED)) found.push(`${at(node)} ${JSON.stringify(clean)}`); };

  /** Whether a quoted text stands where only the machine reads it. */
  function machine(node: ts.Node): boolean {
    for (let n: ts.Node = node, p = node.parent; p; n = p, p = p.parent) {
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && NAME_LISTS.test(p.name.text)) return true;
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isTypeNode(p) || ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p)) return true;
      if (ts.isJsxAttribute(p)) return MACHINE_ATTRIBUTES.test(p.name.getText());
      if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(p.operatorToken.kind)) return true;
      if (ts.isCaseClause(p) && p.expression === n) return true;
      if ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p)) && p.name === n) return true;
      if (ts.isElementAccessExpression(p) && p.argumentExpression === n) return true;
      if (ts.isCallExpression(p) && p.arguments.includes(n as ts.Expression)) {
        const callee = ts.isPropertyAccessExpression(p.expression) ? p.expression.name.text : ts.isIdentifier(p.expression) ? p.expression.text : '';
        // Of a sentence asked for, only its key is for the machine. What is filled into it is read by
        // the person: `t('x', { name: 'Someone' })` says "Someone" in English to a German reader.
        if (SAYING.test(callee) && p.arguments.indexOf(n as ts.Expression) > (callee === 'translate' ? 1 : 0)) return false;
        return MACHINE_CALLS.test(callee);
      }
      if (ts.isNewExpression(p) || ts.isJsxExpression(p) || ts.isBlock(p) || ts.isArrowFunction(p)) {
        // A regular expression or an error is for the machine. A plain expression in the page decides nothing: look no further up, unless it sits in an attribute.
        if (ts.isNewExpression(p)) return !DRAWS.test(p.expression.getText());
        if (ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) continue;
        return false;
      }
    }
    return false;
  }

  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) { if (/\p{L}{2,}/u.test(node.text)) report(node, node.text); }
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) { if (wordy(node.text) && !machine(node)) report(node, node.text); }
    else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map(s => s.literal.text)], text = parts.join(' ');
      if ((wordy(text) || (drawn && wordInTemplate(parts))) && !machine(node)) report(node, text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('the scan for text that does not go through t()', () => {
  it('finds text between tags, in attributes a person reads, and in what a component returns', () => {
    const code = `
      import { useUi } from '../store.ts';
      const LABEL: Record<string, string> = { active: 'Available now' };
      export function X({ on }: { on: boolean }) {
        return <div className="row on" title="Round trip" aria-label={on ? 'Do not disturb' : t('status.active')} data-testid="x">
          Hello there <b>{on ? 'Yes' : t('common.done')}</b>
          <input placeholder="Your name" type="search" />{\`\${n} people are here\`}
        </div>;
      }`;
    const found = visibleLiterals('X.tsx', code).join('\n');
    for (const text of ['Available now', 'Round trip', 'Do not disturb', 'Hello there', '"Yes"', 'Your name', 'people are here']) expect(found).toContain(text);
    expect(found).not.toContain('row on');
    expect(found).not.toContain('status.active');
    expect(found).not.toContain('store.ts');
    expect(found).not.toContain('search');
  });
  it('leaves alone what is for the machine', () => {
    const code = `
      const dir = e.key === 'Enter' ? 1 : 0;
      switch (e.key) { case 'Escape': break; }
      office.act('social.wave', { memberId });
      const el = document.querySelector('.conversation button');
      type T = 'Connect' | 'Connect Microsoft Teams';
      export const X = () => <svg viewBox="0 0 24 24"><path d="M3 4 L5 6" /></svg>;`;
    expect(visibleLiterals('X.tsx', code)).toEqual([]);
  });
  it('finds words filled into a sentence, and leaves its key and what comes from the catalogue alone', () => {
    const code = `
      const a = t('audit.line', { actor: line.actor ?? 'Someone', target: t('audit.someoneTarget') });
      const b = say('book.done', { room: on ? 'The big room' : room.name, time });
      const c = translate('de', 'talk.count', { count: 2, unit: \`\${n} people here\` });
      const d = sayNow('common.code', { text: sayNow('manage.error.generic'), code: 'not_saved' });`;
    const found = visibleLiterals('x.ts', code).join('\n');
    for (const text of ['Someone', 'The big room', 'people here']) expect(found).toContain(text);
    for (const text of ['audit.line', 'audit.someoneTarget', 'book.done', 'talk.count', 'common.code', 'manage.error.generic', 'not_saved']) expect(found).not.toContain(text);
  });
  it('finds words drawn on the map, and leaves fonts, colours and keys alone', () => {
    const code = `
      const text = new Text({ text: 'Meeting room', style: { fontFamily: 'system-ui, sans-serif', fontSize: 11, fontWeight: '600', fill: PALETTE.ink } });
      r.text.text = n ? \`\${r.area.name} · \${n} people\` : r.area.name;
      label.text = self ? \`\${name} (you)\` : name;
      const title = t('places.room.count', { count: n });
      const key = \`\${text}|\${m.status}|\${self}\`;
      canvas.style.touchAction = 'none';`;
    const found = visibleLiterals('stage.ts', code).join('\n');
    for (const text of ['Meeting room', 'people', '(you)']) expect(found).toContain(text);
    for (const text of ['system-ui', '600', 'places.room.count', 'none']) expect(found).not.toContain(text);
    expect(found.split('\n')).toHaveLength(3);
  });
});

describe('components under ui/', () => {
  const dir = fileURLToPath(new URL('../ui', import.meta.url));
  // Every folder under ui/: the parts of the page live in folders of their own (ui/dock, ui/pane, …).
  const files = (readdirSync(dir, { recursive: true }) as string[]).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.tsx')).sort();
  it('are all read', () => {
    expect(files.length).toBeGreaterThan(8);
    expect(files).toEqual(expect.arrayContaining(['App.tsx', 'shell/Shell.tsx', 'kit/Button.tsx', 'dock/index.tsx', 'pane/index.tsx', 'settings/index.tsx', 'states/SignIn.tsx', 'hints/index.tsx']));
  });
  it.each(files)('%s says nothing that does not go through t()', file => {
    expect(visibleLiterals(file, readFileSync(`${dir}/${file}`, 'utf8'))).toEqual([]);
  });
});

describe('what draws text on the map, under render/', () => {
  const dir = fileURLToPath(new URL('../render', import.meta.url));
  const files = (readdirSync(dir, { recursive: true }) as string[]).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts')).sort();
  it('is all read', () => { expect(files).toEqual(expect.arrayContaining(['stage.ts', 'roomLabel.ts', 'labels.ts', 'art.ts'])); });
  it.each(files)('%s draws no words that do not go through t()', file => {
    expect(visibleLiterals(file, readFileSync(`${dir}/${file}`, 'utf8'))).toEqual([]);
  });
});
