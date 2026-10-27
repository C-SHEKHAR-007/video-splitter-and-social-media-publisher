import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Mock Azure Blob Storage (tests, and REEL_MOCK_META=1): blobs in memory, every request checked the way
 * Azure checks a service SAS, written from Azure's rules independently of core/hosting/azure.ts so a
 * signing mistake there fails here. Nothing leaves the machine.
 */

/** The account mock mode uses (a made-up key). */
export const MOCK_AZURE = {
  accountName: 'mockreel',
  key: Buffer.from('reel-studio-mock-azure-account-key-0123456789abcdef').toString('base64'),
  get connectionString() {
    return `DefaultEndpointsProtocol=https;AccountName=${this.accountName};AccountKey=${this.key};EndpointSuffix=core.windows.net`
  },
}

export interface MockBlob {
  data: Buffer
  modified: Date
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const error = (status: number, code: string) =>
  new Response(
    `<?xml version="1.0" encoding="utf-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`,
    {
      status,
      headers: { 'x-ms-error-code': code },
    },
  )

export function createMockAzure(opts: {
  accountName: string
  key: string
  container?: string
  now?: () => Date
}) {
  const blobs = new Map<string, MockBlob>()
  const now = opts.now ?? (() => new Date())

  /** Whether a URL carries a valid SAS granting `permission` for its resource. */
  function verify(url: URL, permission: string, resource?: 'b' | 'c'): boolean {
    const q = url.searchParams
    const get = (k: string) => q.get(k) ?? ''
    const [sv, st, se, sr, sp, spr, sig] = [
      get('sv'),
      get('st'),
      get('se'),
      get('sr'),
      get('sp'),
      get('spr'),
      get('sig'),
    ]
    if (!sig || !sp.includes(permission) || (resource && sr !== resource)) return false
    const t = now().getTime()
    if ((st && Date.parse(st) > t) || !(Date.parse(se) > t)) return false
    if (spr === 'https' && url.protocol !== 'https:') return false
    const [, container = '', ...rest] = decodeURIComponent(url.pathname).split('/')
    const canonical = `/blob/${opts.accountName}/${container}${sr === 'b' ? `/${rest.join('/')}` : ''}`
    const toSign = `${sp}\n${st}\n${se}\n${canonical}\n\n\n${spr}\n${sv}\n${sr}\n\n\n\n\n\n\n`
    const want = createHmac('sha256', Buffer.from(opts.key, 'base64')).update(toSign, 'utf8').digest()
    const got = Buffer.from(sig, 'base64')
    return got.length === want.length && timingSafeEqual(got, want)
  }

  async function handle(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : input.toString())
    if (url.host !== `${opts.accountName}.blob.core.windows.net`) return error(400, 'InvalidUri')
    const [, container = '', ...rest] = decodeURIComponent(url.pathname).split('/')
    const name = rest.join('/')
    if (opts.container && container !== opts.container) return error(404, 'ContainerNotFound')
    const method = (init.method ?? 'GET').toUpperCase()

    if (!name && url.searchParams.get('comp') === 'list') {
      if (!verify(url, 'l', 'c')) return error(403, 'AuthenticationFailed')
      const prefix = url.searchParams.get('prefix') ?? ''
      const items = [...blobs.entries()]
        .filter(([n]) => n.startsWith(prefix))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(
          ([n, b]) =>
            `<Blob><Name>${xml(n)}</Name><Properties><Last-Modified>${b.modified.toUTCString()}</Last-Modified><Content-Length>${b.data.length}</Content-Length></Properties></Blob>`,
        )
      return new Response(
        `<?xml version="1.0" encoding="utf-8"?><EnumerationResults><Blobs>${items.join('')}</Blobs><NextMarker /></EnumerationResults>`,
        { status: 200, headers: { 'content-type': 'application/xml' } },
      )
    }
    if (method === 'PUT') {
      if (!verify(url, 'w', 'b') && !verify(url, 'c', 'b')) return error(403, 'AuthenticationFailed')
      if (new Headers(init.headers).get('x-ms-blob-type') !== 'BlockBlob')
        return error(400, 'MissingRequiredHeader')
      blobs.set(name, {
        data: Buffer.from(await new Response(init.body ?? null).arrayBuffer()),
        modified: now(),
      })
      return new Response(null, { status: 201 })
    }
    if (method === 'DELETE') {
      if (!verify(url, 'd', 'b')) return error(403, 'AuthenticationFailed')
      if (!blobs.delete(name)) return error(404, 'BlobNotFound')
      return new Response(null, { status: 202 })
    }
    if (method === 'GET' || method === 'HEAD') {
      if (!verify(url, 'r', 'b')) return error(403, 'AuthenticationFailed')
      const b = blobs.get(name)
      if (!b) return error(404, 'BlobNotFound')
      return new Response(method === 'HEAD' ? null : new Uint8Array(b.data), {
        status: 200,
        headers: { 'content-length': String(b.data.length) },
      })
    }
    return error(405, 'UnsupportedHttpVerb')
  }

  return {
    blobs,
    verify,
    handle,
    deps: { fetch: handle as typeof fetch },
  }
}
