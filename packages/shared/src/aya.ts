/**
 * Links into Aya's web app, for everything of Aya the office shows: a record opens as
 * `/workspace/<workspace>/record/<list>/<record id>`, a list as `/workspace/<workspace>/list/<list>`,
 * with the list by its techName (the same addresses `aya link` prints). One builder, so that every
 * part of the office that shows something of Aya links to it the same way.
 */

/** Where Aya's web app is when its API is at `apiUrl`: `api.` becomes `app.` (https://api.hey-aya.ai → https://app.hey-aya.ai); any other address is taken as both. */
export function ayaWebOrigin(apiUrl: string): string {
  let url: URL;
  try { url = new URL(apiUrl); } catch { return 'https://app.hey-aya.ai'; }
  if (url.hostname.startsWith('api.')) url.hostname = `app.${url.hostname.slice(4)}`;
  return url.origin;
}

/** Where the web app of a connection to Aya is, and its organisation where known. Not a secret. */
export interface AyaWeb { web: string; org?: string }
/** What a link into Aya needs: the web app and the workspace that owns the list. Neither is a secret. */
export interface AyaPlace { web: string; workspace: string; /** The organisation, where the office was told it. */ org?: string }

const part = (s: string) => encodeURIComponent(s);
/** A record of a list, by its id. */
export const ayaRecordLink = (place: AyaPlace, spec: string, recordId: string): string =>
  `${place.web.replace(/\/+$/, '')}/workspace/${part(place.workspace)}/record/${part(spec)}/${part(recordId)}`;
/** A whole list. */
export const ayaListLink = (place: AyaPlace, spec: string): string =>
  `${place.web.replace(/\/+$/, '')}/workspace/${part(place.workspace)}/list/${part(spec)}`;
