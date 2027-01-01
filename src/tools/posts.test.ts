import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'

process.env.MESSENGERFLOW_API_KEY ??= 'mf_test'

const ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const JOB = 'bbbbbbbb-0000-4000-8000-000000000002'
const realFetch = globalThis.fetch
let calls: Array<{ method: string, path: string, query: string, body?: unknown }>
let reply: { status: number, body: unknown }

beforeEach(() => {
  calls = []
  reply = { status: 200, body: { data: {} } }
  globalThis.fetch = (async (url: string | URL, init: RequestInit = {}) => {
    const { pathname, search } = new URL(url)
    calls.push({
      method: init.method ?? 'GET', path: pathname.slice(pathname.indexOf('/accounts/')), query: search,
      ...(init.body ? { body: JSON.parse(String(init.body)) } : {}),
    })
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch })

async function registered() {
  const { registerPostsTools } = await import('./posts.js')
  let args: any[] = []
  registerPostsTools({ tool: (...given: any[]) => { if (given[0] === 'manage_posts') args = given } } as any)
  return { name: args[0], description: args[1] as string, schema: z.object(args[2]), hints: args[3], handler: args[4] }
}

async function call(input: Record<string, unknown>) {
  return (await registered()).handler(input)
}

test('reads and lists posts', async () => {
  await call({ action: 'read_posts', id: ID })
  await call({ action: 'read_posts', id: ID, data: { from: '2026-10-01', to: '2026-11-30' } })
  await call({ action: 'list_posts', id: ID })
  await call({ action: 'list_posts', id: ID, data: { limit: 200, offset: 50 } })
  assert.deepEqual(calls, [
    { method: 'POST', path: `/accounts/${ID}/posts`, query: '', body: {} },
    { method: 'POST', path: `/accounts/${ID}/posts`, query: '', body: { from: '2026-10-01', to: '2026-11-30' } },
    { method: 'GET', path: `/accounts/${ID}/posts`, query: '?limit=50&offset=0' },
    { method: 'GET', path: `/accounts/${ID}/posts`, query: '?limit=200&offset=50' },
  ])
})

test('reads by dates only', async () => {
  for (const data of [{ all: true }, { post_ids: ['pfbid1'] }, { before: '2026-01-01', limit: 5 }]) {
    assert.equal((await call({ action: 'read_posts', id: ID, data })).isError, true)
  }
  assert.equal(calls.length, 0)
})

test('previews a selection without confirming anything', async () => {
  const selections = [{ post_ids: ['pfbid1'] }, { before: '2026-01-01' }, { after: '2026-01-01' }, { from: '2026-01-01', to: '2026-02-01' }, { all: true }]
  for (const data of selections) await call({ action: 'preview_delete', id: ID, data })
  assert.deepEqual(calls, selections.map(body => ({ method: 'POST', path: `/accounts/${ID}/posts/delete`, query: '', body })))
})

test('does not preview without a selection', async () => {
  for (const data of [undefined, {}, { confirm: true }]) {
    assert.equal((await call({ action: 'preview_delete', id: ID, data })).isError, true)
  }
  assert.equal(calls.length, 0)
})

test('confirms only a preview the user agreed to', async () => {
  for (const data of [undefined, { confirm: true }, { job_id: JOB }, { job_id: JOB, confirm: false }, { job_id: JOB, confirm: 'true' },
    { job_id: JOB, confirm: true, all: true }]) {
    assert.equal((await call({ action: 'confirm_delete', id: ID, data })).isError, true)
  }
  assert.equal(calls.length, 0)

  await call({ action: 'confirm_delete', id: ID, data: { job_id: JOB, confirm: true } })
  assert.deepEqual(calls, [{ method: 'POST', path: `/accounts/${ID}/posts/jobs/${JOB}/confirm`, query: '' }])
})

test('checks and stops a job', async () => {
  for (const action of ['get_job', 'stop_job']) {
    assert.equal((await call({ action, id: ID })).isError, true)
    await call({ action, id: ID, data: { job_id: JOB } })
  }
  assert.deepEqual(calls.map(c => [c.method, c.path]), [
    ['GET', `/accounts/${ID}/posts/jobs/${JOB}`], ['POST', `/accounts/${ID}/posts/jobs/${JOB}/stop`],
  ])
})

test('passes a refusal on in words', async () => {
  reply = { status: 409, body: { message: 'This preview has expired or was already used. Make a new preview.' } }
  const refused = await call({ action: 'confirm_delete', id: ID, data: { job_id: JOB, confirm: true } })
  assert.equal(refused.isError, true)
  assert.match(refused.content[0].text, /Make a new preview/)
})

test('is marked destructive and rejects unknown fields', async () => {
  const { name, hints, schema, description } = await registered()
  assert.equal(name, 'manage_posts')
  assert.equal(hints.destructiveHint, true)
  assert.equal(schema.safeParse({ action: 'preview_delete', id: ID, data: { older_than: '2026-01-01' } }).success, false)
  assert.equal(schema.safeParse({ action: 'confirm_delete', id: ID, data: { job_id: 'x', confirm: true } }).success, false)
  assert.match(description, /Use all only when the user asked for exactly that/)
})
