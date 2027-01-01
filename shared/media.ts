/** Frame rate as an exact fraction, e.g. 30000/1001 for 29.97 fps. */
export interface FpsFraction {
  num: number
  den: number
}

export type ColorSpace = 'bt709' | 'bt601' | 'bt2020' | 'unknown'
export type ColorRange = 'tv' | 'pc' | 'unknown'

/** HDR transfer: HLG (iPhone, most phones) or PQ (HDR10). Null for SDR. */
export type Hdr = 'hlg' | 'pq' | null

/** Result of probing a media file with ffprobe (PLAN §5). */
export interface MediaInfo {
  width: number // display dims (after rotation + SAR)
  height: number
  duration: number // seconds
  fps: FpsFraction // avg_frame_rate
  frameCount: number
  isVfr: boolean
  hasAudio: boolean
  videoCodec: string
  colorSpace: ColorSpace
  colorRange: ColorRange
  hdr: Hdr
  sizeBytes: number
  /**
   * Seconds from the start of the file to the video's first frame (0 for most files). Frame n is at
   * `videoStart + n / fps`; ffmpeg seeks count from the start of the file.
   */
  videoStart?: number
}
