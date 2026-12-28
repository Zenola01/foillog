import { beforeEach, describe, expect, it, vi } from 'vitest'
import { answerClaude, claudeAsks, claudeSince, disconnectClaude, isClaude } from '../src/lib/claudeLink'

const server = vi.hoisted(() => ({
  rpc: vi.fn(),
  oauth: { getAuthorizationDetails: vi.fn(), approveAuthorization: vi.fn(), denyAuthorization: vi.fn(), listGrants: vi.fn(), revokeGrant: vi.fn() },
}))
vi.mock('../src/lib/supabase', () => ({ supabase: { rpc: server.rpc, auth: { oauth: server.oauth } } }))

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback'
const ok = (data: unknown) => ({ data, error: null })
const no = (code: string, message = 'no', status = 400) => ({ data: null, error: { code, message, status } })

beforeEach(() => {
  vi.resetAllMocks()
  server.rpc.mockResolvedValue(ok(true))
  server.oauth.getAuthorizationDetails.mockResolvedValue(ok({ authorization_id: 'r1', redirect_uri: CLAUDE, client: { name: 'Claude' } }))
})

describe('the rider’s consent to Claude', () => {
  it('knows Claude by the address the answer goes to', () => {
    for (const url of [CLAUDE, `${CLAUDE}?code=c&state=s`, 'https://claude.com/api/mcp/auth_callback']) expect(isClaude(url), url).toBe(true)
    for (const url of [
      '',
      'claude.ai',
      'http://claude.ai/api/mcp/auth_callback',
      'https://claude.ai/',
      'https://claude.ai/redirect?to=https://example.com/api/mcp/auth_callback',
      'https://claude.ai/api/mcp/auth_callback/../../../altro',
      'https://claude.ai:8443/api/mcp/auth_callback',
      'https://claude.ai.example.com/api/mcp/auth_callback',
      'https://claude.ai@example.com/api/mcp/auth_callback',
      'https://example.com/claude.ai/api/mcp/auth_callback',
      'http://localhost:3118/callback',
      'javascript:alert(1)//claude.ai/api/mcp/auth_callback',
    ])
      expect(isClaude(url), url).toBe(false)
  })

  it('asks the rider, or goes straight back when they had already said yes', async () => {
    expect(await claudeAsks('r1')).toBeNull()
    server.oauth.getAuthorizationDetails.mockResolvedValue(ok({ redirect_url: `${CLAUDE}?code=c` }))
    expect(await claudeAsks('r1')).toBe(`${CLAUDE}?code=c`)
  })

  it('lets nobody in before the database has the rules for connected apps', async () => {
    server.rpc.mockResolvedValue(no('PGRST202', 'Could not find the function public.in_person without parameters in the schema cache', 404))
    await expect(claudeAsks('r1')).rejects.toThrow('Il database della crew va aggiornato')
    expect(server.rpc).toHaveBeenCalledWith('in_person')
    expect(server.oauth.getAuthorizationDetails).not.toHaveBeenCalled()
  })

  it('refuses an app that is not Claude, whatever name it gives', async () => {
    const elsewhere = 'https://example.com/callback'
    server.oauth.getAuthorizationDetails.mockResolvedValue(ok({ redirect_uri: elsewhere, client: { name: 'Claude' } }))
    await expect(claudeAsks('r1')).rejects.toThrow('non arriva da Claude')
    for (const back of [{ redirect_url: `${elsewhere}?code=c` }, {}]) {
      server.oauth.getAuthorizationDetails.mockResolvedValue(ok(back))
      await expect(claudeAsks('r1')).rejects.toThrow('non arriva da Claude')
    }
    server.oauth.approveAuthorization.mockResolvedValue(ok({ redirect_url: `${elsewhere}?code=c` }))
    await expect(answerClaude('r1', true)).rejects.toThrow('non arriva da Claude')
  })

  it('sends the answer, and leaves it to the page to go back', async () => {
    server.oauth.approveAuthorization.mockResolvedValue(ok({ redirect_url: `${CLAUDE}?code=c` }))
    server.oauth.denyAuthorization.mockResolvedValue(ok({ redirect_url: `${CLAUDE}?error=access_denied` }))
    expect(await answerClaude('r1', true)).toBe(`${CLAUDE}?code=c`)
    expect(server.oauth.denyAuthorization).not.toHaveBeenCalled()
    expect(await answerClaude('r1', false)).toBe(`${CLAUDE}?error=access_denied`)
    for (const f of [server.oauth.approveAuthorization, server.oauth.denyAuthorization]) expect(f).toHaveBeenCalledExactlyOnceWith('r1', { skipBrowserRedirect: true })
  })

  it('says what to do when the request is past, or the connection is off', async () => {
    for (const [e, says] of [
      [no('oauth_authorization_not_found', 'authorization not found', 404), 'scaduta'],
      [no('validation_failed', 'authorization request cannot be processed'), 'scaduta'],
      [no('feature_disabled', 'OAuth server is disabled', 404), 'acceso in Supabase'],
      [no('', 'Failed to fetch', 0), 'non risponde'],
    ] as const) {
      server.oauth.getAuthorizationDetails.mockResolvedValue(e)
      await expect(claudeAsks('r1')).rejects.toThrow(says)
    }
  })

  it('does not send on a request that is not one', async () => {
    for (const id of ['', '../../logout?x=', 'a/b', 'a b']) await expect(claudeAsks(id)).rejects.toThrow('scaduta')
    expect(server.rpc).not.toHaveBeenCalled()
  })
})

describe('Claude, once connected', () => {
  const grant = (id: string, granted_at: string) => ({ client: { id }, scopes: [], granted_at })

  it('tells since when, from the latest time', async () => {
    server.oauth.listGrants.mockResolvedValue(ok([]))
    expect(await claudeSince()).toBeNull()
    server.oauth.listGrants.mockResolvedValue(ok([grant('b', '2026-12-28T10:00:00Z'), grant('a', '2026-12-01T10:00:00Z')]))
    expect(await claudeSince()).toBe(Date.parse('2026-12-28T10:00:00Z'))
  })

  it('goes away with every connection it made', async () => {
    server.oauth.listGrants.mockResolvedValue(ok([grant('a', '2026-12-01T10:00:00Z'), grant('b', '2026-12-28T10:00:00Z')]))
    server.oauth.revokeGrant.mockResolvedValue(ok({}))
    await disconnectClaude()
    expect(server.oauth.revokeGrant.mock.calls).toEqual([[{ clientId: 'a' }], [{ clientId: 'b' }]])
    server.oauth.revokeGrant.mockResolvedValue(no('', 'Failed to fetch', 0))
    await expect(disconnectClaude()).rejects.toThrow('non risponde')
  })
})
