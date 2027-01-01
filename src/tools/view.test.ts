import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createServer as createHttpServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

const ID = '11111111-1111-4111-8111-111111111111'
const ARGS = { id: ID, query: 'x', data: {} }
const sent: { method: string; url: string }[] = []
let http: Server
let client: Client
let tools: Awaited<ReturnType<Client['listTools']>>['tools']

const actionsOf = (name: string): string[] => (tools.find(t => t.name === name)!.inputSchema.properties as any).action.enum

before(async () => {
  http = createHttpServer((req, res) => {
    sent.push({ method: req.method!, url: req.url! })
    const csv = req.url!.endsWith('/export')
    res.writeHead(200, { 'content-type': csv ? 'text/csv' : 'application/json' }).end(csv ? 'id,name\n1,A\n' : '{"data":{}}')
  })
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve))
  process.env.MESSENGERFLOW_BASE_URL = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api/v1`
  process.env.MESSENGERFLOW_API_KEY = 'mf_test'
  const { createServer } = await import('../server.js')
  const [a, b] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'test', version: '1' })
  await createServer().connect(a)
  await client.connect(b)
  tools = (await client.listTools()).tools
})
after(async () => {
  await client.close()
  http.close()
})

const call = async (name: string, action: string) => {
  sent.length = 0
  const fields = (tools.find(t => t.name === name)!.inputSchema.properties as any)
  const args: Record<string, unknown> = { action }
  for (const [key, value] of Object.entries(ARGS)) if (key in fields) args[key] = value
  if (action === 'get_job') args.data = { job_id: ID }
  const result = await client.callTool({ name, arguments: args })
  return { error: result.isError, text: JSON.stringify(result.content), sent: [...sent] }
}

describe('tools that only look', () => {
  it('are the ones marked read only, and every tool says what it is', () => {
    const readOnly = tools.filter(t => t.annotations?.readOnlyHint).map(t => t.name).sort()
    assert.deepEqual(readOnly, ['get_analytics', 'view_accounts', 'view_campaigns', 'view_inbox', 'view_leads', 'view_posts', 'view_proxies', 'view_settings'])
    for (const tool of tools) assert.equal(typeof tool.annotations?.readOnlyHint, 'boolean', tool.name)
    assert.equal(tools.length, 17)
  })

  it('only read from the app, and the manage tool still answers the same call the same way', async () => {
    for (const { name } of tools.filter(t => t.name.startsWith('view_'))) {
      const manage = name.replace('view_', 'manage_')
      for (const action of actionsOf(name)) {
        const viewed = await call(name, action)
        assert.ok(!viewed.error, `${name} ${action}: ${viewed.text}`)
        for (const { method, url } of viewed.sent) {
          assert.ok(method === 'GET' || url === '/api/v1/billing/change-plan-preview', `${name} ${action} sent ${method} ${url}`)
        }
        assert.deepEqual(await call(manage, action), viewed, `${manage} ${action}`)
      }
    }
  })

  it('refuse an action that changes something', async () => {
    for (const [name, action] of [['view_accounts', 'delete'], ['view_campaigns', 'start'], ['view_inbox', 'send_message'], ['view_posts', 'confirm_delete']] as const) {
      const { error, sent: requests } = await call(name, action)
      assert.ok(error, `${name} ${action}`)
      assert.deepEqual(requests, [])
    }
  })

  it('leave every manage action in place', () => {
    assert.equal(actionsOf('manage_accounts').length, 23)
    assert.equal(actionsOf('manage_campaigns').length, 13)
    assert.equal(actionsOf('manage_leads').length, 20)
    assert.equal(actionsOf('manage_inbox').length, 9)
    assert.equal(actionsOf('manage_posts').length, 6)
    assert.equal(actionsOf('manage_proxies').length, 7)
    assert.equal(actionsOf('manage_settings').length, 19)
  })
})
