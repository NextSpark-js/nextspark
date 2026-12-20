import type { StorageDriver } from './index'
import { assertObjectName } from './names'

/** @vercel/blob loads at the first upload or delete, not with this module: a project on another driver never pays for it. */
const loadBlob = () => import('@vercel/blob')

export const isVercelBlobToken = (token: string | undefined): boolean => !!token && token.startsWith('vercel_blob_')

/**
 * The public host of the store a read/write token belongs to: `vercel_blob_rw_<storeId>_<secret>` serves its public
 * objects on `<storeId>.public.blob.vercel-storage.com` (how @vercel/blob builds the URL). Null without a store id.
 */
export function blobStoreHost(token: string | undefined): string | null {
  const storeId = token?.split('_')[3]
  return storeId && /^[A-Za-z0-9]+$/.test(storeId) ? `${storeId.toLowerCase()}.public.blob.vercel-storage.com` : null
}

export class VercelBlobStorageDriver implements StorageDriver {
  readonly name = 'vercel-blob' as const
  private readonly host: string | null

  /** `token`: BLOB_READ_WRITE_TOKEN, read only for the store's host (@vercel/blob reads the variable itself). */
  constructor(token: string | undefined = process.env.BLOB_READ_WRITE_TOKEN) {
    this.host = blobStoreHost(token)
  }

  /** An https URL of this token's own store, under uploads/temp/ where uploads live. */
  ownsUrl(url: string): boolean {
    try {
      const { protocol, hostname, pathname, username, password } = new URL(url)
      return protocol === 'https:' && hostname === this.host && !username && !password && pathname.startsWith('/uploads/temp/')
    } catch {
      return false
    }
  }

  async put(name: string, body: Buffer, contentType: string): Promise<string> {
    assertObjectName(name)
    const blob = await (await loadBlob()).put(`uploads/temp/${name}`, body, { access: 'public', addRandomSuffix: false, contentType })
    return blob.url
  }

  async delete(url: string): Promise<void> {
    if (this.ownsUrl(url)) await (await loadBlob()).del(url)
  }
}
