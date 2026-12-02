/**
 * Picks the sign-in provider from .env, like services/aiClient.ts picks the AI.
 * Components and stores only call getAuthProvider(); they never import a provider directly.
 */
import { AUTH_BASE_URL, AUTH_PROVIDER } from '../services/config'
import { createLocalProvider } from './localProvider'
import { createPurdueProvider } from './purdueProvider'
import { createServerProvider } from './serverProvider'
import type { AuthProvider } from './types'

export * from './types'

let instance: AuthProvider | null = null

export function getAuthProvider(): AuthProvider {
  if (!instance) {
    instance =
      AUTH_PROVIDER === 'purdue' ? createPurdueProvider({ baseUrl: AUTH_BASE_URL })
      : AUTH_PROVIDER === 'server' ? createServerProvider({ baseUrl: AUTH_BASE_URL })
      : createLocalProvider()
  }
  return instance
}

/** Test seam. */
export function setAuthProvider(provider: AuthProvider | null) {
  instance = provider
}
