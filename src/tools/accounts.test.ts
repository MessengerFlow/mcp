import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

process.env.MESSENGERFLOW_API_KEY ??= 'mf_test'

const ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const realFetch = globalThis.fetch
let calls: Array<{ method: string, path: string, query: string, body?: unknown }>
let reply: { status: number, body: unknown }

beforeEach(() => {
  calls = []
  reply = { status: 200, body: { data: {} } }
  globalThis.fetch = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({
      method: init.method ?? 'GET', path: new URL(url).pathname, query: new URL(url).search,
      ...(init.body ? { body: JSON.parse(String(init.body)) } : {}),
    })
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch })

async function call(input: Record<string, unknown>) {
  const { registerAccountTools } = await import('./accounts.js')
  let handler: any
  registerAccountTools({ tool: (...args: any[]) => { handler = args.at(-1) } } as any)
  return handler(input)
}

test('creates a shared link only after the user confirmed', async () => {
  for (const data of [undefined, {}, { confirm: 'true' }]) {
    const refused = await call({ action: 'create_shared_link', id: ID, data })
    assert.equal(refused.isError, true)
  }
  assert.equal(calls.length, 0)

  reply.body = { data: { url: 'https://app.test/session#token' } }
  const created = await call({ action: 'create_shared_link', id: ID, data: { confirm: true } })
  assert.match(created.content[0].text, /session#token/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'POST')
  assert.match(calls[0].path, new RegExp(`/accounts/${ID}/session-link$`))
})

test('turns an active link off only when told to replace it', async () => {
  await call({ action: 'create_shared_link', id: ID, data: { confirm: true } })
  await call({ action: 'create_shared_link', id: ID, data: { confirm: true, replace: 'yes' } })
  await call({ action: 'create_shared_link', id: ID, data: { confirm: true, replace: true } })
  assert.deepEqual(calls.map(c => c.body), [{ replace: false }, { replace: false }, { replace: true }])
})

test('reads and revokes the shared link', async () => {
  await call({ action: 'get_shared_link', id: ID })
  await call({ action: 'revoke_shared_link', id: ID })
  assert.deepEqual(calls.map(c => c.method), ['GET', 'DELETE'])
  assert.ok(calls.every(c => c.path.endsWith(`/accounts/${ID}/session-link`)))
})

test('reads the health of every account, or of one', async () => {
  reply.body = { data: { overview: { total: 1, needs_user: 0, waiting: 1, off: 0, healthy: 0 }, accounts: [{ id: ID, status: 'waiting' }] } }
  const all = await call({ action: 'get_health' })
  await call({ action: 'get_health', id: ID })
  assert.deepEqual(JSON.parse(all.content[0].text), reply.body)
  assert.ok(calls.every(c => c.method === 'GET' && c.path.endsWith('/accounts/health')))
  assert.deepEqual(calls.map(c => c.query), ['', `?id=${ID}`])
})

test('passes on that an account was not found', async () => {
  reply = { status: 404, body: { message: 'Account not found' } }
  const missing = await call({ action: 'get_health', id: ID })
  assert.equal(missing.isError, true)
  assert.match(missing.content[0].text, /Account not found/)
})

test('needs an account id', async () => {
  for (const action of ['create_shared_link', 'get_shared_link', 'revoke_shared_link']) {
    assert.equal((await call({ action, data: { confirm: true } })).isError, true)
  }
  assert.equal(calls.length, 0)
})

test('passes on why a link was refused', async () => {
  for (const [status, message] of [
    [403, 'Activate a plan to share access to this account.'],
    [409, 'Sign in to this account once yourself before sharing it.'],
  ] as const) {
    reply = { status, body: { message } }
    const refused = await call({ action: 'create_shared_link', id: ID, data: { confirm: true } })
    assert.equal(refused.isError, true)
    assert.ok(refused.content[0].text.includes(message))
  }
})
