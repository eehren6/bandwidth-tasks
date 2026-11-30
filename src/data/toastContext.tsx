import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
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

  const pushToast = useCallback((message: string, actionLabel?: string, onAction?: () => void) => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-2), { id, message, actionLabel, onAction }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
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
                t.onAction?.();
                dismissToast(t.id);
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
