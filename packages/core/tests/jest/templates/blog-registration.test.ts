/**
 * @jest-environment node
 *
 * The blog template closes registration by default (#721): every account has its own team and can publish on the public
 * site. The first account still bootstraps without an invitation (core's `isBootstrapDone`, tests/node/registration-gates.test.ts).
 */
import { APP_CONFIG_OVERRIDES } from '../../../templates/projects/blog/config/app.config'

test('registration is invitation-only by default', () => {
  expect(APP_CONFIG_OVERRIDES.auth.registration.mode).toBe('invitation-only')
})
