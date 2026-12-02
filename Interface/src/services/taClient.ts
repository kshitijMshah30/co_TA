export type AlertStatus = 'open' | 'acknowledged' | 'in_progress' | 'resolved'
export type Severity = 'normal' | 'elevated' | 'safety'
export interface Intervention {
  id: string
  sessionId: string
  severity: Severity
  reason: string
  status: AlertStatus
  createdAt: number
  owner: string | null
  note: string
  version: number
}
export interface TASession {
  id: string
  student: string
  bench: string
  step: string
  activity: 'active' | 'offline' | 'not_started'
  lastActivity: number | null
  outcome: string
  measurements: string
  messages: { author: 'student' | 'ai'; text: string; at: number }[]
}
export interface TASnapshot {
  sessions: TASession[]
  alerts: Intervention[]
  updatedAt: number
}
export interface TAClient {
  snapshot(): Promise<TASnapshot>
  update(id: string, version: number, status: AlertStatus, note?: string): Promise<TASnapshot>
  simulate(): Promise<TASnapshot>
}
export function transitionAlert(
  alert: Intervention,
  version: number,
  status: AlertStatus,
  actor: string,
  note = '',
): Intervention {
  if (version !== alert.version) throw new Error('Request changed. Refresh and try again.')
  if (alert.status === 'resolved') throw new Error('Request already resolved.')
  if (alert.owner && alert.owner !== actor) throw new Error('Another TA owns this request.')
  if (status === 'open' || (status === 'acknowledged' && alert.status !== 'open'))
    throw new Error('Invalid status change.')
  if (status === 'resolved' && (alert.status !== 'in_progress' || !note.trim()))
    throw new Error('Claim this request and add a resolution note first.')
  return { ...alert, status, owner: actor, note: note.trim(), version: alert.version + 1 }
}
export function sortAlerts(alerts: Intervention[]) {
  const priority = { safety: 0, elevated: 1, normal: 2 }
  return [...alerts].sort(
    (a, b) =>
      Number(a.status === 'resolved') - Number(b.status === 'resolved') ||
      priority[a.severity] - priority[b.severity] ||
      a.createdAt - b.createdAt,
  )
}
/** Synthetic records only. This adapter never reads actual student localStorage. */
export function createMockTAClient(): TAClient {
  const now = Date.now()
  let nextAlert = 3
  const rows = [
    [
      'Student 01',
      'Bench 03',
      'Current measurement',
      'The resistor smells hot. Should I keep measuring?',
      'Turn the supply off and ask a human TA to check the circuit.',
      'Supply: 5 V · Current: 210 mA',
    ],
    [
      'Student 02',
      'Bench 07',
      'Ohm’s law sweep',
      'I moved the probe but still read zero current.',
      'A human TA can help check the meter fuse and series connection.',
      'Current: 0 mA',
    ],
    [
      'Student 03',
      'Bench 02',
      'Circuit setup',
      'Could a TA check my wiring before I power on?',
      'Keep the supply off while you wait for a wiring check.',
      'Supply: off',
    ],
    [
      'Student 04',
      'Bench 05',
      'Voltage measurement',
      'The reading now matches my prediction.',
      'Record the measurement and explain why the change helped.',
      'Voltage: 2.4 V',
    ],
    ['Student 05', 'Bench 09', 'Unknown', '', '', 'No measurements'],
  ]
  let state: TASnapshot = {
    updatedAt: now,
    sessions: rows.map((r, i) => ({
      id: `demo-session-${i + 1}`,
      student: r[0],
      bench: r[1],
      step: r[2],
      activity: i === 4 ? 'not_started' : i === 3 ? 'offline' : 'active',
      lastActivity: i === 4 ? null : now - (i + 1) * 60000,
      outcome: i === 3 ? 'Student reported solved' : 'Not confirmed',
      measurements: r[5],
      messages: r[3]
        ? [
            { author: 'student', text: r[3], at: now - (i + 1) * 60000 },
            { author: 'ai', text: r[4], at: now - (i + 1) * 60000 + 1000 },
          ]
        : [],
    })),
    alerts: (['safety', 'elevated', 'normal'] as const).map((severity, i) => ({
      id: `demo-alert-${i}`,
      sessionId: `demo-session-${i + 1}`,
      severity,
      reason: ['Hot component reported', 'AI recommends intervention', 'Student requested a wiring check'][i],
      status: 'open',
      createdAt: now - (i + 2) * 60000,
      owner: null,
      note: '',
      version: 1,
    })),
  }
  const snapshot = () => structuredClone(state)
  return {
    async snapshot() {
      return snapshot()
    },
    async update(id, version, status, note) {
      const alert = state.alerts.find((a) => a.id === id)
      if (!alert) throw new Error('Request not found.')
      const updated = transitionAlert(alert, version, status, 'Demo TA', note)
      state = { ...state, updatedAt: Date.now(), alerts: state.alerts.map((a) => (a.id === id ? updated : a)) }
      return snapshot()
    },
    async simulate() {
      if (!state.alerts.some((a) => a.sessionId === 'demo-session-4' && a.status !== 'resolved')) {
        state.alerts.push({
          id: `demo-alert-${nextAlert++}`,
          sessionId: 'demo-session-4',
          severity: 'normal',
          reason: 'Student requested a follow-up check',
          status: 'open',
          createdAt: Date.now(),
          owner: null,
          note: '',
          version: 1,
        })
      }
      state.updatedAt = Date.now()
      return snapshot()
    },
  }
}
