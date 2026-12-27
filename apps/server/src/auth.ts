import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTPayload } from 'jose';
import * as oidc from 'openid-client';
import type { Config } from './config.ts';
import { applyPendingAvatar } from './avatars.ts';
import type { Db, MembershipRow, UserRow } from './db.ts';

export interface Identity {
  provider: 'entra' | 'dev' | 'guest'; tenantId: string; subject: string; email: string; name: string;
  /** Only on a token that was let in without the `acct` claim (TEAMS_REQUIRE_ACCT=0), for the log. */
  acctMissing?: boolean;
}

/**
 * Finds or creates the user and the membership for a verified identity.
 * A desk seeded for the same email address (or name, while no address is known) is attached.
 * Someone the directory of the tenant brought in before (directory.ts) is found by their object id
 * like anyone who signed in before: the first sign-in takes over that membership, with its desk
 * and its look.
 */
export function provision(db: Db, config: Config, who: Identity): { user: UserRow; membership: MembershipRow; created: boolean } {
  let user = db.findUser(who.provider, who.tenantId, who.subject);
  // A token may come without a name or an address (they are optional claims). What is on file is
  // never overwritten with nothing, and a new account without a name gets one from the address.
  const email = who.email || user?.email || '';
  const name = who.name || user?.name || email.split('@')[0] || 'Unnamed';
  const fields = { provider: who.provider, tenant_id: who.tenantId, subject: who.subject, email, name };
  // In development the first person to sign in owns the space. In production the owners are named in OWNER_EMAILS.
  const owner = who.provider !== 'guest'
    && ((!!email && config.ownerEmails.includes(email.toLowerCase())) || (who.provider === 'dev' && db.countMembers() === 0));
  let created = false;
  if (user) {
    if (user.email !== email || user.name !== name) db.updateUserProfile(user.id, email, name);
  } else {
    const seed = who.provider === 'guest' ? undefined : db.findSeed(email, name);
    if (seed) {
      db.claimSeed(seed.id, fields);
      user = db.getUser(seed.id)!;
    } else {
      user = db.createUser(fields);
    }
    created = true;
  }
  db.markSignedIn(user.id);
  let membership = db.membershipOfUser(user.id);
  if (!membership) {
    membership = db.createMembership(user.id, who.provider === 'guest' ? 'guest' : owner ? 'owner' : 'member', null, who.provider !== 'guest');
  }
  // A look the avatar import kept for this person, before they first came (avatars.ts).
  if (created && membership.role !== 'guest' && applyPendingAvatar(db, membership.id)) membership = db.membershipOfUser(user.id)!;
  if (membership.role === 'member' && owner) {
    db.saveRole(membership.id, 'owner');
    membership = db.membershipOfUser(user.id)!;
  }
  return { user: db.getUser(user.id)!, membership, created };
}

export class SignInError extends Error {
  /**
   * `forLog` is added to the reason in the log, for the operator. The answer to the browser carries
   * the message alone, and `code`, which the page chooses its words by.
   */
  constructor(message: string, readonly forLog = '', readonly code: SignInCode = 'token_rejected') { super(message); }
}
/**
 * Why a sign-in with Microsoft was refused, as the page is told (`code` of the answer, and of
 * `/?signin=` after the redirect). `token_rejected` is everything about the token itself that the
 * person can do nothing about; the others each have a sentence of their own on the page.
 */
export type SignInCode = 'token_rejected' | 'other_tenant' | 'guest_account' | typeof ACCT_MISSING;

/**
 * The token could not be checked: Microsoft's description of the tenant or its signing keys could
 * not be fetched. That says nothing about the token or the person, so it is not a refusal. The
 * page keeps its session and tries again.
 */
export class SignInUnavailable extends Error {
  constructor(message: string, readonly retryAfter: number) { super(message); }
}
/** After a failed fetch at Microsoft nothing is fetched for this long: requests in between are told to wait. */
const UNAVAILABLE_PAUSE_MS = 2000;
/** The code of a token without the `acct` claim. It means the app registration is behind, not that the person is a guest. */
export const ACCT_MISSING = 'teams_not_set_up';

/**
 * Who a checked Microsoft token names. Both ways in use this one function: the ID token of the
 * sign-in in the browser, and the access token Teams hands to the page it embeds. So the same
 * person is the same account with the same address, whichever way they came.
 *
 * The address is the sign-in name (user principal name), not the mailbox:
 *   1. `preferred_username`  the sign-in name in version 2 tokens
 *   2. `upn`                 the same in version 1 tokens
 *   3. `unique_name`         version 1 tokens of accounts without a `upn`
 *   4. `email`               last, for tokens that carry nothing else
 * The sign-in name is what a chat link into Teams takes (`users=<sign-in name>`), what an
 * administrator sees in Entra and will write into OWNER_EMAILS, and it is present in both kinds of
 * token without configuration. `email` is an optional claim, is not always there, can differ from
 * the sign-in name (aliases) and Microsoft says not to use it to decide who someone is. For
 * most people the two are the same text.
 *
 * A token without any of them, or without a name, gives an empty value here. `provision` keeps
 * what is on file in that case.
 */
export function identityOf(claims: Record<string, unknown>, tenantId: string, acct: 'if present' | 'required' = 'if present', token: 'access' | 'id' = 'access'): Identity {
  if (claims.tid !== tenantId) throw new SignInError('account belongs to another tenant', '', 'other_tenant');
  // Optional claim `acct`: 0 is a member of the tenant, 1 an external guest account.
  if (claims.acct === 1 || claims.acct === '1') throw new SignInError('external guest accounts cannot sign in', '', 'guest_account');
  // The claim is only in a token when the app registration asks for it, separately for ID tokens
  // and for access tokens. Without it a guest looks like a member. Where it is required, a token
  // without it (or with a value nobody documented) is refused, with a code of its own: the
  // registration has to be updated (deploy/teams-app-entra.sh), the person did nothing wrong.
  // `token` only chooses the words: the access token of Teams, or the ID token of the browser.
  if (acct === 'required' && claims.acct !== 0 && claims.acct !== '0') {
    throw new SignInError(token === 'id' ? "this office's sign-in is not set up completely" : 'this office is not set up for Teams sign-in yet',
      claims.acct === undefined
        ? `: the token carries no acct claim. Add it as an optional claim of the ${token === 'id' ? 'ID' : 'access'} token: run deploy/teams-app-entra.sh (docs/architecture, "${token === 'id' ? 'Microsoft sign-in' : 'The office inside Teams'}")`
        : ': the acct claim of the token is neither 0 nor 1', ACCT_MISSING);
  }
  if (typeof claims.oid !== 'string' || !claims.oid) throw new SignInError('token carries no object id');
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const email = text(claims.preferred_username) || text(claims.upn) || text(claims.unique_name) || text(claims.email);
  const name = text(claims.name) || [text(claims.given_name), text(claims.family_name)].filter(Boolean).join(' ');
  return { provider: 'entra', tenantId, subject: claims.oid, email: email.slice(0, 320), name: name.slice(0, 120) };
}

/** Microsoft Entra ID over OpenID Connect: authorization code flow with PKCE. */
export class EntraSignIn {
  private configuration: Promise<oidc.Configuration> | null = null;

  constructor(private config: Config) {}

  discover(): Promise<oidc.Configuration> {
    const e = this.config.entra!;
    if (!this.configuration) {
      const insecure = e.issuer.startsWith('http://');
      this.configuration = oidc.discovery(new URL(e.issuer), e.clientId, e.clientSecret, undefined,
        insecure ? { execute: [oidc.allowInsecureRequests] } : undefined);
      this.configuration.catch(() => { this.configuration = null; });
    }
    return this.configuration;
  }

  /** The audience Teams asks tokens for: the application ID URI of the app registration. */
  get teamsResource(): string { return `api://${new URL(this.config.publicUrl).host}/${this.config.entra!.clientId}`; }
  private keys: ReturnType<typeof createRemoteJWKSet> | null = null;
  private pausedUntil = 0;
  /** Notes that Microsoft could not be asked, and says so to the caller. */
  private unavailable(what: string, err: unknown): SignInUnavailable {
    this.pausedUntil = Date.now() + UNAVAILABLE_PAUSE_MS;
    return new SignInUnavailable(`${what}: ${(err as Error)?.message ?? err}`, Math.ceil(UNAVAILABLE_PAUSE_MS / 1000));
  }

  /**
   * Checks the token Teams hands to the page it embeds (single sign-on in a tab). It is an access
   * token for this app itself, issued to the Teams client on behalf of the signed-in user.
   */
  async verifyTeamsToken(token: string): Promise<Identity> {
    const e = this.config.entra!;
    // While Microsoft does not answer, every request would wait for it again. They are told to come back.
    const pause = this.pausedUntil - Date.now();
    if (pause > 0) throw new SignInUnavailable('Microsoft could not be asked a moment ago, not asking again yet', Math.ceil(pause / 1000));
    let meta: oidc.ServerMetadata;
    try { meta = (await this.discover()).serverMetadata(); } catch (err) { throw this.unavailable('the description of the tenant could not be fetched', err); }
    if (!meta.jwks_uri) throw new SignInError('the tenant publishes no keys');
    this.keys ??= createRemoteJWKSet(new URL(meta.jwks_uri));
    let claims: JWTPayload;
    try {
      ({ payload: claims } = await jwtVerify(token, this.keys, {
        // Version 2 tokens and, for registrations still on version 1, the older issuer of the same tenant.
        issuer: [meta.issuer, `https://sts.windows.net/${e.tenantId}/`],
        audience: [this.teamsResource, e.clientId],
        algorithms: ['RS256'], clockTolerance: 60,
        // A token that never runs out is not one Microsoft issues.
        requiredClaims: ['exp'],
      }));
    } catch (err) {
      // The library says what was wrong with a token in errors of its own kinds. Everything else
      // is the keys not arriving: a timeout, an answer that is not a key set, no connection. Then
      // the token was never checked, and calling it forged would end a session that is fine.
      const checked = err instanceof joseErrors.JOSEError && err.code !== 'ERR_JOSE_GENERIC'
        && !(err instanceof joseErrors.JWKSTimeout) && !(err instanceof joseErrors.JWKSInvalid);
      if (!checked) throw this.unavailable('the signing keys of the tenant could not be fetched', err);
      // What the library found goes to the log only: the browser is told that the token was refused, not how it was checked.
      throw new SignInError('token rejected', `: ${String((err as Error).message).slice(0, 200)}`);
    }
    const lenient = !this.config.teamsRequireAcct;
    const who = identityOf(claims, e.tenantId, lenient ? 'if present' : 'required');
    if (lenient && claims.acct === undefined) who.acctMissing = true;
    if (!String(claims.scp ?? '').split(' ').includes('access_as_user')) throw new SignInError('token was not issued for signing in');
    // The token must have been asked for by a Teams client: the application named in `azp`
    // (version 2 tokens) or `appid` (version 1). Any other application of the tenant that was
    // allowed the scope could otherwise sign people in here with a token of its own.
    const client = String(claims.azp ?? claims.appid ?? '').toLowerCase();
    if (!client || !this.config.teamsClients.includes(client)) {
      // Which application it was is no secret, and it is what an operator adds to TEAMS_CLIENT_IDS
      // should Microsoft bring out a new Teams client.
      throw new SignInError('token was not issued to a Microsoft Teams client', client ? `: ${client.slice(0, 64)}` : ': the token names no client');
    }
    return who;
  }

  get redirectUri(): string { return `${this.config.publicUrl}/api/auth/callback`; }

  async start(silent: boolean): Promise<{ url: string; state: string; nonce: string; verifier: string }> {
    const configuration = await this.discover();
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const url = oidc.buildAuthorizationUrl(configuration, {
      redirect_uri: this.redirectUri,
      scope: 'openid profile email',
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state, nonce,
      ...(silent ? { prompt: 'none' } : {}),
    });
    return { url: url.href, state, nonce, verifier };
  }

  /**
   * Exchanges the code and checks the ID token. The library checks signature, issuer, audience, nonce and expiry.
   * The `acct` claim is asked for as strictly as inside Teams, under the same switch: an ID token
   * without it would let an external guest account in as a member through the browser.
   */
  async finish(currentUrl: URL, saved: { state: string; nonce: string; verifier: string }): Promise<Identity> {
    const configuration = await this.discover();
    let claims: oidc.IDToken | undefined;
    try {
      const tokens = await oidc.authorizationCodeGrant(configuration, currentUrl, {
        pkceCodeVerifier: saved.verifier, expectedNonce: saved.nonce, expectedState: saved.state, idTokenExpected: true,
      });
      claims = tokens.claims();
    } catch (err) {
      throw new SignInError('token rejected', `: ${String((err as Error).message).slice(0, 200)}`);
    }
    if (!claims) throw new SignInError('no ID token');
    const lenient = !this.config.teamsRequireAcct;
    const who = identityOf(claims, this.config.entra!.tenantId, lenient ? 'if present' : 'required', 'id');
    if (lenient && claims.acct === undefined) who.acctMissing = true;
    return who;
  }
}
