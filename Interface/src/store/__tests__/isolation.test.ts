/**
 * End-to-end isolation on one shared computer: two students sign in and out in turn,
 * each sees only their own chats, and each gets their history back after signing in again.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import type { AIClient } from '../../services/aiClient'

// The stores read localStorage when they load, so provide one before importing them.
const ls = new Map<string, string>()
;(globalThis as { localStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> }).localStorage = {
  getItem: (k) => ls.get(k) ?? null,
  setItem: (k, v) => void ls.set(k, v),
  removeItem: (k) => void ls.delete(k),
}

const fakeAI: AIClient = {
  mode: 'mock',
  ask: async (p, { onChunk }) => {
    onChunk(`echo: ${p.query}`)
    return { responseId: 'r1', hintContent: `echo: ${p.query}`, socraticQuestions: [] }
  },
}

let session: typeof import('../useSessionStore').useSessionStore
let auth: typeof import('../useAuthStore').useAuthStore

beforeAll(async () => {
  ;(await import('../../services/aiClient')).setAIClient(fakeAI)
  session = (await import('../useSessionStore')).useSessionStore
  auth = (await import('../useAuthStore')).useAuthStore
})

const studentTexts = () => session.getState().messages.filter((m) => m.role === 'student').map((m) => m.content)
const signInAs = async (email: string) => {
  auth.getState().completeSignIn({ id: email, email, courseIds: [], source: 'local' })
  await session.persist.rehydrate()
}

describe('per-student chat isolation', () => {
  it('keeps Alice’s and Bob’s chats apart and restores each after sign-in', async () => {
    await signInAs('alice@purdue.edu')
    await session.getState().sendQuery('Alice question about the DMM', 'free')
    expect(studentTexts()).toEqual(['Alice question about the DMM'])

    await auth.getState().signOut()
    expect(studentTexts()).toEqual([])

    await signInAs('bob@purdue.edu')
    expect(studentTexts()).toEqual([]) // Bob does not see Alice's chat
    await session.getState().sendQuery('Bob question about the relay', 'free')
    const bobStudentId = session.getState().studentId

    await auth.getState().signOut()
    await signInAs('alice@purdue.edu')
    expect(studentTexts()).toEqual(['Alice question about the DMM']) // Alice gets hers back, without Bob's
    expect(session.getState().studentId).not.toBe(bobStudentId)

    await auth.getState().signOut()
    await signInAs('bob@purdue.edu')
    expect(studentTexts()).toEqual(['Bob question about the relay'])

    expect([...ls.keys()].filter((k) => k.startsWith('ai-ta-session-v1')).sort()).toEqual([
      'ai-ta-session-v1:alice@purdue.edu',
      'ai-ta-session-v1:bob@purdue.edu',
    ])
  })

  it('keeps archived sessions (the dashboard history) per student too', async () => {
    await auth.getState().signOut()
    await signInAs('alice@purdue.edu')
    session.getState().resetSession() // archive Alice's chat
    const aliceArchive = session.getState().archive.map((a) => a.sessionId)
    expect(aliceArchive).toHaveLength(1)

    await auth.getState().signOut()
    await signInAs('bob@purdue.edu')
    expect(session.getState().archive.map((a) => a.sessionId)).not.toContain(aliceArchive[0])
  })
})
