import {
  useLayoutEffect,
  type ComponentPropsWithoutRef,
  useId,
  useRef,
  type ReactNode,
} from 'react';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';

/** Inline editors are non-modal. Leave the rest of the page in the tab order. */
export function InlineDialog({
  onDismiss,
  ...props
}: ComponentPropsWithoutRef<'aside'> & { onDismiss: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    const prior = document.activeElement;
    const input = node?.querySelector<HTMLElement>('input:not(:disabled),textarea,select');
    (input ?? node)?.focus();
    return () => {
      if (prior instanceof HTMLElement && node?.contains(document.activeElement)) prior.focus();
    };
  }, []);
  return (
    // Handle Escape bubbling from editor fields without a global listener.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <aside
      {...props}
      ref={ref}
      role="dialog"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          event.preventDefault();
          onDismiss();
        }
      }}
    />
  );
}

const panels: HTMLElement[] = [];
let originalOverflow = '';
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal: focus trap, Escape to close, focus restore, scroll lock and
 * correct ARIA wiring. The original app had none of this — its mobile drawer had
 * no trap and no Escape handler.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreTo = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const descId = useId();
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    if (!open) return;
    const node = panelRef.current;
    if (!node) return;
    panels.push(node);
    restoreTo.current = document.activeElement as HTMLElement | null;

    const focusables = () =>
      Array.from(node?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
        (el) =>
          el.tabIndex >= 0 &&
          !el.matches(':disabled') &&
          !el.closest('[hidden],[inert]') &&
          getComputedStyle(el).visibility !== 'hidden' &&
          getComputedStyle(el).display !== 'none',
      );
    (node.querySelector<HTMLElement>('[role=combobox]') ?? focusables()[0])?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (panels[panels.length - 1] !== node) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      const first = items[0],
        last = items[items.length - 1];
      if (
        !node.contains(document.activeElement) ||
        (event.shiftKey ? document.activeElement === first : document.activeElement === last)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    if (panels.length === 1) originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      const active = panels[panels.length - 1] === node;
      panels.splice(panels.indexOf(node), 1);
      if (!panels.length) document.body.style.overflow = originalOverflow;
      if (active) restoreTo.current?.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-80 grid place-items-center p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        className={`modal-in modal-panel card relative w-full ${width} shadow-pop`}
      >
        <div className="mb-4 flex shrink-0 items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-fg text-base font-semibold">
              {title}
            </h2>
            {description && (
              <p id={descId} className="text-muted mt-1 text-sm">
                {description}
              </p>
            )}
          </div>
          <IconButton
            aria-label="Close dialog"
            onClick={onClose}
            size="sm"
            className="-mt-1 -mr-1 shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="mt-5 flex shrink-0 flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

/** Destructive confirmation. Deletes are permanent without one. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Delete',
  undoHint = true,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  undoHint?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      description={description}
      width="max-w-sm"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn--danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    >
      {undoHint && (
        <p className="text-muted text-sm">
          This cannot be undone from here, but the toast that follows offers an Undo.
        </p>
      )}
    </Modal>
  );
}
