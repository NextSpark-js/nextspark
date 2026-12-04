/**
 * The name and avatar fields a Better Auth route writes from the body (update-user, sign-up, first code or link
 * sign-in) get the bounds of the profile schema, checked before the route runs (PATCH /api/user/profile has the same
 * bounds: tests/jest/api/input-validation/user-routes.test.ts).
 */
import { describe, test, expect } from '@jest/globals'
import { profileInputProblem, profileInputPlugin } from '@/core/lib/auth/profile-input-plugin'
import { isOwnAvatar } from '@/core/lib/users/schema'

const long = (n: number) => 'A'.repeat(n)

describe('profileInputProblem', () => {
  test('a first or last name over 100 characters, or a name over 200, is refused', () => {
    expect(profileInputProblem({ firstName: long(10000) })).toMatch(/firstName/)
    expect(profileInputProblem({ lastName: long(101) })).toMatch(/lastName/)
    expect(profileInputProblem({ name: long(201) })).toMatch(/name/)
    expect(profileInputProblem({ firstName: 1 })).toMatch(/text/)
  })

  test('names within the bounds, empty names and bodies without the fields pass', () => {
    expect(profileInputProblem({ firstName: long(100), lastName: long(100), name: long(200) })).toBeNull()
    expect(profileInputProblem({ name: '' })).toBeNull()
    expect(profileInputProblem({ email: 'a@b.c', password: 'x' })).toBeNull()
    expect(profileInputProblem(undefined)).toBeNull()
  })

  test('the avatar is an image of this app or nothing', () => {
    expect(profileInputProblem({ image: 'https://x.supabase.co/a.png' })).toMatch(/image/)
    expect(profileInputProblem({ image: '//evil.example/a.png' })).toMatch(/image/)
    expect(profileInputProblem({ image: 'javascript:alert(1)' })).toMatch(/image/)
    expect(profileInputProblem({ image: '/api/v1/media/files/a.png' })).toBeNull()
    expect(profileInputProblem({ image: null })).toBeNull()
    expect(profileInputProblem({ image: '' })).toBeNull()
  })

  test('a URL on the app origin is accepted', () => {
    const previous = process.env.NEXT_PUBLIC_APP_URL
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com'
    try {
      expect(isOwnAvatar('https://app.example.com/uploads/a.png')).toBe(true)
      expect(isOwnAvatar('https://other.example.com/uploads/a.png')).toBe(false)
    } finally {
      if (previous === undefined) delete process.env.NEXT_PUBLIC_APP_URL
      else process.env.NEXT_PUBLIC_APP_URL = previous
    }
  })
})

describe('isOwnAvatar: a URL the configured media storage returns for its own objects', () => {
  const S3 = {
    STORAGE_DRIVER: 's3', S3_ENDPOINT: 'https://s3.example.org', S3_REGION: 'us-east-1', S3_BUCKET: 'media',
    S3_ACCESS_KEY_ID: 'AKIDSECRETVALUE1', S3_SECRET_ACCESS_KEY: 'very-secret-value-2', S3_PUBLIC_URL: 'https://cdn.example.org/media',
  }
  const NAME = '1700000000000_0123456789abcdef0123456789abcdef.png'
  const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv

  test('S3: its public URL, or its bucket when private; not another bucket or host', () => {
    expect(isOwnAvatar(`https://cdn.example.org/media/uploads/${NAME}`, env(S3))).toBe(true)
    expect(isOwnAvatar(`https://cdn.example.org/other/uploads/${NAME}`, env(S3))).toBe(false)
    expect(isOwnAvatar(`https://elsewhere.example/uploads/${NAME}`, env(S3))).toBe(false)
    const priv = env({ ...S3, STORAGE_S3_PRIVATE: 'true' })
    expect(isOwnAvatar(`https://media.s3.example.org/uploads/${NAME}`, priv)).toBe(true)
    expect(isOwnAvatar(`https://other.s3.example.org/uploads/${NAME}`, priv)).toBe(false)
  })

  test("Vercel Blob: its token's store; not another account's store", () => {
    const blob = env({ STORAGE_DRIVER: 'vercel-blob', BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_mystore_secretpart123' })
    expect(isOwnAvatar(`https://mystore.public.blob.vercel-storage.com/uploads/temp/${NAME}`, blob)).toBe(true)
    expect(isOwnAvatar(`https://otherstore.public.blob.vercel-storage.com/uploads/temp/${NAME}`, blob)).toBe(false)
  })

  test('local: its files route, a path of the app; no storage host is added', () => {
    const local = env({ STORAGE_DRIVER: 'local', UPLOADS_DIR: '/srv/uploads' })
    expect(isOwnAvatar(`/api/v1/media/files/${NAME}`, local)).toBe(true)
    expect(isOwnAvatar(`https://cdn.example.org/media/uploads/${NAME}`, local)).toBe(false)
  })

  test('no storage configured, or a misconfigured one: only the app itself', () => {
    expect(isOwnAvatar(`https://cdn.example.org/media/uploads/${NAME}`, env({ NODE_ENV: 'production' }))).toBe(false)
    expect(isOwnAvatar(`https://cdn.example.org/media/uploads/${NAME}`, env({ STORAGE_DRIVER: 's3' }))).toBe(false)
  })
})

describe('profileInputPlugin', () => {
  const [hook] = profileInputPlugin().hooks!.before!

  test('matches a body with a profile field, on any route', () => {
    expect(hook.matcher({ path: '/update-user', body: { firstName: 'a' } } as never)).toBe(true)
    expect(hook.matcher({ path: '/sign-up/email', body: { image: null } } as never)).toBe(true)
    expect(hook.matcher({ path: '/sign-in/email', body: { email: 'a@b.c' } } as never)).toBe(false)
  })

  test('refuses with a 400 before the route runs', async () => {
    await expect(hook.handler({ path: '/update-user', body: { firstName: long(10000) } } as never)).rejects.toMatchObject({
      status: 'BAD_REQUEST',
      body: expect.objectContaining({ code: 'INVALID_PROFILE_FIELD' }),
    })
    await expect(hook.handler({ path: '/update-user', body: { firstName: 'Ana' } } as never)).resolves.toBeUndefined()
  })
})
