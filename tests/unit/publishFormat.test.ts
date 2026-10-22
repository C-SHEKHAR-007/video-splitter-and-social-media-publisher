import { describe, expect, it } from 'vitest'
import { resultRows } from '@/components/Publish/format'

describe('resultRows (job result in the job panel)', () => {
  it('labels keys in words and leaves out empty values', () => {
    expect(
      resultRows({ published: 0, scheduled: 3, stopped: null, rateLimited: [], ok: true, skippedIds: [4, 5] }),
    ).toEqual([
      ['Published', '0'],
      ['Scheduled', '3'],
      ['Ok', 'yes'],
      ['Skipped Ids', '2 items'],
    ])
  })

  it('summarises nested objects and handles non-objects', () => {
    expect(resultRows({ counts: { done: 2, failed: 1 } })).toEqual([['Counts', 'done: 2, failed: 1']])
    expect(resultRows('done')).toEqual([['Result', 'done']])
    expect(resultRows({ stopped: null })).toEqual([['Result', 'nothing to report']])
  })
})
