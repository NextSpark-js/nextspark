'use client'

import { createContext, useContext, ReactNode } from 'react'
import { useSidebarState } from '../hooks/useSidebarState'

interface SidebarContextType {
  isCollapsed: boolean
  setIsCollapsed: (collapsed: boolean) => void
  toggleSidebar: () => void
  isLoading: boolean
}

// Outside a SidebarProvider (a project whose dashboard layout replaces DashboardShell, #591) a component that only sits
// beside the sidebar, like the block editor, reads the expanded sidebar; the toggle belongs to the shell and does nothing here
export const SidebarContext = createContext<SidebarContextType>({
  isCollapsed: false,
  setIsCollapsed: () => {},
  toggleSidebar: () => {},
  isLoading: false,
})

export function SidebarProvider({ children }: { children: ReactNode }) {
  const { isCollapsed, setIsCollapsed, toggleSidebar, isLoading } = useSidebarState()

  return (
    <SidebarContext.Provider value={{ isCollapsed, setIsCollapsed, toggleSidebar, isLoading }}>
      {children}
    </SidebarContext.Provider>
  )
}

export function useSidebar() {
  return useContext(SidebarContext)
}
