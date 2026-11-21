import { describe, expect, it } from 'vitest'
import { episodeOf, groupSeries, seriesOf, seriesStem, type SeriesMember } from '@shared/series'

const file = (id: number, filename: string, source: SeriesMember['source'] = null): SeriesMember => ({
  id,
  filename,
  source,
})

describe('series', () => {
  it('takes the episode number (and a copy marker) off the name', () => {
    expect(seriesStem('🍳Time‑Travel Chef Builds Her Poor Family’s Fortune_part_06 (2).mp4')).toBe(
      '🍳Time‑Travel Chef Builds Her Poor Family’s Fortune',
    )
    expect(seriesStem('Kismat_ki_aankhe_part_12.mp4')).toBe('Kismat_ki_aankhe')
    expect(seriesStem('Kismat_ki_aankhe 3.mp4')).toBe('Kismat_ki_aankhe')
    expect(seriesStem('Show - Episode 4.mov')).toBe('Show')
    expect(seriesStem('S1 E05.mp4')).toBe('S1')
    expect(seriesStem('Rampart 3.mp4')).toBe('Rampart')
    expect(seriesStem('intro.mp4')).toBe('intro')
    expect(seriesStem('2024.mp4')).toBe('2024')
  })

  it('names and keys a series; exported parts go by their project', () => {
    expect(seriesOf(file(1, 'Kismat_ki_aankhe_part_1.mp4'))).toEqual({
      key: 'n:kismat_ki_aankhe',
      name: 'Kismat ki aankhe',
    })
    expect(seriesOf(file(2, 'part-1.mp4', { project: 'projects/Morning Show', part: 1 }))).toEqual({
      key: 'p:projects/Morning Show',
      name: 'Morning Show',
    })
    expect(episodeOf(file(3, 'x_part_09 (2).mp4'))).toBe(9)
    expect(episodeOf(file(4, 'part-1.mp4', { project: 'p', part: 7 }))).toBe(7)
  })

  it('groups parts into series in episode order; lone videos stay apart', () => {
    const { series, single } = groupSeries([
      file(1, 'Kismat_ki_aankhe_part_10.mp4'),
      file(2, 'Kismat_ki_aankhe_part_2.mp4'),
      file(3, 'kismat_ki_aankhe_part_1 (2).mp4'),
      file(4, 'Chef_part_01.mp4'),
      file(5, 'Chef_part_02.mp4'),
      file(6, 'holiday.mp4'),
    ])
    expect(series.map((s) => [s.name, s.members.map((m) => m.id)])).toEqual([
      ['Chef', [4, 5]],
      ['Kismat ki aankhe', [3, 2, 1]],
    ])
    expect(single.map((v) => v.id)).toEqual([6])
  })
})
