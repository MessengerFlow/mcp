import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

process.env.MESSENGERFLOW_API_KEY ??= 'mf_test'

const ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const realFetch = globalThis.fetch
let bodies: unknown[]

beforeEach(() => {
  bodies = []
  globalThis.fetch = (async (_url: string | URL, init: RequestInit = {}) => {
    bodies.push(JSON.parse(String(init.body)))
    return new Response('{"data":{}}', { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch })

test('a rescrape keeps the people in the list unless it is told to replace them', async () => {
  const { registerLeadTools } = await import('./leads.js')
  let handler: any
  registerLeadTools({ tool: (...args: any[]) => { handler = args.at(-1) } } as any)
  await handler({ action: 'rescrape', id: ID })
  await handler({ action: 'rescrape', id: ID, data: { mode: 'override' } })
  assert.deepEqual(bodies, [{ mode: 'preserve' }, { mode: 'override' }])
})
