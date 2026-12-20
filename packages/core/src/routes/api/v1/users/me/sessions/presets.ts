/**
 * API Presets for My Sessions
 *
 * These presets appear in the DevTools API Explorer's "Presets" tab. Only the read is a preset:
 * the sign-outs end the explorer's own session.
 */

import { defineApiEndpoint } from '@nextsparkjs/core/types/api-presets'

export default defineApiEndpoint({
  endpoint: '/api/v1/users/me/sessions',
  summary: 'The devices signed in to your account',
  presets: [
    {
      id: 'list-my-sessions',
      title: 'List My Sessions',
      description: 'The sessions of the signed-in user, with the current one flagged (session cookie only)',
      method: 'GET',
      tags: ['read', 'sessions']
    }
  ]
})
