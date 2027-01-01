import { OAuthTokensSchema, type OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { InvalidGrantError, InvalidTokenError, TooManyRequestsError } from '@modelcontextprotocol/sdk/server/auth/errors.js'
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import { config } from './config.js'

const TIMEOUT_MS = 15_000

export const isConnectionToken = (token: string) => token.startsWith('mfat_')
export const isConnectionCode = (code: string) => code.startsWith('mfac_')
export const isConnectionRefreshToken = (token: string) => token.startsWith('mfrt_')

async function requestTokens(body: Record<string, string | undefined>): Promise<OAuthTokens> {
  const response = await fetch(`${config.baseUrl}/assistants/token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (response.status === 400) throw new InvalidGrantError('This connection is not valid anymore. Connect again.')
  if (response.status === 429) throw new TooManyRequestsError('Too many requests. Try again in a minute.')
  if (!response.ok) throw new Error(`Token request failed (${response.status})`)
  return OAuthTokensSchema.parse(await response.json())
}

export function exchangeConnectionCode(clientId: string, code: string, verifier?: string, redirectUri?: string) {
  return requestTokens({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri })
}

export function refreshConnection(clientId: string, refreshToken: string) {
  return requestTokens({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken })
}

// Asked on every request and never cached, so a disconnected assistant stops at once, open sessions included.
export async function verifyConnectionToken(token: string): Promise<AuthInfo> {
  const response = await fetch(`${config.baseUrl}/assistants/session`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (response.status === 401) throw new InvalidTokenError('Token is invalid or expired')
  if (!response.ok) throw new Error(`Token check failed (${response.status})`)
  const session = await response.json() as { client_id: string; scope: string; expires_at: number }
  return { token, clientId: session.client_id, scopes: session.scope.split(' ').filter(Boolean), expiresAt: session.expires_at }
}
