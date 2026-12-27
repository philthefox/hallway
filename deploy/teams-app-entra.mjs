/**
 * Prepares the Entra app registration for the office as an app inside Microsoft Teams.
 * Run it through teams-app-entra.sh, which says how.
 *
 * What it makes sure of on the registration:
 *   - the redirect addresses of the host, for sign-in and for connecting Teams
 *   - the application ID URI api://<host>/<application id>, which Teams asks tokens for
 *   - the scope "access_as_user", which only an administrator can consent to
 *   - the Microsoft Teams clients as pre-authorised applications for that scope, so that Teams
 *     gets the token without a prompt. Which clients: apps/server/src/teams-clients.json, the same
 *     list the server accepts tokens from. Teams only, not Outlook or the Microsoft 365 app.
 *   - version 2 access tokens (unless --keep-token-version), see `tokenVersionNote` below
 *   - the optional claim "acct" in ID tokens and in access tokens. It says whether an account is a
 *     member of the tenant (0) or an external guest (1). The server refuses guests by it, and
 *     refuses a Teams token that does not carry it at all: so this script has to run, and tokens
 *     issued before it have to run out (about an hour), before a server that insists on the claim
 *     goes live. docs/architecture, "The office inside Teams", has the order.
 *
 * And, only when asked for with --notifications, one more thing, kept apart from the rest:
 *   - the application permission TeamsActivity.Send of Microsoft Graph, which the server needs to
 *     send Teams activity notifications (TEAMS_NOTIFICATIONS=1). Without the flag the plan names
 *     the step and says that it is skipped. With it, the permission is put on the registration.
 *     Granting it (admin consent) is never done here: an administrator does that by hand.
 *
 * Every list is read, added to and written back whole, because Microsoft Graph replaces a list
 * that is sent. Nothing that is there is dropped. Only the Azure CLI talks to Microsoft:
 * `az ad app show` to read, `az rest --method PATCH` to write.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, readSync } from 'node:fs';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const SCOPE = 'access_as_user';
const fail = text => { console.error(text); process.exit(1); };

const args = process.argv.slice(2);
const yes = args.includes('-y') || args.includes('--yes');
const keepTokenVersion = args.includes('--keep-token-version');
const withNotifications = args.includes('--notifications');
const rest = args.filter(a => !['-y', '--yes', '--keep-token-version', '--notifications'].includes(a));
const usage = 'Usage: ENTRA_CLIENT_ID=<application id> deploy/teams-app-entra.sh [-y] [--keep-token-version] [--notifications] office.example.com';
// Microsoft Graph, and its application permission to send activity notifications in Teams. Both
// ids are Microsoft's and the same in every tenant. They were written down from memory of
// Microsoft's permission reference and have not been checked against a tenant: see docs/architecture, "Not verified".
const GRAPH_APP = '00000003-0000-0000-c000-000000000000';
const ACTIVITY_SEND = { name: 'TeamsActivity.Send', id: 'a267235f-af13-44dc-8385-c1dc93023186' };
if (rest.length !== 1 || rest[0].startsWith('-')) fail(usage);

const appId = (process.env.ENTRA_CLIENT_ID ?? '').trim().toLowerCase();
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(appId)) fail(`Set ENTRA_CLIENT_ID to the application (client) id of the registration, a GUID.\n${usage}`);

// The host goes into addresses and into the application ID URI. Only a bare host name is taken:
// no scheme, no path, no port, no spaces, nothing that would end up as part of a different address.
const host = rest[0].toLowerCase();
const label = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
if (host.length > 253 || !new RegExp(`^(${label}\\.)+[a-z]{2,63}$`).test(host)) {
  fail(`"${rest[0]}" is not a host name. Give the bare name people reach the office at, for example office.example.com: no https://, no path, no port.`);
}

const clients = JSON.parse(readFileSync(new URL('../apps/server/src/teams-clients.json', import.meta.url), 'utf8'));

const az = (...a) => execFileSync('az', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024 });
let app;
try { app = JSON.parse(az('ad', 'app', 'show', '--id', appId, '-o', 'json')); } catch (err) {
  fail(`Could not read the registration ${appId} with the Azure CLI (az ad app show). Is az installed and signed in?\n${err.message}`);
}
if (!app?.id) fail(`The Azure CLI returned no registration for ${appId}.`);

// ---- what should be there, next to what is -------------------------------------------------------

const notes = [];
const first = {}, api = {};

const redirects = [...(app.web?.redirectUris ?? [])];
for (const uri of [`https://${host}/api/auth/callback`, `https://${host}/api/teams/callback`]) {
  if (redirects.includes(uri)) continue;
  redirects.push(uri);
  notes.push(`add the redirect address ${uri}`);
}
if (redirects.length !== (app.web?.redirectUris ?? []).length) first.web = { redirectUris: redirects };

const idUri = `api://${host}/${appId}`;
const idUris = [...(app.identifierUris ?? [])];
if (!idUris.some(u => u.toLowerCase() === idUri)) {
  idUris.push(idUri);
  first.identifierUris = idUris;
  notes.push(`add the application ID URI ${idUri}${idUris.length > 1 ? ` (keeping ${idUris.length - 1} that ${idUris.length > 2 ? 'are' : 'is'} there)` : ''}`);
}

// The scope Teams asks for. Admin consent only: nobody but an administrator of the tenant can let
// an application sign people in to the office. The Teams clients below do not need consent at all,
// they are pre-authorised. Other scopes of the registration are sent back untouched.
const scopes = (app.api?.oauth2PermissionScopes ?? []).map(s => ({ ...s }));
let scope = scopes.find(s => s.value === SCOPE);
if (!scope) {
  scope = {
    id: randomUUID(), value: SCOPE, type: 'Admin', isEnabled: true,
    adminConsentDisplayName: 'Sign in to Hallway',
    adminConsentDescription: 'Lets Microsoft Teams sign the user in to Hallway.',
  };
  scopes.push(scope);
  api.oauth2PermissionScopes = scopes;
  notes.push(`add the scope ${SCOPE}, which only an administrator can consent to${scopes.length > 1 ? ` (keeping ${scopes.length - 1} other scope${scopes.length > 2 ? 's' : ''})` : ''}`);
} else {
  if (scope.type !== 'Admin') {
    notes.push(`CHANGE the existing scope ${SCOPE} from "${scope.type}" consent to "Admin" consent: users can then no longer consent to it themselves for other applications. Teams is not affected, it is pre-authorised.`);
    scope.type = 'Admin';
    api.oauth2PermissionScopes = scopes;
  }
  if (!scope.isEnabled) {
    notes.push(`enable the existing scope ${SCOPE}, which is switched off`);
    scope.isEnabled = true;
    api.oauth2PermissionScopes = scopes;
  }
}

// Version 2 access tokens. This changes the format of every access token issued for this
// registration's API: the issuer becomes https://login.microsoftonline.com/<tenant>/v2.0, the
// audience the application id, and the calling application is named in `azp` instead of `appid`.
// The office checks both formats. Version 2 is the one that was tried against a real tenant, and
// it names the user in `preferred_username`, the same claim the sign-in in the browser uses. If
// other software reads access tokens of this registration, it sees the new format too: then use
// --keep-token-version.
const version = app.api?.requestedAccessTokenVersion ?? null;
if (version !== 2 && !keepTokenVersion) {
  api.requestedAccessTokenVersion = 2;
  notes.push(`switch access tokens for this registration's API from version ${version ?? '1 (not set)'} to version 2. Every token for its scopes changes format (issuer, audience, azp instead of appid). The office takes both; version 2 is what was tested, and it carries the same sign-in name claim as the browser sign-in. Other software that reads this registration's access tokens would see the new format: run with --keep-token-version to leave it.`);
}
if (Object.keys(api).length) first.api = api;

// The optional claim `acct`, for both kinds of token: the ID token of the sign-in in the browser and
// the access token Teams hands to the page. Each kind has a list of its own, and a claim that is
// only asked for in one is missing in the other. Claims that are there stay, in all three lists
// (the third is for SAML): the object is sent back whole, because Graph replaces what is sent.
const optional = { idToken: [...(app.optionalClaims?.idToken ?? [])], accessToken: [...(app.optionalClaims?.accessToken ?? [])], saml2Token: [...(app.optionalClaims?.saml2Token ?? [])] };
const claimLists = [['idToken', 'ID tokens'], ['accessToken', 'access tokens']].filter(([list]) => !optional[list].some(c => c?.name === 'acct'));
for (const [list, name] of claimLists) {
  optional[list].push({ name: 'acct', essential: false, additionalProperties: [] });
  notes.push(`add the optional claim acct to ${name}${optional[list].length > 1 ? ` (keeping ${optional[list].length - 1} other claim${optional[list].length > 2 ? 's' : ''})` : ''}. It tells members of the tenant from external guests, whom the office refuses`);
}
if (claimLists.length) first.optionalClaims = optional;

// The Teams clients may ask for the scope without a prompt. Entries for other applications stay,
// and so do other permissions of an entry for a Teams client.
const authorised = (app.api?.preAuthorizedApplications ?? []).map(p => ({ ...p, delegatedPermissionIds: [...(p.delegatedPermissionIds ?? [])] }));
let authorisedChanged = false;
for (const client of clients) {
  let entry = authorised.find(p => String(p.appId).toLowerCase() === client.id);
  if (entry?.delegatedPermissionIds.includes(scope.id)) continue;
  if (entry) entry.delegatedPermissionIds.push(scope.id);
  else authorised.push({ appId: client.id, delegatedPermissionIds: [scope.id] });
  authorisedChanged = true;
  notes.push(`pre-authorise ${client.name} (${client.id}) for ${SCOPE}`);
}
// A scope has to exist before a client can be authorised for it, hence a second request.
const second = authorisedChanged ? { api: { preAuthorizedApplications: authorised } } : null;

// Optional, and a step of its own: the application permission for Teams activity notifications.
// Permissions the registration asks for already stay, for Graph and for every other API.
const required = (app.requiredResourceAccess ?? []).map(r => ({ ...r, resourceAccess: [...(r.resourceAccess ?? [])] }));
const hasSend = required.some(r => r.resourceAppId === GRAPH_APP && r.resourceAccess.some(a => a.id === ACTIVITY_SEND.id && a.type === 'Role'));
const consentNote = `Granting it is a step for a person: an administrator of the tenant opens the registration in the Entra admin centre, API permissions, and chooses "Grant admin consent". This script never grants anything.`;
const optionalStep = [];
if (hasSend) optionalStep.push(`the application permission ${ACTIVITY_SEND.name} (Microsoft Graph) is on the registration already. Whether it was granted is not looked at here.`);
else if (withNotifications) {
  let graph = required.find(r => r.resourceAppId === GRAPH_APP);
  if (!graph) required.push(graph = { resourceAppId: GRAPH_APP, resourceAccess: [] });
  graph.resourceAccess.push({ id: ACTIVITY_SEND.id, type: 'Role' });
  first.requiredResourceAccess = required;
  optionalStep.push(`add the application permission ${ACTIVITY_SEND.name} of Microsoft Graph (${ACTIVITY_SEND.id}) to what the registration asks for. With it the office itself, not a person, can send activity notifications in Teams to people who have the app installed.`);
  optionalStep.push(consentNote);
} else {
  optionalStep.push(`SKIPPED: add the application permission ${ACTIVITY_SEND.name} of Microsoft Graph (${ACTIVITY_SEND.id}). Only needed for TEAMS_NOTIFICATIONS=1. Run again with --notifications to include it.`);
}
const sayOptional = () => {
  console.log('Optional step, Teams activity notifications:');
  for (const n of optionalStep) console.log(`  - ${n}`);
};
const addsSend = withNotifications && !hasSend;

// ---- say it, ask, do it --------------------------------------------------------------------------

console.log(`Registration ${app.displayName ? `"${app.displayName}" ` : ''}${appId}, for https://${host}`);
if (!notes.length && !addsSend) {
  console.log('Nothing to change: the registration is ready.');
  if (version !== 2) console.log(`Access tokens stay at version ${version ?? '1 (not set)'}, as asked with --keep-token-version.`);
  sayOptional();
  process.exit(0);
}
console.log('Planned changes:');
for (const n of notes) console.log(`  - ${n}`);
if (!notes.length) console.log('  (none for signing in inside Teams: that part is ready)');
sayOptional();
console.log('Everything else on the registration stays as it is.');

if (!yes) {
  process.stdout.write('Apply these changes? [y/N] ');
  const buf = Buffer.alloc(64);
  let answer = '';
  try { answer = buf.toString('utf8', 0, readSync(0, buf, 0, buf.length, null)).trim().toLowerCase(); } catch { /* no input: no */ }
  if (answer !== 'y' && answer !== 'yes') { console.log('\nNothing was changed.'); process.exit(1); }
}

const patch = body => az('rest', '--method', 'PATCH', '--url', `${GRAPH}/applications/${app.id}`, '--headers', 'Content-Type=application/json', '--body', JSON.stringify(body));
try {
  if (Object.keys(first).length) patch(first);
  if (second) patch(second);
} catch (err) {
  fail(`Microsoft refused a change. What was applied before it stays; run the script again to see what is left.\n${err.message}`);
}
console.log(`Registration ${appId} is ready for https://${host}`);
if (addsSend) console.log(`The permission ${ACTIVITY_SEND.name} is asked for now, and not granted yet. ${consentNote}`);
console.log(`Now set PUBLIC_URL=https://${host} and TEAMS_APP=1 for the server, and run: pnpm teams:package`);
if (claimLists.some(([list]) => list === 'accessToken')) {
  console.log('Tokens that Teams was given before this run do not carry the acct claim and are refused by the server until they run out, about an hour from now.');
}
