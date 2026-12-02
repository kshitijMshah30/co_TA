import { describe, expect, it } from 'vitest'
import { createMockTAClient, sortAlerts, transitionAlert, type Intervention } from '../taClient'

describe('TA preview interventions', () => {
  it('requires ownership, current version, and a note to resolve', () => {
    const alert: Intervention = {
      id: 'a',
      sessionId: 's',
      severity: 'safety',
      reason: 'test',
      status: 'open',
      createdAt: 1,
      owner: null,
      note: '',
      version: 1,
    }
    expect(() => transitionAlert(alert, 1, 'resolved', 'TA', 'checked')).toThrow()
    const claimed = transitionAlert(alert, 1, 'in_progress', 'TA')
    expect(() => transitionAlert(claimed, 1, 'resolved', 'TA', 'checked')).toThrow(/changed/)
    expect(() => transitionAlert(claimed, 2, 'resolved', 'Other TA', 'checked')).toThrow(/owns/)
    expect(() => transitionAlert(claimed, 2, 'resolved', 'TA', ' ')).toThrow(/note/)
    const resolved = transitionAlert(claimed, 2, 'resolved', 'TA', 'Power removed and wiring checked.')
    expect(resolved.status).toBe('resolved')
    expect(() => transitionAlert(resolved, 3, 'open', 'TA')).toThrow(/resolved/)
  })
  it('deduplicates repeated requests and allows a new incident after resolution', async () => {
    const client = createMockTAClient()
    const first = await client.simulate()
    expect((await client.simulate()).alerts).toHaveLength(first.alerts.length)
    const alert = first.alerts.at(-1)!
    await client.update(alert.id, 1, 'in_progress')
    await client.update(alert.id, 2, 'resolved', 'Checked the measurement.')
    expect((await client.simulate()).alerts).toHaveLength(first.alerts.length + 1)
  })
  it('returns independent snapshots and sorts safety before ordinary requests', async () => {
    const client = createMockTAClient()
    const snapshot = await client.snapshot()
    expect(sortAlerts(snapshot.alerts)[0].severity).toBe('safety')
    snapshot.alerts.length = 0
    expect((await client.snapshot()).alerts).toHaveLength(3)
  })
})
