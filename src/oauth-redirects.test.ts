import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import express from 'express'
import { authorizationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js'
import { statelessClientsStore as store } from './oauth-clients.js'

const OLD_ID = '0f961a9a-dc63-4275-8c50-cbf3346a4590'
let server: Server
let base: string

before(async () => {
  const app = express()
  const provider = {
    clientsStore: store,
    authorize: async (_client: unknown, params: { redirectUri: string }, res: express.Response) => {
      res.redirect(params.redirectUri)
    },
  }
  app.use('/authorize', authorizationHandler({ provider: provider as any, rateLimit: false }))
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()) })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/authorize`
})

after(() => { server.close() })

async function authorize(clientId: string, redirectUri: string) {
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    code_challenge: 'challenge',
    code_challenge_method: 'S256',
  })
  const response = await fetch(`${base}?${query}`, { redirect: 'manual' })
  return { status: response.status, location: response.headers.get('location') }
}

async function register(redirectUri: string) {
  const client = await store.registerClient!({ redirect_uris: [redirectUri] } as any)
  return client.client_id
}

test('a client on the user\'s computer can come back on another port', async () => {
  const id = await register('http://localhost:4000/callback')
  assert.deepEqual(await authorize(id, 'http://localhost:58689/callback'), {
    status: 302,
    location: 'http://localhost:58689/callback',
  })
})

test('an id issued before the current scheme can return to the user\'s computer or to Claude', async () => {
  for (const uri of [
    'http://localhost:58689/callback',
    'http://127.0.0.1:58689/callback',
    'http://localhost:3334/oauth/callback',
    'https://claude.ai/api/mcp/auth_callback',
  ]) {
    assert.equal((await authorize(OLD_ID, uri)).status, 302, uri)
  }
})

test('any other address is still refused', async () => {
  const local = await register('http://localhost:4000/callback')
  const web = await register('https://example.com/callback')
  for (const [id, uri] of [
    [OLD_ID, 'https://example.com/callback'],
    [OLD_ID, 'http://localhost.example.com/callback'],
    [OLD_ID, 'http://localhost@example.com/callback'],
    [OLD_ID, 'http://localhost:4000/other'],
    [local, 'https://localhost:4000/callback'],
    [local, 'http://localhost:4000/other'],
    [local, 'http://example.com:4000/callback'],
    [web, 'https://example.com:8443/callback'],
  ]) {
    assert.equal((await authorize(id, uri)).status, 400, uri)
  }
})
