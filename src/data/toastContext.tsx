import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { makeId } from './storeHelpers';

export interface ToastNotice {
  id: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastActionsValue {
  pushToast: (message: string, actionLabel?: string, onAction?: () => void) => void;
  dismissToast: (id: string) => void;
}

const ToastActionsContext = createContext<ToastActionsValue | null>(null);
const ToastListContext = createContext<ToastNotice[]>([]);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const dismissTimerRef = useRef<number | null>(null);
  const activeToastIdRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
      }
    };
  }, []);

  const pushToast = useCallback((message: string, actionLabel?: string, onAction?: () => void) => {
    const id = makeId('toast');
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    activeToastIdRef.current = id;
    // Always replace any currently open toast so only one toast is shown at a time
    setToasts([{ id, message, actionLabel, onAction }]);
    dismissTimerRef.current = window.setTimeout(() => {
      if (activeToastIdRef.current === id) {
        dismissTimerRef.current = null;
        activeToastIdRef.current = null;
      }
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    if (activeToastIdRef.current === id) {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      activeToastIdRef.current = null;
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const actions = useMemo(() => ({ pushToast, dismissToast }), [pushToast, dismissToast]);

  return (
    <ToastActionsContext.Provider value={actions}>
      <ToastListContext.Provider value={toasts}>{children}</ToastListContext.Provider>
    </ToastActionsContext.Provider>
  );
};

export function useToastActions(): ToastActionsValue {
  const ctx = useContext(ToastActionsContext);
  if (!ctx) throw new Error('useToastActions must be used inside ToastProvider');
  return ctx;
}

export function useToastList(): ToastNotice[] {
  return useContext(ToastListContext);
}

export const ToastViewport: React.FC = () => {
  const toasts = useToastList();
  const { dismissToast } = useToastActions();

  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast-item">
          <span>{t.message}</span>
          {t.actionLabel && t.onAction && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                dismissToast(t.id);
                t.onAction?.();
              }}
            >
              {t.actionLabel}
            </button>
          )}
        </div>
      ))}
    </div>
  );
};
