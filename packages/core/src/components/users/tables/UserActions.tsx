"use client";

import { useReducer, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from '../../ui/button';
import { useToast } from '../../../hooks/useToast';
import { MoreHorizontal, Loader2 } from "lucide-react";
import { useRoleTranslations } from '../../../lib/role-helpers';
import { useCommonText } from '../../../lib/i18n/common-text';
import { useSession, type ClientSession } from '../../../lib/auth-client';
import type { SessionUser } from '../../../lib/auth';
import { ASSIGNABLE_USER_ROLES, canActOnUser, canGrantUserRole, effectiveUserRole } from '../../../lib/auth/assignable-roles';
import { actionErrorMessage } from './action-error';
import type { UserActionsMenuProps } from './UserActionsMenuContent';
import type { UserActionsDialogProps } from './UserActionsDialog';
import { useTranslations } from 'next-intl';
import type { UserRole } from '../../../types/user.types';
import { withBasePath } from '../../../lib/base-path'

/** The part of a user the actions need; the table and the detail page both pass theirs. */
export interface ActionUser {
  id: string;
  firstName?: string;
  lastName?: string;
  email: string;
  role: UserRole;
  roleBeforeSuspension?: string | null;
  emailVerified?: boolean;
  fullName: string;
}

export type UserActionType = 'suspend' | 'unsuspend' | 'delete' | 'verify-email' | 'change-role';

interface PendingAction {
  type: UserActionType;
  user: ActionUser;
  /** The role a 'change-role' gives */
  role?: string;
}

let loadedDialog: ComponentType<UserActionsDialogProps> | null = null;
let loadingDialog: Promise<void> | null = null;
let loadedMenu: ComponentType<UserActionsMenuProps & { defaultOpen?: boolean; focusOnMount?: boolean }> | null = null;
let loadingMenu: Promise<void> | null = null;

/**
 * Whether granting `role` is confirmed with a destructive button: the developer role outranks superadmin, so
 * the change gives the user more power than anyone else in the list has.
 */
export function isDestructiveRoleChange(role: string | undefined): boolean {
  return role === 'developer';
}

interface ActionRequest {
  userId: string;
  type: UserActionType;
  role?: string;
}

/** What the PATCH answers besides `success`: the suspend counts and the role an unsuspend gave back. */
interface ActionResponse {
  role?: string;
  revoked?: { sessions: number; apiKeys: number };
}

/**
 * The request that takes an action back, for the toast's Undo: only what the API can reverse. A suspension stores the
 * role it replaces, so unsuspending gives it back; verifying an email and deleting a user have no way back.
 */
export function undoRequest({ type, user }: { type: UserActionType; user: ActionUser }): ActionRequest | null {
  if (type === 'suspend') return { userId: user.id, type: 'unsuspend' };
  if (type === 'unsuspend') return { userId: user.id, type: 'suspend' };
  // Only member and developer can be given back through the API: a superadmin's role is never assigned there (400), so
  // changing a superadmin's role has no Undo
  if (type === 'change-role') {
    return (ASSIGNABLE_USER_ROLES as readonly string[]).includes(user.role) ? { userId: user.id, type: 'change-role', role: user.role } : null;
  }
  return null;
}

export interface UserActions {
  /** The dialog every action asks its confirmation in; render it once next to the menus */
  dialog: ReactNode;
  isMutating: boolean;
  canAct: (user: ActionUser) => boolean;
  canGrantDeveloper: boolean;
  restrictedKey: (user: ActionUser) => string;
  request: (type: UserActionType, user: ActionUser, role?: string) => void;
}

/**
 * The actions an admin takes on a user (change role, verify email, suspend, unsuspend, delete) with their
 * confirmation dialog. One hook, one dialog: the users table and the user detail page share them.
 * `onDone` runs after an action went through (the page refetches).
 */
export function useUserActions({ onDone }: { onDone?: (type: UserActionType, user: ActionUser) => void } = {}): UserActions {
  const getRoleName = useRoleTranslations();
  const t = useTranslations('superadmin.users');
  const { data: session } = useSession();
  const viewer = (session as ClientSession | null)?.user as SessionUser | undefined;
  const viewerRole = viewer?.role;
  const viewerId = viewer?.id;
  // The API answers 403 to anyone else: only a developer grants the developer role and acts on a developer, and
  // nobody acts on their own account
  const canGrantDeveloper = canGrantUserRole(viewerRole, 'developer');
  const restrictedKey = (user: ActionUser) => t(user.id === viewerId ? 'actions.ownAccount' : 'actions.restrictedTarget');
  // A suspended user is acted on as the role they come back with (the API checks that one too)
  const canAct = (user: ActionUser) => user.id !== viewerId && canActOnUser(viewerRole, effectiveUserRole(user.role, user.roleBeforeSuspension));
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [, update] = useReducer((n: number) => n + 1, 0);
  // The error of the request the open dialog sent: it shows in the dialog it belongs to
  const [error, setError] = useState<string | null>(null);

  const perform = async ({ userId, type, role }: ActionRequest): Promise<ActionResponse> => {
    const isDelete = type === 'delete';
    const init: RequestInit = isDelete
      ? { method: 'DELETE' }
      : { method: 'PATCH', headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: type, role }) };
    const response = await fetch(withBasePath(`/api/superadmin/users/${userId}`), init);
    if (!response.ok) throw new Error(await actionErrorMessage(response, t, t(isDelete ? 'toast.deleteFailed' : 'confirm.failed')));
    return response.json();
  };
  const mutation = useMutation({ mutationFn: perform });

  const refresh = () => {
    for (const key of ["admin-users", "superadmin-users", "superadmin-user"]) queryClient.invalidateQueries({ queryKey: [key] });
  };

  const request = (type: UserActionType, user: ActionUser, role?: string) => {
    if (type === 'change-role' && role === user.role) return;
    setError(null);
    setPendingAction({ type, user, role });
    if (!loadedDialog) void loadDialog().then(update);
  };

  const announce = (done: PendingAction, data: ActionResponse) => {
    const { type, user, role } = done;
    const name = user.fullName || user.email;
    const texts = {
      suspend: { title: t('toast.suspended', { name }), description: t('toast.suspendedDescription', { sessions: data.revoked?.sessions ?? 0, apiKeys: data.revoked?.apiKeys ?? 0 }) },
      unsuspend: { title: t('toast.unsuspended', { name }), description: t('toast.unsuspendedDescription', { role: getRoleName((data.role ?? effectiveUserRole(user.role, user.roleBeforeSuspension)) as UserRole) }) },
      'verify-email': { title: t('toast.verified', { name }), description: t('toast.verifiedDescription', { email: user.email }) },
      delete: { title: t('toast.deletedNamed', { name }), description: t('toast.deletedNamedDescription') },
      'change-role': { title: t('toast.roleChanged', { from: getRoleName(user.role), to: getRoleName(role as UserRole) }), description: name },
    }[type];
    const back = undoRequest(done);
    toast({
      ...texts,
      ...(back && {
        action: {
          label: t('toast.undo'),
          onClick: () => {
            perform(back).then(
              () => { toast({ title: t('toast.undone'), description: name }); refresh(); },
              (e: Error) => toast({ title: t('toast.error'), description: e.message, variant: "destructive" }),
            );
          },
        },
      }),
    });
  };

  // The dialog stays open, with its buttons disabled, until the API answers: a failure shows in it, a success closes it
  const confirm = () => {
    if (!pendingAction) return;
    const done = pendingAction;
    setError(null);
    mutation.mutate({ userId: done.user.id, type: done.type, role: done.role }, {
      onSuccess: (data) => {
        setPendingAction(null);
        announce(done, data);
        refresh();
        onDone?.(done.type, done.user);
      },
      onError: (e: Error) => setError(e.message),
    });
  };

  // The dialog keeps the text of the action it closes on, so it does not empty while it fades out
  const lastAction = useRef<PendingAction | null>(null);
  if (pendingAction) lastAction.current = pendingAction;
  const shown = pendingAction ?? lastAction.current;

  const dialogText = () => {
    if (!shown) return { title: "", description: "", action: "" };
    const { type, user, role } = shown;
    const name = user.fullName || user.email;
    switch (type) {
      case "suspend":
        return { title: t('confirm.suspendTitle'), description: t('confirm.suspendDescription', { name }), action: t('confirm.suspendAction') };
      case "unsuspend":
        return {
          title: t('confirm.unsuspendTitle'),
          description: t('confirm.unsuspendDescription', { name, role: getRoleName(effectiveUserRole(user.role, user.roleBeforeSuspension) as UserRole) }),
          action: t('confirm.unsuspendAction'),
        };
      case "verify-email":
        return { title: t('confirm.verifyEmailTitle'), description: t('confirm.verifyEmailDescription', { name }), action: t('confirm.verifyEmailAction') };
      case "delete":
        return { title: t('confirm.deleteTitle'), description: t('confirm.deleteDescription', { name }), action: t('confirm.deleteAction') };
      case "change-role":
        return {
          title: t('confirm.changeRoleTitle'),
          description: t(isDestructiveRoleChange(role) ? 'confirm.changeRoleDeveloperDescription' : 'confirm.changeRoleDescription', {
            name,
            from: getRoleName(user.role),
            to: getRoleName(role as UserRole),
          }),
          action: t('confirm.changeRoleAction', { role: getRoleName(role as UserRole) }),
        };
    }
  };

  const destructive = shown?.type === "delete" || (shown?.type === "change-role" && isDestructiveRoleChange(shown.role));
  const text = dialogText();

  const saving = mutation.isPending;
  // The dialog loads on demand (#589): the menu has it ready by the time an item is picked, and it stays mounted to fade out
  const Dialog = loadedDialog;
  const dialog = shown && Dialog ? (
    <Dialog
      open={!!pendingAction}
      saving={saving}
      error={error}
      destructive={destructive}
      text={text}
      cancelLabel={t('confirm.cancel')}
      onCancel={() => setPendingAction(null)}
      onConfirm={confirm}
    />
  ) : null;

  return { dialog, isMutating: saving, canAct, canGrantDeveloper, restrictedKey, request };
}

/** Loads the confirmation dialog; the pages that list users carry it only once an action is picked (#589). */
export const preloadUserActionsDialog = () => (loadingDialog ??= import('./UserActionsDialog').then((m) => { loadedDialog = m.UserActionsDialog; }));
/** Loads the dropdown the menus are made of, once for every menu of the page (#589). */
export const preloadUserActionsMenu = () => (loadingMenu ??= import('./UserActionsMenuContent').then((m) => { loadedMenu = m.UserActionsMenuContent; }));
const loadDialog = preloadUserActionsDialog;
const loadMenu = preloadUserActionsMenu;

/**
 * The row/header menu of a user: change role, verify email, suspend/unsuspend and delete, as the viewer may.
 * Its button is the whole of it until someone reaches it (hover, focus, touch or click): then the dropdown loads and
 * takes its place, open when the click asked for it, with the focus the button had.
 */
export function UserActionsMenu(props: UserActionsMenuProps) {
  const openMenuText = useCommonText('a11y', 'openMenu', 'Open menu');
  const [asked, setAsked] = useState(false);
  const [, update] = useReducer((n: number) => n + 1, 0);
  const ref = useRef<HTMLButtonElement>(null);
  const hadFocus = useRef(false);
  const Content = loadedMenu;
  if (Content) return <Content {...props} defaultOpen={asked} focusOnMount={hadFocus.current} />;
  const reach = () => {
    hadFocus.current = document.activeElement === ref.current;
    void loadMenu().then(update);
  };
  const { isMutating } = props.actions;
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="sm"
      className="h-8 w-8 p-0"
      disabled={isMutating}
      aria-haspopup="menu"
      aria-expanded={false}
      onPointerEnter={reach}
      onFocus={reach}
      onTouchStart={reach}
      onClick={() => { setAsked(true); reach(); }}
    >
      <span className="sr-only">{openMenuText}</span>
      {isMutating ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
    </Button>
  );
}
