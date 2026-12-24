// Small accessible controls shared by every screen. Styling is in styles/ui.css.

import {
  useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { IconX } from "../components/Icons";

/** Pick one of a few options. Arrow keys move between them, as in a native radio group. */
export function Choice<T extends string | number>({
  label, value, options, onChange, fill = false, disabled = false,
}: {
  label: string;
  value: T;
  options: readonly { id: T; label: ReactNode; title?: string }[];
  onChange: (value: T) => void;
  fill?: boolean;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const at = options.findIndex((o) => o.id === value);
    const next = (at + step + options.length) % options.length;
    onChange(options[next].id);
    ref.current?.querySelectorAll("button")[next]?.focus();
  };
  return (
    <div ref={ref} className={fill ? "choice fill" : "choice"} role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          aria-label={o.title}
          title={o.title}
          tabIndex={o.id === value ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, labelledBy, disabled }: {
  checked: boolean; onChange: (next: boolean) => void; labelledBy: string; disabled?: boolean;
}) {
  return (
    <button
      type="button" role="switch" className="switch" aria-checked={checked} aria-labelledby={labelledBy}
      disabled={disabled} onClick={() => onChange(!checked)}
    />
  );
}

/** Closes something when the student clicks elsewhere or presses Escape. */
export function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      closeRef.current();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, ref]);
}

/** A button that opens a short list of actions. Children call `close` when they act. */
export function Menu({ label, icon, text, side = "down", align = "end", className = "icon-btn", children }: {
  label: string;
  icon: ReactNode;
  text?: ReactNode;
  side?: "up" | "down";
  align?: "start" | "end";
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, ref);

  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLElement>(".menu-item:not(:disabled)")?.focus();
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (!open || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    e.stopPropagation();
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(".menu-item:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };

  return (
    <div className="menu-anchor" ref={ref} onKeyDown={onKey}>
      <button
        type="button" className={className} aria-label={text ? undefined : label} title={text ? undefined : label}
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
      >
        {icon}
        {text}
      </button>
      {open && <div className={`menu ${side} ${align}`} role="menu" aria-label={label}>{children(close)}</div>}
    </div>
  );
}

/** A panel on the right. The rest of the screen stays visible and usable. */
export function Sheet({ title, onClose, actions, children }: {
  title: string; onClose: () => void; actions?: ReactNode; children: ReactNode;
}) {
  const id = useId();
  return (
    <aside className="sheet" role="dialog" aria-labelledby={id}>
      <header className="sheet-head">
        <h2 id={id}>{title}</h2>
        {actions}
        <button type="button" className="icon-btn" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}>
          <IconX size={18} />
        </button>
      </header>
      <div className="sheet-body">{children}</div>
    </aside>
  );
}

/** A dialog that needs an answer before going on. Focus stays inside and returns where it was. */
export function Dialog({ title, onClose, wide = false, children }: {
  title: string; onClose: () => void; wide?: boolean; children: ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const box = ref.current;
    const focusable = () =>
      [...(box?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), textarea, select, [tabindex="0"]') ?? [])];
    if (!box?.contains(document.activeElement)) (box?.querySelector<HTMLElement>("[data-autofocus]") ?? box)?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key !== "Tab") return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      before?.focus?.();
    };
  }, []);

  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={wide ? "dialog wide" : "dialog"} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <header className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <IconX size={18} />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Slides through the deck, one segment per chapter. */
export function Progress({ total, at, chapters }: { total: number; at: number; chapters?: readonly [number, number][] }) {
  if (total <= 0) return null;
  const spans = chapters?.length ? chapters : ([[0, total - 1]] as const);
  return (
    <div className="progress" aria-hidden="true">
      {spans.map(([first, last]) => {
        const size = last - first + 1;
        const done = Math.max(0, Math.min(size, at - first + 1));
        return (
          <span key={first} style={{ flex: size }}>
            <i style={{ width: `${(done / size) * 100}%` }} />
          </span>
        );
      })}
    </div>
  );
}

export function isTyping(target: EventTarget | null): boolean {
  const t = target as HTMLElement | null;
  return Boolean(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
}
