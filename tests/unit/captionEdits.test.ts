import { describe, expect, it } from 'vitest'
import {
  hashtagCount,
  inlineTags,
  parseTags,
  planEdits,
  postedText,
  summarizeEdits,
  type EditableVideo,
} from '@shared/captionEdits'

const v = (id: number, filename: string, caption: string | null, hashtags: string[] = []): EditableVideo => ({
  id,
  filename,
  caption,
  hashtags,
  scheduledAt: null,
  source: null,
})
const keepTags = { mode: 'replace' as const, tags: [] }

describe('caption edits', () => {
  const videos = [
    v(1, 'Kismat_part_1.mp4', 'किस्मत की आँख | Part:', ['story']),
    v(2, 'Kismat_part_2.mp4', 'किस्मत की आँख | Part:', ['Story', 'hindi']),
  ]

  it('adds a numbered line at the end or start, keeping each caption', () => {
    const end = planEdits(
      videos,
      { mode: 'append', text: 'Follow for part {part}+1', numbering: { order: 'name', start: 1 } },
      keepTags,
    )
    expect(end.get(2)!.caption).toBe('किस्मत की आँख | Part:\nFollow for part 2+1')
    const startEdit = planEdits(videos, { mode: 'prepend', text: '🔥 NEW' }, keepTags)
    expect(startEdit.get(1)!.caption).toBe('🔥 NEW\nकिस्मत की आँख | Part:')
    // An empty line to add changes nothing.
    expect(summarizeEdits(planEdits(videos, { mode: 'append', text: '  ' }, keepTags)).changed).toBe(0)
  })

  it('finds and replaces (case-insensitive unless asked), numbering the replacement', () => {
    const r = planEdits(
      videos,
      { mode: 'find', find: 'part:', text: 'Part: {part}', numbering: { order: 'name', start: 1 } },
      keepTags,
    )
    expect([r.get(1)!.caption, r.get(2)!.caption]).toEqual([
      'किस्मत की आँख | Part: 1',
      'किस्मत की आँख | Part: 2',
    ])
    const strict = planEdits(videos, { mode: 'find', find: 'part:', text: 'X', matchCase: true }, keepTags)
    expect(strict.get(1)!.captionChanged).toBe(false)
    // Special characters are plain text.
    const dots = planEdits([v(3, 'a.mp4', 'a.b.c')], { mode: 'find', find: '.', text: '-' }, keepTags)
    expect(dots.get(3)!.caption).toBe('a-b-c')
  })

  it('adds and removes hashtags without duplicates, ignoring case', () => {
    const add = planEdits(videos, { mode: 'replace', text: '' }, { mode: 'add', tags: ['story', 'kahani'] })
    expect(add.get(1)!.hashtags).toEqual(['story', 'kahani'])
    expect(add.get(2)!.hashtags).toEqual(['Story', 'hindi', 'kahani'])
    const remove = planEdits(videos, { mode: 'replace', text: '' }, { mode: 'remove', tags: ['STORY'] })
    expect(remove.get(2)!.hashtags).toEqual(['hindi'])
    expect(remove.get(2)!.captionChanged).toBe(false)
  })

  it('checks the limits: 2,200 characters and 30 hashtags (those in the caption count too)', () => {
    expect(parseTags('#story, #Hindi kahani')).toEqual(['story', 'Hindi', 'kahani'])
    expect(inlineTags('The end #story #कहानी')).toEqual(['story', 'कहानी'])
    expect(postedText('Hello', ['a', 'b'])).toBe('Hello\n\n#a #b')
    expect(hashtagCount('Hello #a', ['A', 'b'])).toBe(2)
    const many = Array.from({ length: 29 }, (_, i) => `t${i}`)
    const r = planEdits([v(4, 'x.mp4', 'Watch #one #two', many)], { mode: 'replace', text: '' }, keepTags)
    expect(r.get(4)!.tooManyTags).toBe(true)
    const long = planEdits([v(5, 'y.mp4', null)], { mode: 'replace', text: 'x'.repeat(2201) }, keepTags)
    expect(summarizeEdits(long)).toEqual({ changed: 1, tooLong: 1, tooManyTags: 0 })
  })

  it('fills {name} and {label} per video (series name, part label)', () => {
    const vids = [
      v(1, 'Kismat_ki_aankhe_part_3.mp4', null),
      {
        ...v(2, 'part-1.mp4', null),
        source: { part: 1, total: 5, project: 'projects/Morning show', label: 'Intro' },
      },
    ]
    const r = planEdits(vids, { mode: 'replace', text: '{name} — {label}' }, keepTags)
    expect(r.get(1)!.caption).toBe('Kismat ki aankhe — Part 3')
    expect(r.get(2)!.caption).toBe('Morning show — Intro')
  })
})
