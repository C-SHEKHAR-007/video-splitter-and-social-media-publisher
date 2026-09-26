/** Derived from splits by computeParts() (Phase 4); never stored. */
export interface Part {
  index: number
  /** Position among included parts (1-based), or null when excluded. */
  exportNumber: number | null
  startFrame: number
  endFrame: number
  start: number
  end: number
  duration: number
  name: string
  excluded: boolean
}

export interface PartMeta {
  name?: string
  excluded?: boolean
}
