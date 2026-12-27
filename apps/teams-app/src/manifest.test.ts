/** The app package for Teams: what the manifest says, in which languages, and that the texts fit what Teams accepts. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACTIVITY_TYPES, TEAMS_ENTITY_ID } from '../../server/src/notify.ts';
import { ACTIVITIES, ENTITY_ID, localization, packageTexts } from './manifest.ts';

const input = { publicUrl: 'https://office.example.com', clientId: '11111111-2222-3333-4444-555555555555' };
const files = packageTexts(input) as Record<string, any>;
const manifest = files['manifest.json'];

describe('the manifest of the Teams app', () => {
  it('is a version 1.19 manifest for one personal tab that signs in with the app registration', () => {
    expect(manifest).toMatchObject({
      $schema: 'https://developer.microsoft.com/json-schemas/teams/v1.19/MicrosoftTeams.schema.json', manifestVersion: '1.19', version: '1.4.1', id: input.clientId,
      developer: { websiteUrl: 'https://office.example.com', privacyUrl: 'https://office.example.com/privacy', termsOfUseUrl: 'https://office.example.com/terms' },
      icons: { color: 'color.png', outline: 'outline.png' },
      staticTabs: [{ entityId: 'office', contentUrl: 'https://office.example.com/?inTeams=1', websiteUrl: 'https://office.example.com', scopes: ['personal'] }],
      validDomains: ['office.example.com'],
      webApplicationInfo: { id: input.clientId, resource: `api://office.example.com/${input.clientId}` },
    });
    expect(Object.keys(files).sort()).toEqual(['de.json', 'en.json', 'manifest.json']);
  });

  it('declares the activity types the server sends, each with one parameter, the actor', () => {
    expect(manifest.activities.activityTypes.map((a: any) => a.type).sort()).toEqual(Object.values(ACTIVITY_TYPES).sort());
    for (const a of manifest.activities.activityTypes) {
      expect(a.description.length).toBeGreaterThan(0);
      expect(a.description.length).toBeLessThanOrEqual(128);
      expect(a.templateText.length).toBeLessThanOrEqual(128);
      expect(a.templateText.match(/\{[^}]*\}/g)).toEqual(['{actor}']);
    }
    // The tab a notification leads into is the one the manifest has.
    expect(ENTITY_ID).toBe(TEAMS_ENTITY_ID);
    expect(manifest.staticTabs[0].entityId).toBe(TEAMS_ENTITY_ID);
  });

  it('comes in English and German: the same keys in both files, English also in the manifest itself', () => {
    expect(manifest.localizationInfo).toEqual({ defaultLanguageTag: 'en', defaultLanguageFile: 'en.json', additionalLanguages: [{ languageTag: 'de', file: 'de.json' }] });
    const en = files['en.json'], de = files['de.json'];
    expect(Object.keys(de)).toEqual(Object.keys(en));
    expect(Object.keys(en)).toEqual([
      '$schema', 'name.short', 'name.full', 'description.short', 'description.full', 'staticTabs[0].name',
      ...ACTIVITIES.flatMap((_a, i) => [`activities.activityTypes[${i}].description`, `activities.activityTypes[${i}].templateText`]),
    ]);
    expect(en.$schema).toBe('https://developer.microsoft.com/json-schemas/teams/v1.19/MicrosoftTeams.Localization.schema.json');
    // Every key names something the manifest has, with the English text.
    const at = (path: string) => path.split(/[.[\]]+/).filter(Boolean).reduce((o: any, k) => o?.[k], manifest);
    for (const [key, text] of Object.entries(en)) if (key !== '$schema') expect(at(key), key).toBe(text);
    // German is a translation, not a copy, and keeps the parameter. Only the product's own name, Hallway, is the same in both.
    for (const key of Object.keys(en)) if (key !== '$schema' && key !== 'name.short') expect(de[key], key).not.toBe(en[key]);
    expect(de['name.short']).toBe('Hallway');
    expect(de['name.full']).toBe('Hallway – Virtuelles Büro');
    expect(en['name.short']).toBe('Hallway');
    expect(en['name.full']).toBe('Hallway – Virtual office');
    expect(manifest.name).toEqual({ short: 'Hallway', full: 'Hallway – Virtual office' });
    for (let i = 0; i < ACTIVITIES.length; i++) expect(de[`activities.activityTypes[${i}].templateText`]).toContain('{actor}');
  });

  it('keeps every text within what Teams takes, in both languages', () => {
    for (const language of ['en', 'de'] as const) {
      const t = localization(language);
      expect(t['name.short'].length).toBeLessThanOrEqual(30);
      expect(t['name.full'].length).toBeLessThanOrEqual(100);
      expect(t['description.short'].length).toBeLessThanOrEqual(80);
      expect(t['description.full'].length).toBeLessThanOrEqual(4000);
      expect(t['staticTabs[0].name'].length).toBeLessThanOrEqual(128);
      expect(t['description.short']).not.toBe(t['description.full']);
      for (const [key, text] of Object.entries(t)) if (key.endsWith('templateText') || key.endsWith('.description')) expect(text.length, key).toBeLessThanOrEqual(128);
    }
  });

  it('takes the name an operator chose in every language, and cuts it to what fits', () => {
    const named = packageTexts({ ...input, name: 'Acme office', company: 'Acme GmbH', version: '2.3.4' }) as Record<string, any>;
    expect(named['manifest.json']).toMatchObject({ version: '2.3.4', name: { short: 'Acme office', full: 'Acme office' }, developer: { name: 'Acme GmbH' } });
    expect(named['de.json']['name.short']).toBe('Acme office');
    expect(localization('en', 'x'.repeat(50))['name.short']).toHaveLength(30);
    expect(manifest.developer.name).toBe('Hallway');
  });
});

describe('pnpm teams:package', () => {
  const build = (env: Record<string, string>) => {
    const out = mkdtempSync(join(tmpdir(), 'vo-teams-app-'));
    // The script itself, without the .env file `pnpm teams:package` reads: what it needs is given here.
    const r = spawnSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./build.ts', import.meta.url))], {
      encoding: 'utf8', env: { PATH: process.env.PATH ?? '', TEAMS_APP_OUT: out, ...env },
    });
    return { out, status: r.status, text: r.stdout + r.stderr };
  };

  it('writes a zip with the manifest, both languages and the two icons', () => {
    const r = build({ PUBLIC_URL: 'https://office.example.com/', ENTRA_CLIENT_ID: input.clientId });
    expect(r.status, r.text).toBe(0);
    const listed = spawnSync('unzip', ['-Z1', join(r.out, 'hallway-teams.zip')], { encoding: 'utf8' });
    expect(listed.stdout.trim().split('\n').sort()).toEqual(['color.png', 'de.json', 'en.json', 'manifest.json', 'outline.png']);
    expect(JSON.parse(readFileSync(join(r.out, 'manifest.json'), 'utf8'))).toEqual(manifest);
    expect(JSON.parse(readFileSync(join(r.out, 'de.json'), 'utf8'))).toEqual(files['de.json']);
    // The icons are the logo from assets/, PNG files of the sizes Teams asks for.
    for (const [name, size] of [['color.png', 192], ['outline.png', 32]] as const) {
      const png = readFileSync(join(r.out, name));
      expect(png.equals(readFileSync(new URL(`../assets/${name}`, import.meta.url))), name).toBe(true);
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    }
  });

  it('refuses to build without an https address or the application id', () => {
    expect(build({ PUBLIC_URL: 'http://office.example.com', ENTRA_CLIENT_ID: input.clientId })).toMatchObject({ status: 1, text: expect.stringMatching(/PUBLIC_URL must be the https address/) });
    expect(build({ PUBLIC_URL: 'https://office.example.com' })).toMatchObject({ status: 1, text: expect.stringMatching(/ENTRA_CLIENT_ID is not set/) });
  });
});
