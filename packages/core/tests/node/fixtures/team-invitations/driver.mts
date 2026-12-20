/**
 * Runs the requests of TEAM_INVITATIONS_STEPS through core's real invitation routes (real API-key authentication,
 * membership, permissions and database access, no mocks) and prints one `RESULT <json>` line per step. A `CREATE`
 * step runs TeamInvitationService.create, with a mail provider that fails when `emailFails` is set.
 * Started by team-invitations-list.test.ts under tsx with this folder's tsconfig.
 */
import { createHmac } from 'node:crypto'
import { NextRequest } from 'next/server'

type Step =
  | { method: 'GET' | 'POST' | 'DELETE'; path: string; key: string; body?: unknown }
  // a real Better Auth session of `userId` (a row in `session` and its signed cookie), in place of an API key
  | { method: 'GET'; path: string; sessionOf: string }
  // no credential: the invitee of signup-with-invite has no session yet
  | { method: 'POST'; path: string; anon: true; body?: unknown }
  // the steps at once, on separate connections: the body is the list of their results
  | { method: 'ALL'; path: string; steps: Step[] }
  | { method: 'CREATE'; path: string; actor: { id: string; email: string }; teamId: string; input: unknown; emailFails?: boolean }

const CORE_SRC = new URL('../../../../src/', import.meta.url)
const listRoute = await import(new URL('routes/api/v1/team-invitations/route.ts', CORE_SRC).href)
const teamInvitationsRoute = await import(new URL('routes/api/v1/teams/[teamId]/invitations/route.ts', CORE_SRC).href)
const tokenRoute = await import(new URL('routes/api/v1/team-invitations/[token]/route.ts', CORE_SRC).href)
const acceptRoute = await import(new URL('routes/api/v1/team-invitations/[token]/accept/route.ts', CORE_SRC).href)
const declineRoute = await import(new URL('routes/api/v1/team-invitations/[token]/decline/route.ts', CORE_SRC).href)
const teamRoute = await import(new URL('routes/api/v1/teams/[teamId]/route.ts', CORE_SRC).href)
const membersRoute = await import(new URL('routes/api/v1/teams/[teamId]/members/route.ts', CORE_SRC).href)
const teamsRoute = await import(new URL('routes/api/v1/teams/route.ts', CORE_SRC).href)
const signupWithInviteRoute = await import(new URL('routes/api/v1/auth/signup-with-invite/route.ts', CORE_SRC).href)
const { TeamInvitationService } = await import(new URL('lib/services/team-invitation.service.ts', CORE_SRC).href)
const { auth } = await import(new URL('lib/auth.ts', CORE_SRC).href)
const { sentMails } = await import(new URL('tests/node/fixtures/team-invitations/email-registry.ts', new URL('../../../../', import.meta.url)).href)
const { EmailFactory } = await import(new URL('lib/email/factory.ts', CORE_SRC).href)

let mailFails = false
EmailFactory.getInstance = () => ({ send: async () => (mailFails ? { success: false, error: 'mail down' } : { success: true }) })

async function run(step: Step): Promise<{ status: number; body: unknown; cacheControl?: string | null }> {
  if (step.method === 'ALL') {
    const results = await Promise.all(step.steps.map(inner => run(inner)))
    return { status: 200, body: results }
  }
  sentMails.length = 0
  mailFails = false
  if (step.method === 'CREATE') {
    mailFails = !!step.emailFails
    try {
      const result = await TeamInvitationService.create({ teamId: step.teamId, actor: step.actor, input: step.input })
      return { status: result.success ? 200 : result.status, body: result }
    } catch (error) {
      return { status: 500, body: { error: (error as Error).message } }
    }
  }
  const url = new URL(`http://localhost${step.path}`)
  let credential: Record<string, string>
  if ('sessionOf' in step) {
    const context = await auth.$context
    const session = await context.internalAdapter.createSession(step.sessionOf)
    const signature = createHmac('sha256', context.secret).update(session.token).digest('base64')
    credential = { cookie: `better-auth.session_token=${encodeURIComponent(`${session.token}.${signature}`)}` }
  } else if ('anon' in step) {
    credential = {}
  } else {
    credential = { authorization: `Bearer ${step.key}` }
  }
  const request = new NextRequest(url, {
    method: step.method,
    headers: { 'content-type': 'application/json', ...credential },
    body: !('body' in step) || step.body === undefined ? undefined : JSON.stringify(step.body),
  })
  // /api/v1/team-invitations, /api/v1/team-invitations/<token>[/accept|/decline],
  // /api/v1/teams/<teamId> (the team itself), /api/v1/teams/<teamId>/invitations or /api/v1/teams/<teamId>/members
  const [, , , area, id, kind] = url.pathname.split('/')
  const module = area === 'auth' ? signupWithInviteRoute : area === 'teams' && id === undefined ? teamsRoute : area === 'team-invitations'
    ? id === undefined ? listRoute : kind === 'accept' ? acceptRoute : kind === 'decline' ? declineRoute : tokenRoute
    : kind === 'members' ? membersRoute : kind === undefined ? teamRoute : teamInvitationsRoute
  const response: Response = await module[step.method](request, { params: Promise.resolve(area !== 'teams' ? { token: id } : { teamId: id }) })
  const text = await response.text()
  let body: unknown
  try { body = JSON.parse(text) } catch { body = text }
  return { status: response.status, body, cacheControl: response.headers.get('cache-control') }
}

for (const step of JSON.parse(process.env.TEAM_INVITATIONS_STEPS!) as Step[]) {
  const result = await run(step)
  console.log(`RESULT ${JSON.stringify({ method: step.method, path: step.path, ...result, mails: [...sentMails] })}`)
}
process.exit(0)
