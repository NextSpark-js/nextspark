/**
 * #591: the crm preset adds the pages entity, so the crm template carries its permissions (without them every role,
 * developer included, got a 403 from /api/v1/pages).
 */
import { PERMISSIONS_CONFIG_OVERRIDES } from '../../../templates/projects/crm/config/permissions.config'

describe('crm permissions for the pages entity', () => {
  const pages = PERMISSIONS_CONFIG_OVERRIDES.entities?.pages ?? []
  const roles = (action: string) => pages.find(entry => entry.action === action)?.roles

  test('every action of the entity has roles', () => {
    for (const action of ['create', 'read', 'list', 'update', 'delete', 'publish']) {
      expect(roles(action)?.length).toBeGreaterThan(0)
    }
  })

  test('everyone reads, only owner and admin write', () => {
    expect(roles('list')).toEqual(['owner', 'admin', 'member', 'viewer'])
    expect(roles('update')).toEqual(['owner', 'admin'])
  })
})
