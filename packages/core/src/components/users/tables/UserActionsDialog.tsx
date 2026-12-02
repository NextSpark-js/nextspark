"use client";

// Button first (#589): the lazy chunk then reaches the shared UI bundle in the same order as every page, so Turbopack
// keeps merging the modules it shares with the public and dashboard bundles (order of these imports matters)
import { Button } from '../../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../ui/dialog';
import { Loader2 } from "lucide-react";

export interface UserActionsDialogProps {
  open: boolean;
  saving: boolean;
  error: string | null;
  destructive: boolean;
  text: { title: string; description: string; action: string };
  cancelLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * The confirmation every user action asks. It lives in its own module so that the pages that list users do not carry
 * the dialog until an action is picked (#589): `useUserActions` loads it on demand.
 */
export function UserActionsDialog({ open, saving, error, destructive, text, cancelLabel, onCancel, onConfirm }: UserActionsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) onCancel(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{text.title}</DialogTitle>
          <DialogDescription>{text.description}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button onClick={onConfirm} disabled={saving} variant={destructive ? "destructive" : "default"}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {text.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
