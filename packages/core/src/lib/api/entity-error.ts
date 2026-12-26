import { hookError, type HookErrorCode } from '../../hooks/hook-error'

/**
 * The error of a failed entity request (#722): the English text a project sees today, with a `code` the page translates
 * (`entities.errors.<code>`; the API's own code first, when the catalog has it). A status with no text of its own here
 * shows the API's own message when it sent one.
 * Loaded on a failure only (`failed()` in entities.ts).
 */
export type EntityOperation = 'list' | 'get' | 'create' | 'update' | 'delete'

const STATUS_CODES: Record<number, HookErrorCode> = { 401: 'ENTITY_UNAUTHORIZED', 403: 'ENTITY_FORBIDDEN', 404: 'ENTITY_ITEM_NOT_FOUND', 400: 'ENTITY_INVALID_DATA' }
const CODES: Record<EntityOperation, HookErrorCode> = { list: 'ENTITY_LIST_FAILED', get: 'ENTITY_FETCH_FAILED', create: 'ENTITY_CREATE_FAILED', update: 'ENTITY_UPDATE_FAILED', delete: 'ENTITY_DELETE_FAILED' }
const TEXTS: Record<EntityOperation, Record<number, string>> = {
  list: { 401: 'You do not have permission to access this data. Please sign in again.', 403: 'You do not have the necessary permissions to perform this action.', 404: 'The requested data was not found.' },
  get: { 401: 'You do not have permission to access this data. Please sign in again.', 403: 'You do not have the necessary permissions to perform this action.', 404: 'The requested item was not found.' },
  create: { 401: 'You do not have permission to create this item. Please sign in again.', 403: 'You do not have the necessary permissions to create this item.', 400: 'The provided data is not valid. Please review the form.' },
  update: { 401: 'You do not have permission to update this item. Please sign in again.', 403: 'You do not have the necessary permissions to update this item.', 404: 'The item you are trying to update was not found.', 400: 'The provided data is not valid. Please review the form.' },
  delete: { 401: 'You do not have permission to delete this item. Please sign in again.', 403: 'You do not have the necessary permissions to delete this item.', 404: 'The item you are trying to delete was not found.' },
}

export function entityError(response: Response, errorData: { message?: string; code?: string }, entityType: string, operation: EntityOperation) {
  const { status } = response
  const text = status >= 500 ? 'Internal server error. Please try again later.' : TEXTS[operation][status]
  const apiMessage = errorData.message && !errorData.message.includes('API key') ? errorData.message : undefined
  if (text) return hookError(status >= 500 ? 'ENTITY_SERVER_ERROR' : STATUS_CODES[status], text, { status, apiCode: errorData.code })
  if (apiMessage) return hookError('ENTITY_REQUEST_FAILED', apiMessage, { status, serverMessage: apiMessage })
  const fallback = `Failed to ${operation === 'list' || operation === 'get' ? 'load' : operation} ${entityType}`
  return hookError(CODES[operation], fallback, { status, apiCode: errorData.code, values: { entity: entityType, entities: entityType } })
}
