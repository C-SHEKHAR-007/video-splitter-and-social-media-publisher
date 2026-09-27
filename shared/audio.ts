/** Loudness buckets per second in AudioLevels. */
export const LEVELS_PER_SECOND = 50

/** RMS loudness of the source audio: one byte per 20 ms, 0 = −80 dBFS or quieter, 255 = 0 dBFS. */
export interface AudioLevels {
  levels: Uint8Array
  perSecond: number
}

export function levelToDb(level: number): number {
  return (level / 255) * 80 - 80
}
