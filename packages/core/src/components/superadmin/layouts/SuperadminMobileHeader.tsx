"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Menu, Shield, X } from "lucide-react";
import { getPluginNavItems } from "@nextsparkjs/registries/plugin-registry.client";
import type { PluginNavItem } from "../../../types/plugin";
import { useCommonText } from "../../../lib/i18n/common-text";
import { Button } from "../../ui/button";
import { SuperadminNavItems, SuperadminPluginNav, SuperadminExitLinks } from "./SuperadminNav";

/**
 * SuperadminMobileHeader Component
 *
 * Mobile header for the superadmin area, shown only below `lg`: the sidebar's icon and title, and a button that opens
 * the same navigation the sidebar renders (`SuperadminNav`) in a drawer (#598), as the devtools header does (#505).
 *
 * The drawer is a native modal `<dialog>` (focus trap, Escape and backdrop come with it) and not the shared `Sheet`:
 * `Sheet` is dashboard-only code, and a route using it moves the chunks the dashboard shares.
 */
export function SuperadminMobileHeader({ pluginItems: pluginItemsProp }: { pluginItems?: PluginNavItem[] } = {}) {
  const t = useTranslations('superadmin.layout');
  const openMenu = useCommonText('a11y', 'openNavigationMenu', 'Open navigation menu');
  const closeText = useCommonText('buttons', 'close', 'Close');
  const pluginItems = pluginItemsProp ?? getPluginNavItems('superadmin');
  const pathname = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  // the links render only while the drawer is open: the sidebar's copies keep their data-cy unique in the page
  const [open, setOpen] = useState(false);

  // a link of the menu navigates: the drawer closes with it (a link to the page already open does not change the
  // pathname, so the click closes it too)
  useEffect(() => drawer.current?.close(), [pathname]);

  // the header is `lg:hidden`: a modal dialog left open when the window grows to `lg` (a rotated tablet) would measure
  // 0x0 and still make the page inert, so it closes there
  useEffect(() => {
    const query = window.matchMedia?.('(min-width: 1024px)'); // jsdom has no matchMedia
    if (!query) return;
    const close = () => { if (query.matches) drawer.current?.close() };
    query.addEventListener('change', close);
    return () => query.removeEventListener('change', close);
  }, []);

  return (
    <div className="lg:hidden bg-card border-b border-border p-4" data-cy="superadmin-mobile-header">
      <div className="flex items-center gap-2">
        <div className="flex items-center justify-center w-8 h-8 bg-red-100 rounded-lg">
          <Shield className="h-5 w-5 text-red-600" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold text-red-600">{t('mobileTitle')}</p>
          <p className="text-xs text-muted-foreground">{t('mobileSubtitle')}</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={openMenu}
          aria-haspopup="dialog"
          onClick={() => { setOpen(true); drawer.current?.showModal() }}
          data-cy="superadmin-mobile-menu-button"
        >
          <Menu className="h-5 w-5" />
        </Button>
        <dialog
          ref={drawer}
          onClose={() => setOpen(false)}
          aria-label={t('mobileTitle')}
          // a click on the backdrop lands on the dialog itself
          onClick={(event) => { if (event.target === event.currentTarget || (event.target as Element).closest('a')) event.currentTarget.close() }}
          className="m-0 h-full max-h-full w-72 max-w-[85vw] border-r border-border bg-background p-0 text-foreground backdrop:bg-black/60 open:flex open:flex-col"
          data-cy="superadmin-mobile-menu"
        >
          <div className="flex items-center justify-between p-4 border-b border-border">
            <span className="text-lg font-bold text-red-600">{t('mobileTitle')}</span>
            <Button variant="ghost" size="icon" aria-label={closeText} onClick={() => drawer.current?.close()}>
              <X className="h-5 w-5" />
            </Button>
          </div>
          {open && (
            <>
              <div className="flex-1 overflow-y-auto p-3 space-y-1">
                <SuperadminNavItems />
              </div>
              <SuperadminPluginNav pluginItems={pluginItems} />
              <div className="p-3 border-t border-border">
                <SuperadminExitLinks />
              </div>
            </>
          )}
        </dialog>
      </div>
    </div>
  );
}
