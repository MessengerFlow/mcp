import { randomUUID } from 'node:crypto'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js'
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js'
import { metadataHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/metadata.js'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { OAuthTokensSchema } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import type { OAuthServerProvider, AuthorizationParams } from '@modelcontextprotocol/sdk/server/auth/provider.js'
import { InvalidGrantError } from '@modelcontextprotocol/sdk/server/auth/errors.js'
import type { OAuthClientInformationFull, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import express, { type Request, type Response } from 'express'
import { approvalRedirect } from './approval.js'
import { exchangeConnectionCode, isConnectionCode, isConnectionRefreshToken, refreshConnection } from './connections.js'
import { tokenStore, verifyAccessToken } from './auth.js'
import { createServer } from './server.js'
import { statelessClientsStore } from './oauth-clients.js'

const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM_URL || 'https://auth.messengerflow.com/realms/messengerflow'
const KEYCLOAK_CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID || 'messengerflow-mcp'

const DOCS_URL = 'https://messengerflow.com/docs/integrations/mcp-server'
const ROOT_METADATA_PATH = '/.well-known/oauth-protected-resource/root'
const ALLOWED_SCOPES = ['openid', 'profile', 'email', 'offline_access']

async function assertTokenResponse(response: globalThis.Response, step: string) {
  if (response.ok) return
  const text = await response.text()
  if (response.status === 400 || response.status === 401) {
    throw new InvalidGrantError(`${step} was rejected. Sign in again.`)
  }
  throw new Error(`${step} failed (${response.status}): ${text}`)
}

class RemoteOAuthProvider implements OAuthServerProvider {
  skipLocalPkceValidation = true

  get clientsStore() {
    return statelessClientsStore
  }

  async authorize(_client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
    const url = new URL(`${KEYCLOAK_REALM}/protocol/openid-connect/auth`)
    const searchParams = new URLSearchParams({
      client_id: KEYCLOAK_CLIENT_ID,
      response_type: 'code',
      redirect_uri: params.redirectUri,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
    })
    if (params.state) searchParams.set('state', params.state)
    const scopes = params.scopes?.filter(s => ALLOWED_SCOPES.includes(s))
    if (scopes?.length) searchParams.set('scope', scopes.join(' '))
    url.search = searchParams.toString()
    res.redirect(url.toString())
  }

  async challengeForAuthorizationCode() {
    return ''
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    codeVerifier?: string,
    redirectUri?: string,
  ): Promise<OAuthTokens> {
    if (isConnectionCode(authorizationCode)) {
      return exchangeConnectionCode(client.client_id, authorizationCode, codeVerifier, redirectUri)
    }
    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: KEYCLOAK_CLIENT_ID,
      code: authorizationCode,
    })
    if (codeVerifier) params.set('code_verifier', codeVerifier)
    if (redirectUri) params.set('redirect_uri', redirectUri)

    const response = await fetch(`${KEYCLOAK_REALM}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })
    await assertTokenResponse(response, 'Token exchange')
    return OAuthTokensSchema.parse(await response.json())
  }

  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
    scopes?: string[],
  ): Promise<OAuthTokens> {
    if (isConnectionRefreshToken(refreshToken)) return refreshConnection(client.client_id, refreshToken)
    const params = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: KEYCLOAK_CLIENT_ID,
      refresh_token: refreshToken,
    })
    if (scopes?.length) params.set('scope', scopes.join(' '))

    const response = await fetch(`${KEYCLOAK_REALM}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })
    await assertTokenResponse(response, 'Token refresh')
    return OAuthTokensSchema.parse(await response.json())
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    return verifyAccessToken(token)
  }
}

const transports = new Map<string, StreamableHTTPServerTransport>()

export async function closeTransports() {
  for (const [, transport] of transports) await transport.close().catch(() => {})
}

function sendSessionNotFound(res: Response) {
  res.status(404).json({
    jsonrpc: '2.0',
    error: { code: -32001, message: 'Session not found' },
    id: null,
  })
}

async function handlePost(req: any, res: any) {
  const token = req.auth?.token as string | undefined
  const sessionId = req.headers['mcp-session-id'] as string | undefined

  try {
    let transport: StreamableHTTPServerTransport

    if (sessionId && !transports.has(sessionId)) {
      sendSessionNotFound(res)
      return
    }

    if (sessionId) {
      transport = transports.get(sessionId)!
    } else if (isInitializeRequest(req.body)) {
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          transports.set(sid, transport)
        },
      })
      transport.onclose = () => {
        const sid = transport.sessionId
        if (sid) transports.delete(sid)
      }
      const server = createServer()
      await server.connect(transport)
    } else {
      res.status(400).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Bad Request: Initialize a session first' },
        id: null,
      })
      return
    }

    await tokenStore.run(token!, () => transport.handleRequest(req, res, req.body))
  } catch (error) {
    console.error('MCP request error:', error)
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal server error' },
        id: null,
      })
    }
  }
}

async function handleSession(req: any, res: any) {
  const token = req.auth?.token as string | undefined
  const sessionId = req.headers['mcp-session-id'] as string | undefined
  const transport = sessionId ? transports.get(sessionId) : undefined
  if (!transport) {
    sendSessionNotFound(res)
    return
  }
  await tokenStore.run(token!, () => transport.handleRequest(req, res))
}

export function createRemoteApp({ issuer, approvalUrl }: { issuer: string; approvalUrl?: string }) {
  const app = createMcpExpressApp({
    allowedHosts: ['mcp.messengerflow.com', 'localhost', '127.0.0.1'],
  })
  app.set('trust proxy', 1)

  const issuerUrl = new URL(issuer)
  const mcpServerUrl = new URL('/mcp', issuer)

  if (approvalUrl) {
    const toApproval = (source: 'query' | 'body') => (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store')
      res.redirect(302, approvalRedirect(approvalUrl, req[source]))
    }
    app.get('/authorize', toApproval('query'))
    app.post('/authorize', express.urlencoded({ extended: false, inflate: false }), toApproval('body'))
  }

  app.use(mcpAuthRouter({
    provider: new RemoteOAuthProvider(),
    issuerUrl,
    resourceServerUrl: mcpServerUrl,
    scopesSupported: ALLOWED_SCOPES,
  }))

  const authMiddleware = requireBearerAuth({
    verifier: { verifyAccessToken },
    requiredScopes: [],
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpServerUrl),
  })

  app.post('/mcp', authMiddleware, handlePost)
  app.get('/mcp', authMiddleware, handleSession)
  app.delete('/mcp', authMiddleware, handleSession)

  const rootAuth = requireBearerAuth({
    verifier: { verifyAccessToken },
    requiredScopes: [],
    resourceMetadataUrl: new URL(ROOT_METADATA_PATH, issuer).href,
  })

  // Not at /.well-known/oauth-protected-resource: a client of /mcp that looks there finds nothing
  // today and moves on, and must not be told about a resource other than the one it uses.
  app.use(ROOT_METADATA_PATH, metadataHandler({
    resource: new URL('/', issuer).href,
    authorization_servers: [issuerUrl.href],
    scopes_supported: ALLOWED_SCOPES,
  }))
  app.post('/', rootAuth, handlePost)
  app.delete('/', rootAuth, handleSession)

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n')
  })

  app.get('/', (req, res, next) => {
    if (req.headers.accept?.includes('text/event-stream')) return next()
    res.redirect(301, DOCS_URL)
  }, rootAuth, handleSession)

  return app
}
