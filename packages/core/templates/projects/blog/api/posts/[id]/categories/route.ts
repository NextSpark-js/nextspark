/**
 * Categories of a post (Blog Theme)
 *
 * The entity API of posts does not write the `post_categories` table that links a post to the team's `categories`, so the
 * editor reads and replaces them here.
 *
 * GET /api/posts/{id}/categories -> { data: string[] } (the category ids)
 * PUT /api/posts/{id}/categories  { categoryIds: string[] } replaces them with the ones given
 *
 * Both need a session or an API key, the team (x-team-id) and the posts permission there (posts.read, posts.update).
 * Only categories of that team are linked; an id of another team is ignored.
 */
import { NextRequest, NextResponse } from 'next/server'
import { queryWithRLS, mutateWithRLS } from '@nextsparkjs/core/lib/db'
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import { checkPermission } from '@nextsparkjs/core/lib/permissions/check'
import { revalidateTag } from '@nextsparkjs/core/lib/cache/revalidate-tag'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { corsPreflight } from '@nextsparkjs/core/lib/api/cors-response'

const MAX_CATEGORIES = 20

type Context = { params: Promise<{ id: string }> }

const refuse = (status: number, error: string) => NextResponse.json({ success: false, error }, { status })

/** The caller's id and team when they may do `permission` there, else the response to return. */
async function authorize(request: NextRequest, write: boolean): Promise<{ response: NextResponse } | { userId: string; teamId: string }> {
  const auth = await authenticateRequest(request, { requiredScope: write ? 'posts:write' : 'posts:read' })
  if (!auth.success || !auth.user) return { response: createAuthFailureResponse(auth) }
  const teamId = request.headers.get('x-team-id')
  if (!teamId) return { response: refuse(400, 'Team context required. Include x-team-id header.') }
  const permission = write ? 'posts.update' : 'posts.read'
  if (!(await checkPermission(auth.user.id, teamId, permission))) return { response: refuse(403, `Permission denied: insufficient permissions for ${permission}`) }
  return { userId: auth.user.id, teamId }
}

const idsOf = (userId: string, postId: string) =>
  queryWithRLS<{ categoryId: string }>('SELECT "categoryId" FROM post_categories WHERE "postId" = $1 ORDER BY "categoryId"', [postId], userId)
    .then(rows => rows.map(row => row.categoryId))

const postExists = async (userId: string, teamId: string, postId: string) =>
  (await queryWithRLS('SELECT 1 FROM posts WHERE id = $1 AND "teamId" = $2', [postId, teamId], userId)).length > 0

const getHandler = async (request: NextRequest, { params }: Context) => {
  const who = await authorize(request, false)
  if ('response' in who) return who.response
  const { id } = await params
  if (!(await postExists(who.userId, who.teamId, id))) return refuse(404, 'Post not found')
  return NextResponse.json({ success: true, data: await idsOf(who.userId, id) })
}

const putHandler = async (request: NextRequest, { params }: Context) => {
  const who = await authorize(request, true)
  if ('response' in who) return who.response
  const { id } = await params

  const body = await request.json().catch(() => null)
  const ids: unknown = body?.categoryIds
  if (!Array.isArray(ids) || ids.length > MAX_CATEGORIES || ids.some(item => typeof item !== 'string' || item.length === 0 || item.length > 200)) {
    return refuse(400, `categoryIds must be a list of at most ${MAX_CATEGORIES} ids`)
  }
  if (!(await postExists(who.userId, who.teamId, id))) return refuse(404, 'Post not found')

  // one statement: the links that are not in the list go and the ones that are in it (of this team's categories) come, together
  await mutateWithRLS(
    `WITH gone AS (DELETE FROM post_categories WHERE "postId" = $1 AND NOT ("categoryId" = ANY($2::text[])))
     INSERT INTO post_categories ("postId", "categoryId")
     SELECT $1, c.id FROM categories c WHERE c.id = ANY($2::text[]) AND c."teamId" = $3
     ON CONFLICT DO NOTHING`,
    [id, ids, who.teamId],
    who.userId,
  )
  // the post page and the category pages are cached under this tag, as when the post itself is saved
  revalidateTag('entity:posts')
  return NextResponse.json({ success: true, data: await idsOf(who.userId, id) })
}

export const GET = withRateLimitTier(getHandler, 'read')
export const PUT = withRateLimitTier(putHandler, 'write')
export const OPTIONS = corsPreflight
