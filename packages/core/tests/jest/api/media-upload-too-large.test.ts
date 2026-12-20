/**
 * #656 - an upload over the size limit answers 413, code FILE_TOO_LARGE, with a message and `details.maxSize` that name the
 * limit. A body too big to be read whole (the server stops at the body limit of its proxy, which next.config.mjs sets to the
 * biggest file the media config allows plus 1 MB, and Next.js to 10 MB when it is not set; #660) fails to parse like a
 * malformed one and used to answer "Request body must be multipart/form-data" (415).
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals'

const mockAuthenticateRequest = jest.fn()
const mockResolveTeamContext = jest.fn()
const mockCheckPermission = jest.fn()
const mockPut = jest.fn()
const mediaConfig: { value: Record<string, unknown> | undefined } = { value: undefined }

jest.mock('@nextsparkjs/core/lib/api/auth/dual-auth', () => ({
  authenticateRequest: mockAuthenticateRequest,
  createAuthFailureResponse: jest.fn(),
  resolveTeamContext: mockResolveTeamContext,
}))
jest.mock('@nextsparkjs/core/lib/api/helpers', () => ({
  createApiResponse: (data: unknown) => Response.json(data),
  createApiError: (message: string, status: number, details?: unknown, code?: string) => Response.json({ message, details, code }, { status }),
}))
jest.mock('@nextsparkjs/core/lib/api/rate-limit', () => ({ withRateLimitTier: (handler: unknown) => handler }))
jest.mock('@nextsparkjs/core/lib/permissions/check', () => ({ checkPermission: mockCheckPermission }))
jest.mock('@nextsparkjs/core/lib/config/config-sync', () => ({ get MEDIA_CONFIG() { return mediaConfig.value } }))
jest.mock('@nextsparkjs/core/lib/services/media.service', () => ({ MediaService: { create: jest.fn() } }))
jest.mock('@vercel/blob', () => ({ put: mockPut }))
jest.mock('fs/promises', () => ({ writeFile: jest.fn(), mkdir: jest.fn() }))

import { POST } from '@/app/api/v1/media/upload/route'

const MB = 1024 * 1024
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** A request whose body cannot be read as a form, and that declared `contentLength` bytes. */
const unreadable = (contentLength?: number) => POST({
  headers: new Headers(contentLength == null ? {} : { 'content-length': String(contentLength) }),
  formData: jest.fn().mockRejectedValue(new TypeError('Failed to parse body as FormData.')),
} as never)

/** A request that carries one file of `size` bytes. */
const withFile = (type: string, size: number) => {
  const bytes = new Uint8Array(size)
  bytes.set(PNG_HEAD)
  const file = Object.assign(new File([bytes], 'big.png', { type }), { arrayBuffer: jest.fn().mockResolvedValue(bytes.buffer) })
  return POST({ headers: new Headers(), formData: jest.fn().mockResolvedValue({ getAll: () => [file] }) } as never)
}

beforeEach(() => {
  jest.clearAllMocks()
  mediaConfig.value = undefined
  process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_test'
  mockAuthenticateRequest.mockResolvedValue({ success: true, user: { id: 'user-1' } })
  mockResolveTeamContext.mockResolvedValue('team-1')
  mockCheckPermission.mockResolvedValue(true)
  mockPut.mockResolvedValue({ url: 'https://blob.example/upload.png' })
})

describe('POST /api/v1/media/upload over the limit', () => {
  it('a body that cannot be read and declared more than the biggest limit is 413 and names the limit, not "multipart"', async () => {
    const response = await unreadable(25 * MB)
    expect(response.status).toBe(413)
    const body = await response.json() as { message: string; code: string; details: { maxSize: string } }
    expect(body.code).toBe('FILE_TOO_LARGE')
    expect(body.details.maxSize).toBe('10MB')
    expect(body.message).toContain('10MB')
    expect(body.message).not.toMatch(/multipart/i)
  })

  it('a video allowed above 10 MB: 413 above the biggest limit, and above 10 MB when the proxy has not been raised to it', async () => {
    mediaConfig.value = { maxSizeMB: 10, maxSizeVideoMB: 50 }
    expect((await (await unreadable(80 * MB)).json() as { details: { maxSize: string } }).details.maxSize).toBe('50MB')
    const response = await unreadable(11 * MB)
    expect(response.status).toBe(413)
    expect((await response.json() as { code: string; details: { maxSize: string } })).toMatchObject({ code: 'FILE_TOO_LARGE', details: { maxSize: '10MB' } })
  })

  it('a project whose types are all allowed less than 10 MB names that smaller limit', async () => {
    mediaConfig.value = { maxSizeMB: 5 }
    const response = await unreadable(6 * MB)
    expect(response.status).toBe(413)
    expect((await response.json() as { details: { maxSize: string } }).details.maxSize).toBe('5MB')
  })

  it('a file of a type allowed 50 MB that reaches the handler is judged by its own limit (50 MB), not 10', async () => {
    mediaConfig.value = { maxSizeMB: 10, maxSizeVideoMB: 50 }
    expect((await withFile('video/mp4', 12 * MB)).status).not.toBe(413)
    expect((await withFile('image/png', 12 * MB)).status).toBe(413)
  })

  it('a body that cannot be read and is small, or declares no size, is still 415 "multipart"', async () => {
    for (const declared of [1024, undefined]) {
      const response = await unreadable(declared)
      expect(response.status).toBe(415)
      expect((await response.json() as { code: string }).code).toBe('UNSUPPORTED_MEDIA_TYPE')
    }
  })

  it('a file over the limit of its type is 413 FILE_TOO_LARGE with the limit, and is not stored', async () => {
    const response = await withFile('image/png', 10 * MB + 1)
    expect(response.status).toBe(413)
    const body = await response.json() as { message: string; code: string; details: { maxSize: string } }
    expect(body).toMatchObject({ code: 'FILE_TOO_LARGE', details: { maxSize: '10MB' } })
    expect(body.message).toContain('Maximum size is 10MB')
    expect(mockPut).not.toHaveBeenCalled()
  })

  it('a file of exactly the limit is stored', async () => {
    expect((await withFile('image/png', 10 * MB)).status).toBe(200)
    expect(mockPut).toHaveBeenCalledTimes(1)
  })
})
