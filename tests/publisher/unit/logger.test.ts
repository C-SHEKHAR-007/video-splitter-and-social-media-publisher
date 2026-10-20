import { describe, expect, it } from 'vitest'
import { createLogger } from '../../../electron/publisher/core/utils/logger.js'

function capture() {
  const lines: string[] = []
  return { sink: (line: string) => lines.push(line), text: () => lines.join('') }
}

describe('logger', () => {
  it('never writes tokens or secrets', () => {
    const out = capture()
    const logger = createLogger({ level: 'info', sink: out.sink })
    logger.info(
      {
        access_token: 'EAAB-secret-1',
        pageAccessToken: 'EAAB-secret-2',
        request: { headers: 'x', access_token: 'EAAB-secret-3', Authorization: 'OAuth EAAB-secret-4' },
        appSecret: 'shh',
        videoId: 42,
      },
      'publishing',
    )
    const text = out.text()
    expect(text).not.toMatch(/EAAB-secret|shh/)
    expect(text).toContain('[REDACTED]')
    expect(text).toContain('"videoId":42')
  })

  it('writes one JSON object per line with level, time and message; children keep their bindings', () => {
    const out = capture()
    const logger = createLogger({ level: 'info', sink: out.sink }).child({ op: 'publish', token: 'EAAB-x' })
    logger.warn('slow upload')
    logger.debug({ ignored: true }, 'below the level')
    const [line, ...rest] = out.text().trim().split('\n')
    expect(rest).toEqual([])
    expect(JSON.parse(line ?? '{}')).toMatchObject({
      level: 40,
      op: 'publish',
      token: '[REDACTED]',
      msg: 'slow upload',
    })
  })
})
