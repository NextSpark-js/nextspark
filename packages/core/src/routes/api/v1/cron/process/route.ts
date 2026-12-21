/**
 * Cron Endpoint - Process Scheduled Actions
 * GET /api/v1/cron/process
 *
 * This endpoint is designed to be called by an external cron service
 * (e.g., cron-job.org, Vercel Cron, GitHub Actions)
 *
 * Authentication: CRON_SECRET, sent as `Authorization: Bearer <CRON_SECRET>` (what Vercel Cron sends)
 * or as the `x-cron-secret` header
 * Frequency: Recommended every 1 minute
 */

import { NextRequest, NextResponse } from 'next/server'
import { unstable_rethrow } from 'next/navigation'
import {
  processPendingActions,
  cleanupOldActions
} from '@nextsparkjs/core/lib/scheduled-actions'
import type { ProcessResult } from '@nextsparkjs/core/lib/scheduled-actions'
import { APP_CONFIG_MERGED } from '@nextsparkjs/core/lib/config'
import { secretsMatch } from '@nextsparkjs/core/lib/security/secret-compare'

/**
 * Process pending scheduled actions
 * Protected by CRON_SECRET for security
 *
 * Note: Handler initialization is handled by instrumentation.ts at server startup.
 * This endpoint only processes actions, not initialization.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const startTime = Date.now()

  try {
    // Validate CRON_SECRET
    const expectedSecret = process.env.CRON_SECRET
    const bearer = request.headers.get('authorization')

    if (!expectedSecret) {
      console.error('[Cron] CRON_SECRET environment variable is not set')
      return NextResponse.json(
        {
          success: false,
          error: 'Server configuration error',
          code: 'CRON_SECRET_NOT_CONFIGURED'
        },
        { status: 500 }
      )
    }

    const headerSecret = request.headers.get('x-cron-secret')
    const authorized =
      secretsMatch(bearer, `Bearer ${expectedSecret}`) || secretsMatch(headerSecret, expectedSecret)

    if (!authorized) {
      console.warn('[Cron] Unauthorized cron request attempt')
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized',
          code: 'INVALID_CRON_SECRET'
        },
        { status: 401 }
      )
    }

    // scheduledActions.enabled: false: nothing is processed or cleaned up, and the cron service still gets a 200
    if (APP_CONFIG_MERGED.scheduledActions?.enabled === false) {
      console.log('[Cron] Scheduled actions are disabled (scheduledActions.enabled is false), nothing processed')
      return NextResponse.json(
        {
          success: true,
          data: {
            processing: { processed: 0, succeeded: 0, failed: 0, errors: [] } satisfies ProcessResult,
            cleanup: { deletedCount: 0 },
            executionTime: Date.now() - startTime
          },
          info: { timestamp: new Date().toISOString() }
        },
        { status: 200 }
      )
    }

    console.log('[Cron] Starting scheduled actions processing')

    // Process pending actions (batch size from scheduledActions.batchSize, 10 by default)
    const processResult: ProcessResult = await processPendingActions()

    // Optionally run cleanup (every 24th run if called every hour)
    // For now, run cleanup every time (can be optimized later)
    // Retention comes from scheduledActions.retentionDays (7 by default), which cleanupOldActions reads
    const cleanupCount = await cleanupOldActions()

    const executionTime = Date.now() - startTime

    console.log(`[Cron] Processing complete in ${executionTime}ms`)

    return NextResponse.json(
      {
        success: true,
        data: {
          processing: processResult,
          cleanup: {
            deletedCount: cleanupCount
          },
          executionTime
        },
        info: {
          timestamp: new Date().toISOString()
        }
      },
      { status: 200 }
    )
  } catch (error) {
    // Reading request.headers above is what makes this route dynamic: under Cache Components the prerender interrupts
    // it there, and that interruption is Next's to handle, not a processing error
    unstable_rethrow(error)
    const executionTime = Date.now() - startTime

    console.error('[Cron] Error processing scheduled actions:', error)

    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        code: 'PROCESSING_ERROR',
        info: {
          timestamp: new Date().toISOString(),
          executionTime
        }
      },
      { status: 500 }
    )
  }
}
