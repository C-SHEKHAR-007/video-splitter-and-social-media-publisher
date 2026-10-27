import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  azureBlobName,
  azureDelete,
  azureListOurs,
  azurePutFile,
  azureReadUrl,
  azureSweep,
  isOurs,
  parseConnectionString,
  testAzure,
} from '../../../electron/publisher/core/hosting/azure.js'
import { createMockAzure as fakeAzure } from '../../../electron/publisher/app/mock-azure.js'

// Azure's documented development-storage (Azurite) account: a public, well-known key.
const DEV_KEY = 'Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw=='
const CONN = `DefaultEndpointsProtocol=https;AccountName=reelacct;AccountKey=${DEV_KEY};EndpointSuffix=core.windows.net`

describe('Azure Blob storage', () => {
  it('reads an account-key connection string', () => {
    const cfg = parseConnectionString(`"${CONN}"`, ' media ')
    expect(cfg).toEqual({
      accountName: 'reelacct',
      accountKey: DEV_KEY,
      container: 'media',
      prefix: 'reel-studio',
      blobEndpoint: 'https://reelacct.blob.core.windows.net',
    })
    const local = parseConnectionString(
      `AccountName=devstoreaccount1;AccountKey=${DEV_KEY};BlobEndpoint=http://127.0.0.1:10000/devstoreaccount1/`,
      'c',
    )
    expect(local.blobEndpoint).toBe('http://127.0.0.1:10000/devstoreaccount1')
    expect(() => parseConnectionString('AccountName=x;SharedAccessSignature=sv=1', 'c')).toThrow(/AccountKey/)
    expect(() => parseConnectionString(CONN, '  ')).toThrow(/container/)
  })

  it('signs a read-only link for one blob (service SAS, 2022-11-02)', () => {
    const cfg = parseConnectionString(CONN, 'media')
    const at = new Date('2026-10-27T10:00:00Z')
    const url = new URL(azureReadUrl(cfg, 'reel-studio/reel-studio-ig-7-abc.mp4', 3600, at))
    expect(url.origin + url.pathname).toBe(
      'https://reelacct.blob.core.windows.net/media/reel-studio/reel-studio-ig-7-abc.mp4',
    )
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      sv: '2022-11-02',
      st: '2026-10-27T09:55:00Z',
      se: '2026-10-27T11:00:00Z',
      sr: 'b',
      sp: 'r',
      spr: 'https',
    })
    // Checked by the fake, which verifies signatures with its own implementation of Azure's rules.
    const azure = fakeAzure({ accountName: 'reelacct', key: DEV_KEY, now: () => at })
    expect(azure.verify(url, 'r', 'b')).toBe(true)
    expect(azure.verify(url, 'w', 'b')).toBe(false)
    // Expired an hour later.
    const later = fakeAzure({
      accountName: 'reelacct',
      key: DEV_KEY,
      now: () => new Date('2026-10-27T11:00:01Z'),
    })
    expect(later.verify(url, 'r', 'b')).toBe(false)
  })

  it('only ever claims files in its folder named reel-studio-…', () => {
    const cfg = { prefix: 'reel-studio' }
    expect(isOurs(cfg, 'reel-studio/reel-studio-ig-1-ab.mp4')).toBe(true)
    expect(isOurs(cfg, 'reel-studio/reel-studio-test-1.txt')).toBe(true)
    expect(isOurs(cfg, 'reel-studio/report.pdf')).toBe(false)
    expect(isOurs(cfg, 'reel-studio/sub/reel-studio-ig-1.mp4')).toBe(false)
    expect(isOurs(cfg, 'audits/reel-studio-ig-1.mp4')).toBe(false)
    expect(isOurs(cfg, 'reel-studio-ig-1.mp4')).toBe(false)
    expect(azureBlobName(cfg, 'reel-studio-ig-1.mp4')).toBe('reel-studio/reel-studio-ig-1.mp4')
  })

  it('uploads, lists, deletes, and never touches other files in a shared container', async () => {
    const azure = fakeAzure({ accountName: 'reelacct', key: DEV_KEY, container: 'media' })
    azure.blobs.set('audits/2026/report.pdf', { data: Buffer.from('x'), modified: new Date(0) })
    azure.blobs.set('reel-studio/notes.txt', { data: Buffer.from('x'), modified: new Date(0) })
    const cfg = parseConnectionString(CONN, 'media')
    const dir = mkdtempSync(join(tmpdir(), 'azure-'))
    const file = join(dir, 'part.mp4')
    writeFileSync(file, Buffer.alloc(4096, 7))

    const stored = await azurePutFile(cfg, azureBlobName(cfg, 'reel-studio-ig-1-ab.mp4'), file, azure.deps)
    expect(stored.key).toBe('reel-studio/reel-studio-ig-1-ab.mp4')
    const fetched = await azure.deps.fetch!(stored.url)
    expect(fetched.status).toBe(200)
    expect((await fetched.arrayBuffer()).byteLength).toBe(4096)

    expect((await azureListOurs(cfg, azure.deps)).map((b) => b.name)).toEqual([
      'reel-studio/reel-studio-ig-1-ab.mp4',
    ])
    await expect(azureDelete(cfg, 'audits/2026/report.pdf', azure.deps)).rejects.toThrow(/left alone/)
    await azureDelete(cfg, stored.key, azure.deps)
    await azureDelete(cfg, stored.key, azure.deps) // already gone: fine
    expect([...azure.blobs.keys()].sort()).toEqual(['audits/2026/report.pdf', 'reel-studio/notes.txt'])
  })

  it('a read link cannot write, and a tampered link is refused', async () => {
    const azure = fakeAzure({ accountName: 'reelacct', key: DEV_KEY, container: 'media' })
    const cfg = parseConnectionString(CONN, 'media')
    const read = azureReadUrl(cfg, 'reel-studio/reel-studio-ig-1.mp4', 600)
    expect((await azure.deps.fetch!(read, { method: 'PUT', body: 'x' })).status).toBe(403)
    expect((await azure.deps.fetch!(read.replace('sp=r', 'sp=rw'))).status).toBe(403)
  })

  it('sweeps its own files older than a day, keeping posts still in flight', async () => {
    const now = new Date('2026-10-28T12:00:00Z')
    const azure = fakeAzure({ accountName: 'reelacct', key: DEV_KEY, container: 'media', now: () => now })
    const old = new Date('2026-10-26T12:00:00Z')
    azure.blobs.set('reel-studio/reel-studio-ig-1-a.mp4', { data: Buffer.alloc(100), modified: old })
    azure.blobs.set('reel-studio/reel-studio-ig-2-b.mp4', { data: Buffer.alloc(100), modified: old })
    azure.blobs.set('reel-studio/reel-studio-ig-3-c.mp4', { data: Buffer.alloc(100), modified: now })
    azure.blobs.set('audits/old-report.pdf', { data: Buffer.alloc(100), modified: old })
    const cfg = parseConnectionString(CONN, 'media')
    const result = await azureSweep(
      cfg,
      { maxAgeMs: 24 * 3600_000, keep: new Set(['reel-studio/reel-studio-ig-2-b.mp4']) },
      { ...azure.deps, now: () => now },
    )
    expect(result).toEqual({ removed: 1, bytes: 100 })
    expect([...azure.blobs.keys()].sort()).toEqual([
      'audits/old-report.pdf',
      'reel-studio/reel-studio-ig-2-b.mp4',
      'reel-studio/reel-studio-ig-3-c.mp4',
    ])
  })

  it('the connection test leaves nothing behind', async () => {
    const azure = fakeAzure({ accountName: 'reelacct', key: DEV_KEY, container: 'media' })
    const cfg = parseConnectionString(CONN, 'media')
    const { url } = await testAzure(cfg, azure.deps)
    expect(url).toMatch(
      /^https:\/\/reelacct\.blob\.core\.windows\.net\/media\/reel-studio\/reel-studio-test-\d+\.txt$/,
    )
    expect(azure.blobs.size).toBe(0)
  })

  it('reports a wrong key clearly', async () => {
    const azure = fakeAzure({ accountName: 'reelacct', key: DEV_KEY, container: 'media' })
    const wrong = parseConnectionString(
      CONN.replace(DEV_KEY, Buffer.alloc(64, 1).toString('base64')),
      'media',
    )
    await expect(testAzure(wrong, azure.deps)).rejects.toThrow(/HTTP 403 AuthenticationFailed/)
  })
})
