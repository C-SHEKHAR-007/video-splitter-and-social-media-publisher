import { describe, expect, it } from 'vitest'
import {
  encodeRfc3986,
  objectKey,
  presignGet,
  publicUrl,
  signedHeaders,
} from '../../../electron/publisher/core/hosting/s3.js'

// AWS's published example for SigV4 query-string signing (S3 API reference, "Authenticating Requests:
// Using Query Parameters").
const AWS_EXAMPLE = {
  endpoint: 'https://s3.amazonaws.com',
  region: 'us-east-1',
  bucket: 'examplebucket',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  virtualHosted: true,
}

describe('S3-compatible storage (SigV4)', () => {
  it('presigns a GET exactly like AWS’s documented example', () => {
    const url = presignGet(AWS_EXAMPLE, 'test.txt', 86400, new Date('2013-05-24T00:00:00Z'))
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt' +
        '?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
        '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
        '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host' +
        '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    )
  })

  it('signs headers exactly like AWS’s documented GET Object example', () => {
    const h = signedHeaders(
      AWS_EXAMPLE,
      'GET',
      new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      { Range: 'bytes=0-9' },
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      new Date('2013-05-24T00:00:00Z'),
    )
    expect(h.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    )
  })

  it('uses path-style URLs for R2 and other S3-compatible services', () => {
    const url = presignGet(
      {
        ...AWS_EXAMPLE,
        endpoint: 'https://acc123.r2.cloudflarestorage.com',
        region: 'auto',
        virtualHosted: false,
      },
      'reels/part 1.mp4',
      600,
    )
    expect(url.startsWith('https://acc123.r2.cloudflarestorage.com/examplebucket/reels/part%201.mp4?')).toBe(
      true,
    )
  })

  it('builds keys and public URLs', () => {
    expect(objectKey({ prefix: '/reel-studio/' }, 'a.mp4')).toBe('reel-studio/a.mp4')
    expect(objectKey({}, 'a.mp4')).toBe('a.mp4')
    expect(publicUrl({ ...AWS_EXAMPLE, publicBaseUrl: 'https://cdn.example.com/' }, 'x/a b.mp4')).toBe(
      'https://cdn.example.com/x/a%20b.mp4',
    )
    expect(encodeRfc3986("a!b'c(d)*")).toBe('a%21b%27c%28d%29%2A')
  })
})
