"use client";

import { useReducer, useRef, useState, type ComponentType } from "react";
import { Loader2, MoreHorizontal } from "lucide-react";
import { Button } from "../../ui/button";

/** What a lazy menu gets on top of its own props. */
export interface MenuMountProps {
  /** The click that loaded the menu opens it */
  defaultOpen?: boolean;
  /** The button it replaces had the focus */
  focusOnMount?: boolean;
}

export interface LazyMenuHandle<P extends object> {
  /** Starts loading the menu module (once) */
  load: () => Promise<void>;
  /** The menu component, once loaded */
  loaded: () => ComponentType<P & MenuMountProps> | null;
}

/** The loader of one on-demand menu: the module loads once, for every menu of the page that uses it; a failed load is tried again on the next reach. */
export function lazyMenu<P extends object>(importer: () => Promise<ComponentType<P & MenuMountProps>>): LazyMenuHandle<P> {
  let component: ComponentType<P & MenuMountProps> | null = null;
  let pending: Promise<void> | null = null;
  return {
    load: () => (pending ??= importer().then((loaded) => { component = loaded; }, (error) => { pending = null; throw error; })),
    loaded: () => component,
  };
}

/**
 * A row menu whose dropdown (Radix menu and its popper, about 19 KB gzip) is not in the first load of the page (#589).
 * Until someone reaches the button (hover, focus, touch or click) the button is all there is; then the module loads and
 * the menu takes its place, open when the click asked for it and with the focus the button had. A click shows the spinner
 * while the module loads.
 */
export function LazyMenu<P extends object>({ menu, props, label, busy = false }: { menu: LazyMenuHandle<P>; props: P; label: string; busy?: boolean }) {
  const [asked, setAsked] = useState(false);
  const [, update] = useReducer((n: number) => n + 1, 0);
  const ref = useRef<HTMLButtonElement>(null);
  const hadFocus = useRef(false);
  const Menu = menu.loaded();
  if (Menu) return <Menu {...props} defaultOpen={asked} focusOnMount={hadFocus.current} />;
  const reach = () => {
    hadFocus.current = document.activeElement === ref.current;
    // a failed load forgets the click: a later hover must not open the menu by itself, and the next click tries again
    menu.load().then(update, () => setAsked(false));
  };
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="sm"
      className="h-8 w-8 p-0"
      disabled={busy}
      aria-haspopup="menu"
      aria-expanded={false}
      aria-busy={asked || undefined}
      onPointerEnter={reach}
      onFocus={reach}
      onTouchStart={reach}
      onClick={() => { setAsked(true); reach(); }}
    >
      <span className="sr-only">{label}</span>
      {busy || asked ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
    </Button>
  );
}
