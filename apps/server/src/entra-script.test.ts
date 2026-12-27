/**
 * deploy/teams-app-entra.sh against a stand-in for the Azure CLI: a small program named `az` on the
 * PATH that serves a registration from a file, applies what is PATCHed the way Microsoft Graph does
 * (a list that is sent replaces the list), and writes down every call. Nothing here reaches Microsoft.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TEAMS_CLIENTS } from './config.ts';

const SCRIPT = fileURLToPath(new URL('../../../deploy/teams-app-entra.sh', import.meta.url));
const APP_ID = '0a1b2c3d-1111-2222-3333-444455556666';
const OTHER_CLIENT = '99999999-aaaa-bbbb-cccc-000000000001';
const OTHER_SCOPE = { id: '11111111-0000-0000-0000-000000000001', value: 'Reports.Read', type: 'User', isEnabled: true, adminConsentDisplayName: 'Read reports', adminConsentDescription: 'Reads reports.', userConsentDisplayName: 'Read reports', userConsentDescription: 'Reads your reports.' };

const FAKE_AZ = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = process.env.FAKE_AZ_STATE;
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
state.calls.push(args);
const value = name => args[args.indexOf(name) + 1];
if (args[0] === 'ad' && args[1] === 'app' && args[2] === 'show') {
  if (value('--id') !== state.app.appId) { fs.writeFileSync(file, JSON.stringify(state)); console.error('not found'); process.exit(3); }
  process.stdout.write(JSON.stringify(state.app));
} else if (args[0] === 'rest' && value('--method') === 'PATCH') {
  if (!value('--url').endsWith('/applications/' + state.app.id)) { console.error('wrong object'); process.exit(4); }
  const body = JSON.parse(value('--body'));
  for (const [k, v] of Object.entries(body)) {
    // Graph merges the properties of web and api, and replaces every list as a whole.
    if (k === 'web' || k === 'api') state.app[k] = { ...state.app[k], ...v }; else state.app[k] = v;
  }
} else { console.error('unexpected call'); process.exit(5); }
fs.writeFileSync(file, JSON.stringify(state));
`;

function tenant(app: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vo-az-'));
  const stateFile = join(dir, 'state.json');
  writeFileSync(join(dir, 'az'), FAKE_AZ);
  chmodSync(join(dir, 'az'), 0o755);
  writeFileSync(stateFile, JSON.stringify({ calls: [], app: { id: 'object-id-1', appId: APP_ID, displayName: 'Office', identifierUris: [], web: { redirectUris: [] }, api: { requestedAccessTokenVersion: null, oauth2PermissionScopes: [], preAuthorizedApplications: [] }, ...app } }));
  const read = () => JSON.parse(readFileSync(stateFile, 'utf8')) as { calls: string[][]; app: any };
  const run = (args: string[], input = '', clientId = APP_ID) => {
    const r = spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8', input, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_AZ_STATE: stateFile, ENTRA_CLIENT_ID: clientId } });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  const patches = () => read().calls.filter(c => c[0] === 'rest');
  return { run, read, patches };
}

describe('the script for the Teams app registration', () => {
  it('prepares a fresh registration, and a second run changes nothing', () => {
    const t = tenant();
    const first = t.run(['-y', 'office.example.com']);
    expect(first.status, first.out).toBe(0);
    const app = t.read().app;
    expect(app.web.redirectUris).toEqual(['https://office.example.com/api/auth/callback', 'https://office.example.com/api/teams/callback']);
    expect(app.identifierUris).toEqual([`api://office.example.com/${APP_ID}`]);
    expect(app.api.requestedAccessTokenVersion).toBe(2);
    expect(app.api.oauth2PermissionScopes).toEqual([expect.objectContaining({ value: 'access_as_user', type: 'Admin', isEnabled: true })]);
    const scopeId = app.api.oauth2PermissionScopes[0].id;
    // Exactly the Teams clients the server takes tokens from.
    expect(app.api.preAuthorizedApplications).toEqual(TEAMS_CLIENTS.map(c => ({ appId: c.id, delegatedPermissionIds: [scopeId] })));
    // The claim that tells members from guests, in the ID token and in the access token Teams hands over.
    expect(app.optionalClaims).toEqual({ idToken: [{ name: 'acct', essential: false, additionalProperties: [] }], accessToken: [{ name: 'acct', essential: false, additionalProperties: [] }], saml2Token: [] });
    expect(first.out).toMatch(/add the optional claim acct to ID tokens/);
    expect(first.out).toMatch(/add the optional claim acct to access tokens/);
    expect(first.out).toMatch(/Tokens that Teams was given before this run .* are refused by the server until they run out/);
    // The scope is written before a client is authorised for it.
    expect(t.patches()).toHaveLength(2);
    expect(JSON.parse(t.patches()[0][t.patches()[0].indexOf('--body') + 1]).api.preAuthorizedApplications).toBeUndefined();

    const again = t.run(['-y', 'office.example.com']);
    expect(again.status, again.out).toBe(0);
    expect(again.out).toContain('Nothing to change');
    expect(t.patches()).toHaveLength(2);
    expect(t.read().app).toEqual(app);
  });

  it('keeps the identifier URIs, scopes, pre-authorised applications and redirect addresses that are there', () => {
    const t = tenant({
      identifierUris: ['api://old.example.com/' + APP_ID, 'https://contoso.example/office'],
      web: { redirectUris: ['http://localhost:5173/api/auth/callback', 'https://office.example.com/api/auth/callback'], logoutUrl: 'https://office.example.com/bye' },
      api: {
        requestedAccessTokenVersion: 2, knownClientApplications: ['kc-1'],
        oauth2PermissionScopes: [OTHER_SCOPE],
        preAuthorizedApplications: [
          { appId: OTHER_CLIENT, delegatedPermissionIds: [OTHER_SCOPE.id] },
          { appId: TEAMS_CLIENTS[0].id, delegatedPermissionIds: [OTHER_SCOPE.id] },
        ],
      },
    });
    const r = t.run(['-y', 'office.example.com']);
    expect(r.status, r.out).toBe(0);
    const app = t.read().app;
    expect(app.identifierUris).toEqual(['api://old.example.com/' + APP_ID, 'https://contoso.example/office', `api://office.example.com/${APP_ID}`]);
    expect(app.web).toEqual({ redirectUris: ['http://localhost:5173/api/auth/callback', 'https://office.example.com/api/auth/callback', 'https://office.example.com/api/teams/callback'], logoutUrl: 'https://office.example.com/bye' });
    expect(app.api.knownClientApplications).toEqual(['kc-1']);
    expect(app.api.oauth2PermissionScopes[0]).toEqual(OTHER_SCOPE);
    expect(app.api.oauth2PermissionScopes).toHaveLength(2);
    const scopeId = app.api.oauth2PermissionScopes[1].id;
    expect(app.api.preAuthorizedApplications).toEqual([
      { appId: OTHER_CLIENT, delegatedPermissionIds: [OTHER_SCOPE.id] },
      { appId: TEAMS_CLIENTS[0].id, delegatedPermissionIds: [OTHER_SCOPE.id, scopeId] },
      ...TEAMS_CLIENTS.slice(1).map(c => ({ appId: c.id, delegatedPermissionIds: [scopeId] })),
    ]);
    // The token version was 2 already: not mentioned, not sent.
    expect(r.out).not.toMatch(/version 2/);
    for (const p of t.patches()) expect(p[p.indexOf('--body') + 1]).not.toContain('requestedAccessTokenVersion');
    const n = t.patches().length;
    expect(t.run(['-y', 'office.example.com']).out).toContain('Nothing to change');
    expect(t.patches()).toHaveLength(n);
  });

  it('says that it changes the token version and an existing scope, and leaves the version when told to', () => {
    const userScope = { id: '22222222-0000-0000-0000-000000000002', value: 'access_as_user', type: 'User', isEnabled: true, adminConsentDisplayName: 'x', adminConsentDescription: 'x', userConsentDisplayName: 'x', userConsentDescription: 'x' };
    const t = tenant({ api: { requestedAccessTokenVersion: null, oauth2PermissionScopes: [userScope], preAuthorizedApplications: [] } });
    const kept = t.run(['-y', '--keep-token-version', 'office.example.com']);
    expect(kept.status, kept.out).toBe(0);
    expect(kept.out).toMatch(/CHANGE the existing scope access_as_user from "User" consent to "Admin" consent/);
    expect(kept.out).not.toMatch(/switch access tokens/);
    expect(t.read().app.api.requestedAccessTokenVersion).toBeNull();
    // The scope keeps its id, so what was granted for it before still refers to it.
    expect(t.read().app.api.oauth2PermissionScopes).toEqual([{ ...userScope, type: 'Admin' }]);
    const flipped = t.run(['-y', 'office.example.com']);
    expect(flipped.out).toMatch(/switch access tokens for this registration's API from version 1 \(not set\) to version 2/);
    expect(flipped.out).toMatch(/--keep-token-version/);
    expect(t.read().app.api.requestedAccessTokenVersion).toBe(2);
  });

  it('adds the acct claim where it is missing and keeps the optional claims that are there', () => {
    const upn = { name: 'upn', source: null, essential: false, additionalProperties: ['include_externally_authenticated_upn'] };
    const groups = { name: 'groups', source: null, essential: false, additionalProperties: [] };
    // As a registration is after the README of the first version: the claim in the ID token only.
    const t = tenant({ optionalClaims: { idToken: [upn, { name: 'acct', source: null, essential: false, additionalProperties: [] }], accessToken: [groups], saml2Token: [groups] } });
    const plan = t.run(['office.example.com'], 'n\n');
    expect(plan.out).toMatch(/add the optional claim acct to access tokens \(keeping 1 other claim\)/);
    expect(plan.out).not.toMatch(/acct to ID tokens/);
    expect(t.read().app.optionalClaims.accessToken).toEqual([groups]);
    const r = t.run(['-y', 'office.example.com']);
    expect(r.status, r.out).toBe(0);
    expect(t.read().app.optionalClaims).toEqual({
      idToken: [upn, { name: 'acct', source: null, essential: false, additionalProperties: [] }],
      accessToken: [groups, { name: 'acct', essential: false, additionalProperties: [] }],
      saml2Token: [groups],
    });
    const n = t.patches().length;
    const again = t.run(['-y', 'office.example.com']);
    expect(again.out).toContain('Nothing to change');
    expect(again.out).not.toMatch(/acct/);
    expect(t.patches()).toHaveLength(n);
    // A registration that is ready in every other respect gets the claims and nothing else.
    const ready = tenant();
    ready.run(['-y', 'office.example.com']);
    const before = ready.read().app;
    ready.read();
    const stripped = tenant({ ...before, optionalClaims: null });
    const only = stripped.run(['-y', 'office.example.com']);
    expect(only.status, only.out).toBe(0);
    expect(stripped.patches()).toHaveLength(1);
    expect(Object.keys(JSON.parse(stripped.patches()[0][stripped.patches()[0].indexOf('--body') + 1]))).toEqual(['optionalClaims']);
    expect(stripped.read().app).toEqual(before);
  });

  it('prints the plan and changes nothing without a yes', () => {
    const t = tenant();
    for (const input of ['', 'n\n', 'maybe\n']) {
      const r = t.run(['office.example.com'], input);
      expect(r.status).toBe(1);
      expect(r.out).toContain('Planned changes:');
      expect(r.out).toContain('add the scope access_as_user');
      expect(r.out).toContain('Nothing was changed.');
    }
    expect(t.patches()).toHaveLength(0);
    const r = t.run(['office.example.com'], 'y\n');
    expect(r.status, r.out).toBe(0);
    expect(t.patches()).toHaveLength(2);
  });

  it('names the permission for Teams notifications as a step of its own, and skips it unless asked', () => {
    const SEND = 'a267235f-af13-44dc-8385-c1dc93023186', GRAPH = '00000003-0000-0000-c000-000000000000';
    const signIn = { resourceAppId: GRAPH, resourceAccess: [{ id: 'e1fe6dd8-ba31-4d61-89e7-88639da4683d', type: 'Scope' }] };
    const other = { resourceAppId: '00000002-0000-0ff1-ce00-000000000000', resourceAccess: [{ id: 'dc50a0fb-09a3-484d-be87-e023b12c6440', type: 'Role' }] };
    const t = tenant({ requiredResourceAccess: [signIn, other] });
    // Without the flag: the plan says what the step would be and that it is skipped, and nothing asks for the permission.
    const plain = t.run(['-y', 'office.example.com']);
    expect(plain.status, plain.out).toBe(0);
    expect(plain.out).toMatch(/Optional step, Teams activity notifications:\n {2}- SKIPPED: add the application permission TeamsActivity\.Send of Microsoft Graph .*Run again with --notifications/);
    expect(t.read().app.requiredResourceAccess).toEqual([signIn, other]);
    expect(t.patches().some(p => p[p.indexOf('--body') + 1].includes('requiredResourceAccess'))).toBe(false);
    // A registration that is ready still says so, and still names the step it skips.
    const ready = t.run(['-y', 'office.example.com']);
    expect(ready.out).toContain('Nothing to change');
    expect(ready.out).toMatch(/SKIPPED: add the application permission TeamsActivity\.Send/);
    const patches = t.patches().length;
    // With the flag and without a yes: planned, named, and not done.
    const asked = t.run(['--notifications', 'office.example.com'], 'n\n');
    expect(asked.status).toBe(1);
    expect(asked.out).toMatch(/none for signing in inside Teams/);
    expect(asked.out).toMatch(/Optional step, Teams activity notifications:\n {2}- add the application permission TeamsActivity\.Send of Microsoft Graph/);
    expect(asked.out).toMatch(/Granting it is a step for a person: an administrator .* This script never grants anything\./);
    expect(asked.out).toContain('Nothing was changed.');
    expect(t.patches()).toHaveLength(patches);
    // With the flag and a yes: added as an application permission (a role), next to what was there.
    const done = t.run(['-y', '--notifications', 'office.example.com']);
    expect(done.status, done.out).toBe(0);
    expect(done.out).toMatch(/TeamsActivity\.Send is asked for now, and not granted yet/);
    expect(t.read().app.requiredResourceAccess).toEqual([{ resourceAppId: GRAPH, resourceAccess: [signIn.resourceAccess[0], { id: SEND, type: 'Role' }] }, other]);
    expect(t.patches()).toHaveLength(patches + 1);
    expect(Object.keys(JSON.parse(t.patches().at(-1)![t.patches().at(-1)!.indexOf('--body') + 1]))).toEqual(['requiredResourceAccess']);
    // Nothing the script calls grants consent, with or without the flag.
    expect(t.read().calls.every(c => (c[0] === 'ad' && c[2] === 'show') || (c[0] === 'rest' && c.includes('PATCH')))).toBe(true);
    expect(JSON.stringify(t.read().calls)).not.toMatch(/admin-consent|permission grant|appRoleAssign|oauth2PermissionGrants|servicePrincipals/i);
    // Once it is there, with or without the flag: nothing to change, and the plan says it is there.
    for (const args of [['-y', '--notifications', 'office.example.com'], ['-y', 'office.example.com']]) {
      const again = t.run(args);
      expect(again.out).toContain('Nothing to change');
      expect(again.out).toMatch(/TeamsActivity\.Send \(Microsoft Graph\) is on the registration already/);
    }
    expect(t.patches()).toHaveLength(patches + 1);
    // A registration that asks for nothing at Graph yet gets its own entry for it.
    const bare = tenant();
    expect(bare.run(['-y', '--notifications', 'office.example.com']).status).toBe(0);
    expect(bare.read().app.requiredResourceAccess).toEqual([{ resourceAppId: GRAPH, resourceAccess: [{ id: SEND, type: 'Role' }] }]);
  });

  it('takes a bare host name only, and asks Microsoft nothing before it has one', () => {
    const t = tenant();
    for (const host of ['https://office.example.com', 'office.example.com/path', 'office.example.com:8443', 'office example.com', 'office', 'office.example.com"],"x":["y', '-office.example.com', '']) {
      const r = t.run(['-y', host]);
      expect(r.status, host).not.toBe(0);
    }
    expect(t.run(['-y']).status).not.toBe(0);
    expect(t.run(['-y', 'office.example.com'], '', 'not-a-guid; rm -rf /').status).not.toBe(0);
    expect(t.read().calls).toHaveLength(0);
    // Written in capitals it is the same host.
    expect(t.run(['-y', 'Office.Example.COM']).status).toBe(0);
    expect(t.read().app.identifierUris).toEqual([`api://office.example.com/${APP_ID}`]);
  });
});
