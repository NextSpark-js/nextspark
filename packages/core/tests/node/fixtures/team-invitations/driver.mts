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
  | { method: 'CREATE'; path: string; actor: { id: string; email: string }; teamId: string; input: unknown; emailFails?: boolean }

const CORE_SRC = new URL('../../../../src/', import.meta.url)
const listRoute = await import(new URL('routes/api/v1/team-invitations/route.ts', CORE_SRC).href)
const teamInvitationsRoute = await import(new URL('routes/api/v1/teams/[teamId]/invitations/route.ts', CORE_SRC).href)
const membersRoute = await import(new URL('routes/api/v1/teams/[teamId]/members/route.ts', CORE_SRC).href)
const { TeamInvitationService } = await import(new URL('lib/services/team-invitation.service.ts', CORE_SRC).href)
const { auth } = await import(new URL('lib/auth.ts', CORE_SRC).href)
const { EmailFactory } = await import(new URL('lib/email/factory.ts', CORE_SRC).href)

async function run(step: Step) {
  if (step.method === 'CREATE') {
    if (step.emailFails) EmailFactory.getInstance = () => ({ send: async () => ({ success: false, error: 'mail down' }) })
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
  } else {
    credential = { authorization: `Bearer ${step.key}` }
  }
  const request = new NextRequest(url, {
    method: step.method,
    headers: { 'content-type': 'application/json', ...credential },
    body: !('body' in step) || step.body === undefined ? undefined : JSON.stringify(step.body),
  })
  // /api/v1/team-invitations, /api/v1/teams/<teamId>/invitations or /api/v1/teams/<teamId>/members
  const [, , , , teamId, kind] = url.pathname.split('/')
  const module = teamId === undefined ? listRoute : kind === 'members' ? membersRoute : teamInvitationsRoute
  const response: Response = await module[step.method](request, { params: Promise.resolve({ teamId }) })
  const text = await response.text()
  let body: unknown
  try { body = JSON.parse(text) } catch { body = text }
  return { status: response.status, body, cacheControl: response.headers.get('cache-control') }
}

for (const step of JSON.parse(process.env.TEAM_INVITATIONS_STEPS!) as Step[]) {
  console.log(`RESULT ${JSON.stringify({ method: step.method, path: step.path, ...(await run(step)) })}`)
}
process.exit(0)
