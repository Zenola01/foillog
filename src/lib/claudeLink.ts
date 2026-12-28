import { friendlyError } from './auth'
import { supabase } from './supabase'

// A rider's own Claude, connected to their account. Supabase signs Claude in, once the rider has said yes
// on this app's page; from then on Claude asks the function «foillog» (src/claude).

const OFF = 'Il collegamento con Claude va ancora acceso in Supabase.'
const EXPIRED = 'La richiesta di Claude è scaduta. Torna su Claude e premi di nuovo «Connetti».'
const STRANGER = 'La richiesta non arriva da Claude: FoilLog si collega solo a claude.ai.'

/** Any app can register with Supabase under any name: what tells Claude is the address the answer goes to. */
export function isClaude(url: string): boolean {
  if (!URL.canParse(url)) return false
  const { origin, pathname } = new URL(url)
  return (origin === 'https://claude.ai' || origin === 'https://claude.com') && pathname === '/api/mcp/auth_callback'
}

function problem(e: { code?: string; status?: number }): Error {
  if (e.code === 'feature_disabled') return new Error(OFF)
  // Not found: past its ten minutes, or opened with another account. Refused: already answered.
  if (e.code === 'oauth_authorization_not_found' || e.code === 'validation_failed') return new Error(EXPIRED)
  return new Error(friendlyError(e))
}

/** Reads what Claude asks for. The address to go back to when the rider had already said yes; null when they are to choose. */
export async function claudeAsks(id: string): Promise<string | null> {
  if (!/^[\w-]+$/.test(id)) throw new Error(EXPIRED)
  // No app gets in before the database has the rules that hold it to reading.
  const { error: noRules } = await supabase.rpc('in_person')
  if (noRules) throw new Error(friendlyError(noRules))
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id)
  if (error) throw problem(error)
  const back = 'redirect_url' in data ? data.redirect_url : null
  if (!isClaude(back ?? ('redirect_uri' in data ? data.redirect_uri : ''))) throw new Error(STRANGER)
  return back
}

/** Sends the rider's answer, and gives the address that takes it to Claude. */
export async function answerClaude(id: string, yes: boolean): Promise<string> {
  const { oauth } = supabase.auth
  const { data, error } = await (yes ? oauth.approveAuthorization(id, { skipBrowserRedirect: true }) : oauth.denyAuthorization(id, { skipBrowserRedirect: true }))
  if (error) throw problem(error)
  if (!isClaude(data.redirect_url)) throw new Error(STRANGER)
  return data.redirect_url
}

/** Claude registers anew each time it is connected: a rider can have more than one of these. */
async function grants() {
  const { data, error } = await supabase.auth.oauth.listGrants()
  if (error) throw problem(error)
  return data
}

/** Since when Claude is connected to the rider's account; null when it is not. */
export async function claudeSince(): Promise<number | null> {
  const all = await grants()
  return all.length ? Math.max(...all.map((g) => Date.parse(g.granted_at))) : null
}

export async function disconnectClaude(): Promise<void> {
  for (const g of await grants()) {
    const { error } = await supabase.auth.oauth.revokeGrant({ clientId: g.client.id })
    if (error) throw problem(error)
  }
}
