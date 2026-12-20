"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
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
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '../../ui/dropdown-menu';
import { MoreHorizontal, Eye, Edit, Ban, Trash2, CheckCircle, UserCheck, Loader2 } from "lucide-react";
import { useCommonText } from '../../../lib/i18n/common-text';
import { useTranslations } from 'next-intl';
import Link from "next/link";
import { preloadUserActionsDialog, type ActionUser, type UserActions } from './UserActions';
import type { MenuMountProps } from './LazyMenu';

export interface UserActionsMenuProps {
  user: ActionUser;
  actions: UserActions;
  showViewProfile?: boolean;
}

/**
 * The menu itself, with the dropdown it is made of. `UserActionsMenu` loads this module when the button is reached
 * (hover, focus or click), so the pages that list users carry the dropdown only when someone uses it (#589).
 * `defaultOpen`: the click that loaded it opens it. `focusOnMount`: the button it replaces had the focus.
 */
export function UserActionsMenuContent({ user, actions, showViewProfile = true, defaultOpen = false, focusOnMount = false }: UserActionsMenuProps & MenuMountProps) {
  const openMenuText = useCommonText('a11y', 'openMenu', 'Open menu');
  const t = useTranslations('superadmin.users');
  const tPage = useTranslations('superadmin.usersPage');
  const { canAct, canGrantDeveloper, restrictedKey, request, isMutating } = actions;

  // The confirmation dialog is next: have it by the time an item is picked
  useEffect(() => { preloadUserActionsDialog().catch(() => {}); }, []);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (focusOnMount && !defaultOpen) trigger.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="ghost" size="sm" className="h-8 w-8 p-0" disabled={isMutating}>
          <span className="sr-only">{openMenuText}</span>
          {isMutating ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t('table.actions')}</DropdownMenuLabel>
        {showViewProfile && (
          <DropdownMenuItem asChild>
            <Link href={`/superadmin/users/${user.id}`} className="cursor-pointer">
              <Eye className="mr-2 h-4 w-4" />
              {t('actions.viewProfile')}
            </Link>
          </DropdownMenuItem>
        )}

        {canAct(user) ? (
          <>
            {/* Role Change Submenu: a suspended user comes back only through unsuspend (the API answers 400).
                Without the developer role there is no other role to give (superadmin is never assigned through
                the API): the row says so instead of a submenu with only the current role */}
            {user.role !== "suspended" && !canGrantDeveloper && (
              <DropdownMenuItem disabled title={t('actions.roleChangeDeveloperOnly')} data-cy={`superadmin-user-role-restricted-${user.id}`}>
                {t('actions.roleChangeDeveloperOnly')}
              </DropdownMenuItem>
            )}
            {user.role !== "suspended" && canGrantDeveloper && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Edit className="mr-2 h-4 w-4" />
                  {t('actions.changeRole')}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuRadioGroup value={user.role} onValueChange={(value: string) => request('change-role', user, value)}>
                    <DropdownMenuRadioItem value="member">{tPage('roles.member')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="developer">{tPage('roles.developer')}</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}

            {!user.emailVerified && (
              <DropdownMenuItem className="cursor-pointer" onClick={() => request('verify-email', user)}>
                <CheckCircle className="mr-2 h-4 w-4" />
                {t('actions.verifyEmail')}
              </DropdownMenuItem>
            )}

            <DropdownMenuSeparator />

            {user.role === "suspended" ? (
              <DropdownMenuItem className="cursor-pointer" onClick={() => request('unsuspend', user)}>
                <UserCheck className="mr-2 h-4 w-4" />
                {t('actions.unsuspendUser')}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem className="cursor-pointer text-yellow-600" onClick={() => request('suspend', user)}>
                <Ban className="mr-2 h-4 w-4" />
                {t('actions.suspendUser')}
              </DropdownMenuItem>
            )}

            <DropdownMenuItem className="cursor-pointer text-destructive" onClick={() => request('delete', user)}>
              <Trash2 className="mr-2 h-4 w-4" />
              {t('actions.deleteUser')}
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem disabled title={restrictedKey(user)} data-cy={`superadmin-user-restricted-${user.id}`}>
            {restrictedKey(user)}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
