import { expect, it } from 'vitest'
import { mergeTARequest } from '../taRequest'
import { DEFAULT_CONTEXT } from '../../data/labCatalog'
it('upgrades to safety while preserving original request time and location', () => {
  const original = mergeTARequest(null, 'manual', DEFAULT_CONTEXT)
  const upgraded = mergeTARequest(original, 'safety', { ...DEFAULT_CONTEXT, stationId: 'another-bench' })
  expect(upgraded.reason).toBe('safety')
  expect(upgraded.at).toBe(original.at)
  expect(upgraded.context?.stationId).toBe(DEFAULT_CONTEXT.stationId)
  expect(mergeTARequest(upgraded, 'manual', DEFAULT_CONTEXT).reason).toBe('safety')
})
