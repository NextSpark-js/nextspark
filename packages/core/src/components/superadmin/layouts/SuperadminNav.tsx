"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Users2,
  BarChart3,
  Settings,
  Shield,
  ArrowLeft,
  CreditCard,
  FileText,
  Puzzle,
  Star,
  Bell,
  Globe,
  Layers,
  GitBranch,
  LayoutGrid,
  Tag,
  Code,
} from "lucide-react";
import { useSession } from '../../../lib/auth-client';
import { cn } from '../../../lib/utils';
import { sel } from '../../../lib/test';
import { useTranslations } from "next-intl";
import type { PluginNavItem } from "../../../types/plugin";

const PLUGIN_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Puzzle, Settings, Star, Code, LayoutGrid, Bell, Globe, Layers, GitBranch, Tag
};

interface SidebarItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  description?: string;
  disabled?: boolean;
  selectorKey?: 'dashboard' | 'users' | 'teams' | 'teamRoles' | 'docs' | 'subscriptions' | 'analytics' | 'config';
}

interface NavProps {
  /** Icons only (the collapsed sidebar). */
  isCollapsed?: boolean;
}

/**
 * The links of the superadmin area, rendered by the sidebar and by the drawer of the phone-sized header (#598): the
 * sections, the plugins' pages, and the way out. One list, so the two cannot differ.
 */
export function SuperadminNavItems({ isCollapsed = false }: NavProps) {
  const pathname = usePathname();
  const t = useTranslations("superadmin.sidebar");

  const sidebarItems: SidebarItem[] = [
    {
      title: t("items.dashboard.title"),
      href: "/superadmin",
      icon: LayoutDashboard,
      description: t("items.dashboard.description"),
      selectorKey: "dashboard"
    },
    {
      title: t("items.users.title"),
      href: "/superadmin/users",
      icon: Users,
      description: t("items.users.description"),
      selectorKey: "users"
    },
    {
      title: t("items.teams.title"),
      href: "/superadmin/teams",
      icon: Users2,
      description: t("items.teams.description"),
      selectorKey: "teams"
    },
    {
      title: t("items.teamRoles.title"),
      href: "/superadmin/team-roles",
      icon: Shield,
      description: t("items.teamRoles.description"),
      selectorKey: "teamRoles"
    },
    {
      title: t("items.docs.title"),
      href: "/superadmin/docs",
      icon: FileText,
      description: t("items.docs.description"),
      selectorKey: "docs"
    },
    {
      title: t("items.subscriptions.title"),
      href: "/superadmin/subscriptions",
      icon: CreditCard,
      description: t("items.subscriptions.description"),
      selectorKey: "subscriptions"
    },
    {
      title: t("items.analytics.title"),
      href: "/superadmin/analytics",
      icon: BarChart3,
      description: t("items.analytics.description"),
      disabled: true,
      selectorKey: "analytics"
    },
    {
      title: t("items.config.title"),
      href: "/superadmin/config",
      icon: Settings,
      description: t("items.config.description"),
      disabled: true,
      selectorKey: "config"
    },
  ];

  return (
    <>
      {sidebarItems.map((item) => {
        const IconComponent = item.icon;
        const isActive = pathname === item.href;

        if (item.disabled) {
          return (
            <div
              key={item.title}
              className={cn(
                "flex items-center gap-3 px-3 py-2 rounded-lg text-muted-foreground cursor-not-allowed opacity-60",
                isCollapsed && "justify-center"
              )}
              title={isCollapsed ? t("comingSoonTitle", { title: item.title }) : item.description}
            >
              <IconComponent className="h-5 w-5 flex-shrink-0" />
              {!isCollapsed && (
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{item.title}</span>
                    <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded">
                      {t("soon")}
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        }

        return (
          <Link
            key={item.title}
            href={item.href}
            data-cy={item.selectorKey ? sel(`superadmin.sidebar.nav.${item.selectorKey}`) : undefined}
            className={cn(
              "flex items-center gap-3 px-3 py-2 rounded-lg transition-colors",
              "hover:bg-accent hover:text-accent-foreground",
              isActive
                ? "bg-primary text-primary-foreground"
                : "text-foreground",
              isCollapsed && "justify-center"
            )}
            title={isCollapsed ? item.title : item.description}
          >
            <IconComponent className="h-5 w-5 flex-shrink-0" />
            {!isCollapsed && (
              <div className="flex-1 text-sm font-medium">{item.title}</div>
            )}
          </Link>
        );
      })}
    </>
  );
}

/** The plugins' pages (nothing when there are none). */
export function SuperadminPluginNav({ pluginItems, isCollapsed = false }: NavProps & { pluginItems: PluginNavItem[] }) {
  const pathname = usePathname();
  const t = useTranslations("superadmin.sidebar");

  if (pluginItems.length === 0) return null;

  return (
    <div className="px-3 pb-2 space-y-1">
      {!isCollapsed && (
        <p className="px-3 py-1 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          {t("plugins")}
        </p>
      )}
      {isCollapsed && <div className="my-1 border-t border-border" />}
      {pluginItems.map((item) => {
        const IconComponent = PLUGIN_ICON_MAP[item.icon ?? ''] ?? Puzzle;
        const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
        return (
          <Link
            key={item.href}
            href={item.href}
            data-cy={`superadmin-plugin-nav-${item.href.split('/').pop()}`}
            className={cn(
              "flex items-center gap-3 px-3 py-2 rounded-lg transition-colors",
              "hover:bg-accent hover:text-accent-foreground",
              isActive ? "bg-primary text-primary-foreground" : "text-foreground",
              isCollapsed && "justify-center"
            )}
            title={isCollapsed ? item.label : item.description}
          >
            <IconComponent className="h-5 w-5 flex-shrink-0" />
            {!isCollapsed && (
              <div className="flex-1 text-sm font-medium">{item.label}</div>
            )}
          </Link>
        );
      })}
    </div>
  );
}

/** Back to the dashboard and, for a developer, on to devtools. */
export function SuperadminExitLinks({ isCollapsed = false }: NavProps) {
  const t = useTranslations("superadmin.sidebar");
  // /devtools is for developers only (the area's role check): a superadmin is not offered the link (#531)
  const { data: session } = useSession();
  const isDeveloper = (session as { user?: { role?: string } } | null | undefined)?.user?.role === 'developer';

  return (
    <>
      <Link
        href="/dashboard"
        className={cn(
          "flex items-center gap-3 px-3 py-2 rounded-lg transition-colors",
          "hover:bg-accent hover:text-accent-foreground text-muted-foreground",
          isCollapsed && "justify-center"
        )}
        title={isCollapsed ? t("exit.title") : t("exit.tooltip")}
        aria-label={t("exit.label")}
        data-cy={sel('superadmin.sidebar.exitButton')}
      >
        <ArrowLeft className="h-5 w-5 flex-shrink-0" />
        {!isCollapsed && (
          <div className="flex-1 text-sm font-medium">{t("exit.title")}</div>
        )}
      </Link>

      {/* Link to DevTools (developers only), as DevTools links here */}
      {isDeveloper && (
        <Link
          href="/devtools"
          className={cn(
            "flex items-center gap-3 px-3 py-2 rounded-lg transition-colors mt-1",
            "hover:bg-accent hover:text-accent-foreground text-muted-foreground",
            isCollapsed && "justify-center"
          )}
          title={isCollapsed ? t("devtools.title") : t("devtools.tooltip")}
          aria-label={t("devtools.title")}
          data-cy="superadmin-sidebar-go-to-devtools"
        >
          <Code className="h-5 w-5 flex-shrink-0" />
          {!isCollapsed && (
            <div className="flex-1 text-sm font-medium">{t("devtools.title")}</div>
          )}
        </Link>
      )}
    </>
  );
}
