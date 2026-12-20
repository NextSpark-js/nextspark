/**
 * DevTools Scheduled Actions Run API
 *
 * POST /api/v1/devtools/scheduled-actions/run
 *
 * Executes a pending action immediately. In a lockGroup, only the oldest due pending action can be run, and none
 * while another action of the group is running: the others answer 409.
 * Requires the developer role.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createApiError, readJsonObject } from '@nextsparkjs/core/lib/api/error-response'
import { authenticateRequest, createAuthFailureResponse } from '@nextsparkjs/core/lib/api/auth/dual-auth'
import {
  canAccessDevtoolsApi,
  createDevtoolsAccessDeniedResponse,
  createDevtoolsUnauthorizedResponse,
} from '@nextsparkjs/core/lib/api/auth/devtools-auth'
import { queryWithRLS } from '@nextsparkjs/core/lib/db'
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit'
import { corsPreflight } from '@nextsparkjs/core/lib/api/cors-response'
import { APP_CONFIG_MERGED } from '@nextsparkjs/core/lib/config'
import { claimActionById, executeAction } from '@nextsparkjs/core/lib/scheduled-actions/processor'

export const POST = withRateLimitTier(async (request: NextRequest) => {
  // Authenticate request; the API-key scope is declared at the entry point,
  // which fails closed for keys that lack it (#93).
  const authResult = await authenticateRequest(request, { requiredScope: 'admin:devtools' })

  if (!authResult.success) {
    return authResult.type === 'api-key' ? createAuthFailureResponse(authResult) : createDevtoolsUnauthorizedResponse()
  }

  // Check DevTools access permission
  if (!canAccessDevtoolsApi(authResult)) {
    return createDevtoolsAccessDeniedResponse()
  }

  // scheduledActions.enabled: false: nothing runs, not even by hand, and pending rows stay pending
  if (APP_CONFIG_MERGED.scheduledActions?.enabled === false) {
    return createApiError('Scheduled actions are disabled (scheduledActions.enabled is false in the app config)', 409, undefined, 'SCHEDULED_ACTIONS_DISABLED')
  }

  try {
    // Parse request body
    const parsedBody = await readJsonObject(request)
    if (parsedBody.error) return parsedBody.error
    const body = parsedBody.data
    const { actionId } = body

    if (typeof actionId !== 'string' || !actionId) {
      return createApiError('actionId must be a string', 400, undefined, 'VALIDATION_ERROR')
    }

    const existing = await queryWithRLS<{ status: string }>(
      `SELECT status FROM "scheduled_actions" WHERE id = $1`,
      [actionId],
      null
    )

    if (existing.length === 0) {
      return createApiError('Action not found', 404, undefined, 'NOT_FOUND')
    }

    // Only allow running pending actions
    if (existing[0].status !== 'pending') {
      return createApiError('Only pending actions can be executed', 400, undefined, 'VALIDATION_ERROR')
    }

    // Claim it atomically (pending -> running) before running it, like a cron run does: a cron run that takes the row
    // at the same time, or a running action in the same lockGroup, leaves this request without it
    const claimed = await claimActionById(actionId)
    if (!claimed) {
      return createApiError(
        'The action was taken by another run, or its lock group has an action running or an older one waiting. Run the oldest action of the group, or try again later',
        409,
        undefined,
        'ACTION_NOT_CLAIMABLE'
      )
    }

    try {
      const executed = await executeAction(claimed)
      if (!executed) {
        // The row was recovered by another run while this one held it: that run owns the outcome
        return createApiError('The action was taken over by another run', 409, undefined, 'ACTION_NOT_CLAIMABLE')
      }

      return NextResponse.json({
        success: true,
        data: {
          executed: true
        }
      })
    } catch (error) {
      console.error('[DevTools] Failed to execute action:', error)
      return createApiError('Failed to execute action', 500, undefined, 'INTERNAL_ERROR')
    }
  } catch (error) {
    console.error('[DevTools] Failed to run scheduled action:', error)
    return createApiError('Internal server error', 500, undefined, 'INTERNAL_ERROR')
  }
}, 'write');

export const OPTIONS = corsPreflight
