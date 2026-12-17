import React from 'react'

/** @deprecated Renders its children as they are; translations are not fetched ahead of navigation. */
export function AuthWrapperWithPreload({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
