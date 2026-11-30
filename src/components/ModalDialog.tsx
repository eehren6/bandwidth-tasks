import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

const openModalStack: symbol[] = [];
let savedBodyOverflow: string | null = null;

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface ModalDialogProps {
  onClose: () => void;
  ariaLabel: string;
  as?: 'div' | 'form';
  onSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
  onPaste?: (e: React.ClipboardEvent<HTMLElement>) => void;
  surfaceStyle?: React.CSSProperties;
  backdropStyle?: React.CSSProperties;
  surfaceClassName?: string;
  children: React.ReactNode;
}

export const ModalDialog: React.FC<ModalDialogProps> = ({
  onClose,
  ariaLabel,
  as = 'div',
  onSubmit,
  onPaste,
  surfaceStyle,
  backdropStyle,
  surfaceClassName = 'dialog-surface',
  children,
}) => {
  const surfaceRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const modalId = Symbol(ariaLabel);
    const previouslyFocused = document.activeElement as HTMLElement | null;

    if (openModalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openModalStack.push(modalId);

    const surface = surfaceRef.current;
    if (surface && !surface.contains(document.activeElement)) {
      const isCoarsePointer =
        typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches);
      if (isCoarsePointer) {
        surface.focus();
      } else {
        const firstFocusable = surface.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
        if (firstFocusable) {
          firstFocusable.focus();
        } else {
          surface.focus();
        }
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (openModalStack[openModalStack.length - 1] !== modalId) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab' && surfaceRef.current) {
        const focusables = Array.from(
          surfaceRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);

        if (focusables.length === 0) {
          e.preventDefault();
          surfaceRef.current.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !surfaceRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !surfaceRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      const idx = openModalStack.lastIndexOf(modalId);
      if (idx !== -1) openModalStack.splice(idx, 1);

      if (openModalStack.length === 0 && savedBodyOverflow !== null) {
        document.body.style.overflow = savedBodyOverflow;
        savedBodyOverflow = null;
      }

      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [ariaLabel]);

  const content =
    as === 'form' ? (
      <form
        ref={(node) => {
          surfaceRef.current = node;
        }}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={surfaceClassName}
        style={surfaceStyle}
        onClick={(e) => e.stopPropagation()}
        onSubmit={onSubmit}
        onPaste={onPaste}
      >
        {children}
      </form>
    ) : (
      <div
        ref={(node) => {
          surfaceRef.current = node;
        }}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={surfaceClassName}
        style={surfaceStyle}
        onClick={(e) => e.stopPropagation()}
        onPaste={onPaste}
      >
        {children}
      </div>
    );

  const backdrop = (
    <div
      className="dialog-backdrop"
      style={backdropStyle}
      onClick={(e) => {
        e.stopPropagation();
        onCloseRef.current();
      }}
    >
      {content}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(backdrop, document.body) : backdrop;
};

interface ImageLightboxProps {
  src: string;
  alt: string;
  onClose: () => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({ src, alt, onClose }) => (
  <ModalDialog
    onClose={onClose}
    ariaLabel={`Image preview: ${alt}`}
    backdropStyle={{ zIndex: 999 }}
    surfaceClassName=""
    surfaceStyle={{
      maxWidth: '92vw',
      maxHeight: '90vh',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: 10,
      outline: 'none',
    }}
  >
    <img
      src={src}
      alt={alt}
      style={{
        maxWidth: '90vw',
        maxHeight: '82vh',
        borderRadius: 16,
        objectFit: 'contain',
        boxShadow: '0 12px 40px rgba(0,0,0,0.45)',
      }}
    />
    <button type="button" className="btn btn-filled btn-sm" onClick={onClose}>
      <Icon name="close" size={16} />
      Close Preview
    </button>
  </ModalDialog>
);
