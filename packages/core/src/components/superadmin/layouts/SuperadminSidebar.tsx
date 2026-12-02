"use client";

import {
  Shield,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { cn } from '../../../lib/utils';
import { Button } from '../../ui/button';
import { useState } from "react";
import { useTranslations } from "next-intl";
import { getPluginNavItems } from "@nextsparkjs/registries/plugin-registry.client";
import type { PluginNavItem } from "../../../types/plugin";
import { SuperadminNavItems, SuperadminPluginNav, SuperadminExitLinks } from './SuperadminNav';

/**
 * Superadmin Sidebar Component
 *
 * Specialized sidebar for super admin navigation within Superadmin Panel.
 * Includes collapsible functionality and clear visual hierarchy. The links are `SuperadminNav`'s, which the drawer of
 * the phone-sized header renders too.
 */
export function SuperadminSidebar({ pluginItems: pluginItemsProp }: { pluginItems?: PluginNavItem[] } = {}) {
  const t = useTranslations("superadmin.sidebar");
  const [isCollapsed, setIsCollapsed] = useState(false);
  const pluginItems = pluginItemsProp ?? getPluginNavItems('superadmin');

  return (
    // Each item shows its title; the description is the link's tooltip, so the list fits a 900px-high window (#532)
    <div className={cn(
      "flex flex-col h-screen bg-card border-r border-border transition-all duration-300",
      isCollapsed ? "w-16" : "w-64"
    )}>
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-border">
        {!isCollapsed && (
          <div className="flex items-center gap-2">
            <div className="flex items-center justify-center w-8 h-8 bg-red-100 rounded-lg">
              <Shield className="h-5 w-5 text-red-600" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-red-600">{t("title")}</h2>
              <p className="text-xs text-muted-foreground">{t("subtitle")}</p>
            </div>
          </div>
        )}

        <Button
          variant="ghost"
          size="sm"
          onClick={() => setIsCollapsed(!isCollapsed)}
          aria-label={isCollapsed ? t("expand") : t("collapse")}
          className="ml-auto"
        >
          {isCollapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </Button>
      </div>

      {/* Navigation Items */}
      <div className="flex-1 overflow-y-auto p-3 space-y-1">
        <SuperadminNavItems isCollapsed={isCollapsed} />
      </div>

      {/* Plugin nav items */}
      <SuperadminPluginNav pluginItems={pluginItems} isCollapsed={isCollapsed} />

      {/* Exit Section */}
      <div className="p-3 border-t border-border">
        <SuperadminExitLinks isCollapsed={isCollapsed} />

        {/* Security Notice */}
        {!isCollapsed && (
          <div className="mt-3 p-2 bg-red-50 border border-red-200 rounded-lg">
            <div className="flex items-center gap-2 text-red-700">
              <Shield className="h-3 w-3" />
              <span className="text-xs font-medium">{t("restricted.title")}</span>
            </div>
            <p className="text-xs text-red-600 mt-1">
              {t("restricted.description")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
