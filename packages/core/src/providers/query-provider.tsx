'use client'

import { Fragment, useState, useRef, useCallback, useEffect, useLayoutEffect } from 'react'
import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query'
import dynamic from 'next/dynamic'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { ApiError } from '../lib/api/api-error'
import { networkText, setNetworkTexts } from '../lib/api/offline'
import { registerQueryCache, getQueryCacheEpoch } from '../lib/auth/query-caches'

// NEXT_PUBLIC_RQ_DEVTOOLS is inlined when the app is built. Set to any value other than 'true' (the env template sets false),
// the condition is a constant and the import below does not enter the build; left undefined, the devtools stay an async chunk
// that is never loaded; set to 'true', they load as their own chunk after hydration, never in a route's main JS.
const ReactQueryDevtools =
  process.env.NEXT_PUBLIC_RQ_DEVTOOLS === 'true'
    ? dynamic(() => import('@tanstack/react-query-devtools').then((mod) => mod.ReactQueryDevtools), { ssr: false })
    : null

/**
 * The page's query client in the browser. With `providers.scope: 'groups'` each area (dashboard, superadmin, devtools)
 * mounts its own QueryProvider; they share this client, so a client navigation between areas keeps what is cached (the
 * team list, the subscription), as one root provider does. It stays registered with lib/auth/query-caches while no
 * provider is mounted, so a sign-in empties it all the same. The server makes one per render: requests never share.
 */
let pageClient: QueryClient | undefined

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const t = useTranslations('permissions')
  const tRef = useRef(t)
  useEffect(() => { tRef.current = t; setNetworkTexts(t('offline'), t('unreachable')) }, [t])

  const handlePermissionDenied = useCallback(() => {
    toast.info(tRef.current('roleChanged'), {
      description: tRef.current('roleChangedDescription'),
    })
    // Reload after a brief delay so the toast is visible
    setTimeout(() => {
      window.location.reload()
    }, 1500)
  }, [])

  const createClient = () =>
    new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 60 * 1000,
          refetchOnWindowFocus: false,
        },
        // A write made without a connection fails at once; it does not wait for the connection and then run by itself
        mutations: { networkMode: 'always' },
      },
      mutationCache: new MutationCache({
        onError: (error) => {
          // Runs before the screen's own handler, which shows `error.message`: for a request that got no answer that is the translated text
          const network = networkText(error)
          if (network) (error as Error).message = network
          else if (error instanceof ApiError && error.isPermissionDenied()) {
            handlePermissionDenied()
          }
        },
      }),
    })
  // `generation` keys the subtree: a new client needs new observers, which keep the client they were created with.
  const [{ queryClient, generation }, setClient] = useState(() => {
    if (typeof window === 'undefined') return { queryClient: createClient(), generation: 0 }
    if (!pageClient) {
      pageClient = createClient()
      registerQueryCache(() => pageClient!.clear())
    }
    return { queryClient: pageClient, generation: 0 }
  })

  // Signing in empties this cache (useAuthActions), whichever page the sign-in happens on. Cache Components can keep a
  // visited group in <Activity mode="hidden">, which unmounts its effects, registration included, so a sign-in that
  // happens meanwhile does not reach it, and emptying the cache would not either: the hidden observers keep the query
  // they hold. When the group is shown again the layout effect runs (before paint) and, if someone signed in meanwhile,
  // remounts the subtree on the page's client, which the sign-in emptied. The registry holds one entry per mounted
  // provider: no growth.
  const seenEpoch = useRef(getQueryCacheEpoch())
  useLayoutEffect(() => {
    if (seenEpoch.current !== getQueryCacheEpoch()) {
      seenEpoch.current = getQueryCacheEpoch()
      // The sign-in emptied the page's client through the module registry; areas mounted since share it with the new
      // user's data, so this one adopts it (clearing it again would empty theirs) and only needs new observers. The new
      // generation runs this effect again, which registers it.
      setClient({ queryClient: pageClient!, generation: generation + 1 })
      return
    }
    return registerQueryCache(() => {
      queryClient.clear()
      seenEpoch.current = getQueryCacheEpoch()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- createClient follows queryClient
  }, [queryClient, generation])

  return (
    <QueryClientProvider client={queryClient}>
      <Fragment key={generation}>{children}</Fragment>
      {ReactQueryDevtools && <ReactQueryDevtools initialIsOpen={false} />}
    </QueryClientProvider>
  )
}