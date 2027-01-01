import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'

const ISSUER = 'http://localhost:4031'
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
const CLIENT = `mcp_${Buffer.from(JSON.stringify([CALLBACK])).toString('base64url')}`
const APPROVAL = 'https://app.test/connect'
const FORM = { 'content-type': 'application/x-www-form-urlencoded' }
const INITIALIZE = {
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
}

const live = new Set<string>()
const calls: { method: string; path: string; body: string; authorization?: string }[] = []
let appDown = false
let keycloakToken = ''
const servers: Server[] = []
let off = ''
let on = ''

const read = async (req: IncomingMessage) => {
  let body = ''
  for await (const chunk of req) body += chunk
  return body
}

async function listen(server: Server) {
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

before(async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = { ...await exportJWK(publicKey), kid: 'k1', alg: 'RS256' }

  const fake = await listen(createServer(async (req, res) => {
    const path = req.url!.split('?')[0]!
    const body = await read(req)
    calls.push({ method: req.method!, path, body, authorization: req.headers.authorization })
    const send = (status: number, data: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data))
    if (path.endsWith('/certs')) return send(200, { keys: [jwk] })
    if (path.endsWith('/protocol/openid-connect/token')) {
      return send(200, { access_token: keycloakToken, refresh_token: 'keycloak-next', token_type: 'Bearer', expires_in: 300 })
    }
    if (appDown) return send(503, {})
    const token = req.headers.authorization?.slice(7) ?? ''
    if (path === '/api/v1/assistants/session') {
      return live.has(token) ? send(200, { client_id: CLIENT, scope: 'openid', expires_at: Math.floor(Date.now() / 1000) + 60 }) : send(401, {})
    }
    if (path === '/api/v1/assistants/token') {
      const input = JSON.parse(body)
      if (input.code === 'mfac_bad' || input.refresh_token === 'mfrt_bad') return send(400, { data: { error: 'invalid_grant' } })
      live.add('mfat_one')
      return send(200, { access_token: 'mfat_one', refresh_token: 'mfrt_one', token_type: 'Bearer', expires_in: 3600 })
    }
    return send(200, { data: [] })
  }))

  process.env.KEYCLOAK_REALM_URL = `${fake}/realms/r`
  process.env.MESSENGERFLOW_BASE_URL = `${fake}/api/v1`
  keycloakToken = await new SignJWT({ azp: 'messengerflow-mcp', scope: 'openid' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(`${fake}/realms/r`).setSubject('user').setIssuedAt().setExpirationTime('5m').sign(privateKey)

  const { createRemoteApp } = await import('./remote-app.js')
  off = await listen(createServer(createRemoteApp({ issuer: ISSUER })))
  on = await listen(createServer(createRemoteApp({ issuer: ISSUER, approvalUrl: APPROVAL })))
})

after(async () => {
  const { closeTransports } = await import('./remote-app.js')
  await closeTransports()
  for (const server of servers) {
    server.closeAllConnections()
    server.close()
  }
})

beforeEach(() => {
  appDown = false
  calls.length = 0
})

const get = (base: string, path: string, init: RequestInit = {}) => fetch(base + path, { redirect: 'manual', ...init })
const rpc = (base: string, path: string, token: string, body: unknown, session?: string) => get(base, path, {
  method: 'POST',
  headers: {
    'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`,
    ...(session && { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' }),
  },
  body: JSON.stringify(body),
})
const authorize = (extra: Record<string, string> = {}) => new URLSearchParams({
  response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK, state: 'a+b/c=&d', scope: 'openid email',
  code_challenge: 'c'.repeat(43), code_challenge_method: 'S256', ...extra,
})
const token = (base: string, fields: Record<string, string>) => get(base, '/token', {
  method: 'POST', headers: FORM, body: new URLSearchParams({ client_id: CLIENT, ...fields }),
})

const MISSING = 'Bearer error="invalid_token", error_description="Missing Authorization header", resource_metadata="http://localhost:4031/.well-known/oauth-protected-resource/mcp"'

for (const [name, base] of [['off', () => off], ['on', () => on]] as const) {
  describe(`/mcp with the approval page ${name} answers as version 1.6.0 did`, () => {
    it('protected resource metadata', async () => {
      const res = await get(base(), '/.well-known/oauth-protected-resource/mcp')
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('etag'), 'W/"9c-bgkbBdGG69Xl7d9CTKfQdJgBYKQ"')
      assert.equal(await res.text(), '{"resource":"http://localhost:4031/mcp","authorization_servers":["http://localhost:4031/"],"scopes_supported":["openid","profile","email","offline_access"]}')
      assert.equal((await get(base(), '/.well-known/oauth-protected-resource')).status, 404)
    })

    it('authorization server metadata', async () => {
      const res = await get(base(), '/.well-known/oauth-authorization-server')
      assert.equal(await res.text(), '{"issuer":"http://localhost:4031/","authorization_endpoint":"http://localhost:4031/authorize","response_types_supported":["code"],"code_challenge_methods_supported":["S256"],"token_endpoint":"http://localhost:4031/token","token_endpoint_auth_methods_supported":["client_secret_post","none"],"grant_types_supported":["authorization_code","refresh_token"],"scopes_supported":["openid","profile","email","offline_access"],"registration_endpoint":"http://localhost:4031/register"}')
    })

    it('401 header and body', async () => {
      for (const method of ['POST', 'GET', 'DELETE']) {
        const res = await get(base(), '/mcp', { method })
        assert.equal(res.status, 401)
        assert.equal(res.headers.get('www-authenticate'), MISSING)
        assert.equal(await res.text(), '{"error":"invalid_token","error_description":"Missing Authorization header"}')
      }
      const basic = await get(base(), '/mcp', { method: 'POST', headers: { authorization: 'Basic x' } })
      assert.equal(basic.headers.get('www-authenticate'), MISSING.replace('Missing Authorization header', "Invalid Authorization header format, expected 'Bearer TOKEN'"))
    })

    it('browsers at / go to the docs', async () => {
      const res = await get(base(), '/', { headers: { accept: 'text/html' } })
      assert.equal(res.status, 301)
      assert.equal(res.headers.get('location'), 'https://messengerflow.com/docs/integrations/mcp-server')
    })
  })
}

describe('the short address', () => {
  it('has its own metadata, and its 401 points there', async () => {
    const res = await get(off, '/', { method: 'POST' })
    assert.equal(res.status, 401)
    const url = res.headers.get('www-authenticate')!.match(/resource_metadata="([^"]+)"/)![1]!
    assert.equal(url, `${ISSUER}/.well-known/oauth-protected-resource/root`)
    const metadata = await (await get(off, new URL(url).pathname)).json() as any
    assert.equal(metadata.resource, `${ISSUER}/`)
    assert.deepEqual(metadata.authorization_servers, [`${ISSUER}/`])
    assert.equal((await get(off, '/', { method: 'DELETE' })).status, 401)
    assert.equal((await get(off, '/', { headers: { accept: 'text/event-stream' } })).status, 401)
  })

  it('opens, uses and closes a session like /mcp', async () => {
    for (const path of ['/', '/mcp']) {
      const opened = await rpc(off, path, keycloakToken, INITIALIZE)
      assert.equal(opened.status, 200)
      const session = opened.headers.get('mcp-session-id')!
      assert.match(await (await rpc(off, path, keycloakToken, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, session)).text(), /view_accounts/)
      const closed = await get(off, path, { method: 'DELETE', headers: { authorization: `Bearer ${keycloakToken}`, 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' } })
      assert.equal(closed.status, 200)
    }
  })
})

describe('authorize', () => {
  it('goes to Keycloak while the setting is off', async () => {
    const res = await get(off, `/authorize?${authorize()}`)
    assert.equal(res.status, 302)
    assert.match(res.headers.get('location')!, /\/realms\/r\/protocol\/openid-connect\/auth\?client_id=messengerflow-mcp/)
  })

  it('goes to the app page with every field intact when it is on', async () => {
    const sent = authorize()
    for (const res of [
      await get(on, `/authorize?${sent}`),
      await get(on, '/authorize', { method: 'POST', headers: FORM, body: sent }),
    ]) {
      assert.equal(res.status, 302)
      const url = new URL(res.headers.get('location')!)
      assert.equal(url.origin + url.pathname, APPROVAL)
      assert.deepEqual([...url.searchParams].sort(), [...sent].sort())
    }
  })

  it('keeps repeated fields so the app can refuse them, and never goes anywhere else', async () => {
    const res = await get(on, `/authorize?${authorize()}&redirect_uri=https%3A%2F%2Fevil.test`)
    const url = new URL(res.headers.get('location')!)
    assert.equal(url.origin, 'https://app.test')
    assert.equal(url.searchParams.getAll('redirect_uri').length, 2)
  })
})

for (const [name, base] of [['off', () => off], ['on', () => on]] as const) {
  describe(`tokens with the setting ${name}`, () => {
    it('new codes and refresh tokens go to the app', async () => {
      const res = await token(base(), { grant_type: 'authorization_code', code: 'mfac_ok', code_verifier: 'v', redirect_uri: CALLBACK })
      assert.equal((await res.json() as any).access_token, 'mfat_one')
      assert.deepEqual(JSON.parse(calls.at(-1)!.body), { grant_type: 'authorization_code', client_id: CLIENT, code: 'mfac_ok', code_verifier: 'v', redirect_uri: CALLBACK })
      assert.equal((await token(base(), { grant_type: 'refresh_token', refresh_token: 'mfrt_ok' })).status, 200)
      assert.deepEqual(calls.map(c => c.path), ['/api/v1/assistants/token', '/api/v1/assistants/token'])
    })

    it('a refused code or refresh token is invalid_grant', async () => {
      for (const fields of [{ grant_type: 'authorization_code', code: 'mfac_bad', code_verifier: 'v' }, { grant_type: 'refresh_token', refresh_token: 'mfrt_bad' }]) {
        const res = await token(base(), fields as any)
        assert.equal(res.status, 400)
        assert.equal((await res.json() as any).error, 'invalid_grant')
      }
    })

    it('an app that is down does not end the connection', async () => {
      appDown = true
      assert.equal((await token(base(), { grant_type: 'refresh_token', refresh_token: 'mfrt_ok' })).status, 500)
      assert.equal((await rpc(base(), '/mcp', 'mfat_one', INITIALIZE)).status, 500)
    })

    it('Keycloak codes, refresh tokens and access tokens still work', async () => {
      for (const fields of [{ grant_type: 'authorization_code', code: 'kc-code', code_verifier: 'v' }, { grant_type: 'refresh_token', refresh_token: 'kc-refresh' }]) {
        const res = await token(base(), fields as any)
        assert.equal((await res.json() as any).access_token, keycloakToken)
      }
      assert.ok(calls.every(c => c.path === '/realms/r/protocol/openid-connect/token'))
      assert.equal((await rpc(base(), '/mcp', keycloakToken, INITIALIZE)).status, 200)
    })
  })
}

describe('an open session', () => {
  it('stops on the next request after the assistant is disconnected', async () => {
    live.add('mfat_open')
    const session = (await rpc(on, '/mcp', 'mfat_open', INITIALIZE)).headers.get('mcp-session-id')!
    const list = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'view_campaigns', arguments: { action: 'list' } } }
    const answer = await rpc(on, '/mcp', 'mfat_open', list, session)
    assert.equal(answer.status, 200)
    await answer.text()
    assert.ok(calls.some(c => c.path === '/api/v1/campaigns' && c.authorization === 'Bearer mfat_open'))
    live.delete('mfat_open')
    assert.equal((await rpc(on, '/mcp', 'mfat_open', list, session)).status, 401)
  })
})
