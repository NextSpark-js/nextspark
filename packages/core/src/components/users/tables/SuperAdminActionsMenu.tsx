"use client";

import { useLayoutEffect, useRef } from "react";
import { useTranslations } from "next-intl";
// Button first (#589): the lazy chunk then reaches the shared UI bundle in the same order as every page, so Turbopack
// keeps merging the modules it shares with the public and dashboard bundles (order of these imports matters)
import { Button } from '../../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu';
import { MoreHorizontal, Mail, Eye, Settings, Ban, Trash2, UserMinus } from "lucide-react";
import { useCommonText } from '../../../lib/i18n/common-text';
import type { MenuMountProps } from './LazyMenu';

export interface SuperAdminActionsMenuProps {
  /** Whether the viewer may act on this superadmin (a developer, and not on their own account) */
  canAct: boolean;
  onPick: (type: 'demote' | 'suspend' | 'delete') => void;
}

/**
 * The row menu of a superadmin, with the dropdown it is made of. The table loads this module when the row's button is
 * reached, so `/superadmin/users` carries the dropdown only when someone uses it (#589).
 */
export function SuperAdminActionsMenu({ canAct, onPick, defaultOpen = false, focusOnMount = false }: SuperAdminActionsMenuProps & MenuMountProps) {
  const openMenuText = useCommonText('a11y', 'openMenu', 'Open menu');
  const t = useTranslations('superadmin.users');
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (focusOnMount && !defaultOpen) trigger.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="ghost" size="sm" className="h-8 w-8 p-0">
          <span className="sr-only">{openMenuText}</span>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t('actions.adminActions')}</DropdownMenuLabel>
        <DropdownMenuItem
          className="cursor-pointer"
        >
          <Eye className="mr-2 h-4 w-4" />
          {t('actions.viewProfile')}
        </DropdownMenuItem>
        <DropdownMenuItem className="cursor-pointer">
          <Settings className="mr-2 h-4 w-4" />
          {t('actions.adminSettings')}
        </DropdownMenuItem>
        <DropdownMenuItem className="cursor-pointer">
          <Mail className="mr-2 h-4 w-4" />
          {t('actions.sendMessage')}
        </DropdownMenuItem>

        {/* Only a developer acts on a superadmin, and nobody on their own account */}
        {canAct && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="cursor-pointer text-orange-600" onClick={() => onPick('demote')}>
              <UserMinus className="mr-2 h-4 w-4" />
              {t('actions.demoteToMember')}
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer text-yellow-600" onClick={() => onPick('suspend')}>
              <Ban className="mr-2 h-4 w-4" />
              {t('actions.suspendUser')}
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer text-destructive" onClick={() => onPick('delete')}>
              <Trash2 className="mr-2 h-4 w-4" />
              {t('actions.deleteUser')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
