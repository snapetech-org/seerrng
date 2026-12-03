import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

export interface ToastOptions {
  /** one button in the toast, such as Undo; it closes the toast when pressed */
  action?: { label: string; run: () => void };
  /** how long the toast stays, in milliseconds (default 4.2 s) */
  duration?: number;
}

const Ctx = createContext<(msg: string, options?: ToastOptions) => void>(
  () => {}
);
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState('');
  const [show, setShow] = useState(false);
  const [action, setAction] = useState<ToastOptions['action']>();
  const t = useRef<number>(0);
  const toast = useCallback((m: string, options: ToastOptions = {}) => {
    setMsg(m);
    setAction(options.action);
    setShow(true);
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => {
      setShow(false);
      setAction(undefined);
    }, options.duration ?? 4200);
  }, []);
  return (
    <Ctx.Provider value={toast}>
      {children}
      {/* outside #root: an open sheet makes #root inert, which would silence the toast it fires
          as it closes */}
      {createPortal(
        <div className={`toast ${show ? 'show' : ''}`} role="status">
          <span>{msg}</span>
          {show && action && (
            <button
              type="button"
              onClick={() => {
                window.clearTimeout(t.current);
                setShow(false);
                setAction(undefined);
                action.run();
              }}
            >
              {action.label}
            </button>
          )}
        </div>,
        document.body
      )}
    </Ctx.Provider>
  );
}
