/**
 * The name and avatar fields a Better Auth route writes from the body (update-user, sign-up, first code or link
 * sign-in) get the bounds of the profile schema, checked before the route runs; the profile form and the invitation
 * sign-up take the same bounds.
 */
import { describe, test, expect } from '@jest/globals'
import { profileInputProblem, profileInputPlugin, isOwnAvatar } from '@/core/lib/auth/profile-input-plugin'
import { profileSchema, partialProfileSchema } from '@/core/lib/validation'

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

describe('profile form schemas', () => {
  test('refuse names over 100 characters', () => {
    const base = { firstName: 'Ana', lastName: 'Diaz', country: '', timezone: '', language: 'en' }
    expect(profileSchema.safeParse(base).success).toBe(true)
    expect(profileSchema.safeParse({ ...base, firstName: long(101) }).success).toBe(false)
    expect(partialProfileSchema.safeParse({ lastName: long(101) }).success).toBe(false)
  })
})
