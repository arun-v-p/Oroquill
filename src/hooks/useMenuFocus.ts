import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

// A menu owns arrow navigation. Tab continues from the trigger in document order.
export function useMenuFocus() {
  const [menuOpen, setMenuOpen] = useState(false);
  const accountMenuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const last = useRef(false);
  const items = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  useEffect(() => {
    if (!menuOpen) return;
    const entries = items();
    entries[last.current ? entries.length - 1 : 0]?.focus();
    last.current = false;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target))
        setMenuOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [menuOpen]);
  const closeMenuAndRestoreFocus = () => {
    setMenuOpen(false);
    if (menuRef.current) triggerRef.current?.focus();
  };
  const handleMenuKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const { key } = event;
    if (menuOpen && (key === 'Tab' || key === 'Escape')) {
      if (key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      closeMenuAndRestoreFocus();
      return;
    }
    if (
      key !== 'ArrowDown' &&
      key !== 'ArrowUp' &&
      !(menuOpen && (key === 'Home' || key === 'End'))
    )
      return;
    event.preventDefault();
    if (!menuOpen) {
      last.current = key === 'ArrowUp';
      setMenuOpen(true);
      return;
    }
    const entries = items();
    if (!entries.length) return;
    const i = entries.indexOf(document.activeElement as HTMLElement);
    const next =
      key === 'Home'
        ? 0
        : key === 'End'
          ? entries.length - 1
          : key === 'ArrowUp'
            ? i <= 0
              ? entries.length - 1
              : i - 1
            : (i + 1) % entries.length;
    entries[next]?.focus();
  };
  return {
    menuOpen,
    setMenuOpen,
    accountMenuId,
    containerRef,
    menuRef,
    triggerRef,
    handleMenuKeyDown,
    closeMenuAndRestoreFocus,
  };
}
