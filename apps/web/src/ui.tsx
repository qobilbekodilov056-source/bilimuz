import { Link, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { api } from "./api";
import { AlertCircle, ArrowRight, Check, LoaderCircle, X, ArrowLeft,
} from "lucide-react";
export const ToastContext = createContext<(text: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 5000);
    return () => clearTimeout(t);
  }, [message]);
  return (
    <ToastContext.Provider value={setMessage}>
      {children}
      {message && (
        <div className="toast" role="status">
          <Check size={18} />
          {message}
          <button aria-label="Yopish" onClick={() => setMessage("")}>
            <X size={16} />
          </button>
        </div>
      )}
    </ToastContext.Provider>
  );
}
export function Busy() {
  return (
    <div className="busy" role="status">
      <LoaderCircle className="spin" size={25} />
      <span>Ma’lumot yuklanmoqda…</span>
    </div>
  );
}
export function ErrorBox({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <div className="error-box" role="alert">
      <AlertCircle size={22} />
      <div>
        <strong>Amal bajarilmadi</strong>
        <p>{error instanceof Error ? error.message : String(error)}</p>
        {retry && (
          <button className="btn secondary" onClick={retry}>
            Qayta urinish
          </button>
        )}
      </div>
    </div>
  );
}
export function Empty({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-mark">
        <ArrowRight size={26} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}
export function Modal({
  title,
  children,
  close,
  className = "",
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    if (el && !el.open) el.showModal();
    return () => {
      if (el?.open) el.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${className}`.trim()}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) close();
      }}
    >
      <div className="modal-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-btn" onClick={close} aria-label="Oynani yopish">
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {isValidElement(children)
        ? cloneElement(
            children as ReactElement<{
              id: string;
              "aria-describedby"?: string;
            }>,
            { id, ...(hint ? { "aria-describedby": id + "-hint" } : {}) },
          )
        : children}
      {hint && <small id={id + "-hint"}>{hint}</small>}
    </div>
  );
}
export function Pill({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={"pill " + tone}>{children}</span>;
}
export function PageTitle({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      <div className="actions">{actions}</div>
    </div>
  );
}
export function useData<T = any>(path: string) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState<unknown>(null),
    [loading, setLoading] = useState(true),
    [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api<T>(path, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setData(value);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [path, version]);
  return { data, error, loading, reload: () => setVersion((v) => v + 1) };
}
export function useDebounce(value: string, delay = 300) {
  const [v, set] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => set(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return v;
}

// Back navigation belongs to the browser history entry, not the signed-in role.
type BackEntry = { key: string; idx: number; delta: number };
function readBackEntry(key: string): BackEntry | null {
  const state = window.history.state;
  const entry = state?.bilimuzBack as BackEntry | undefined;
  return entry && entry.key === key && entry.idx === state.idx &&
    Number.isSafeInteger(entry.idx) && Number.isSafeInteger(entry.delta) &&
    entry.delta >= 0 && entry.delta <= entry.idx ? entry : null;
}

// Mount once above Routes so loading/error boundaries cannot reset navigation.
export function NavigationHistory({ children }: { children: ReactNode }) {
  const location = useLocation();
  const action = useNavigationType();
  const previous = useRef<(BackEntry & { pathname: string }) | null>(null);

  useLayoutEffect(() => {
    const state = window.history.state;
    const idx = state?.idx;
    if (!Number.isSafeInteger(idx) || idx < 0) {
      previous.current = null;
      return;
    }
    const known = readBackEntry(location.key);
    const prior = previous.current;
    let delta = known?.delta ?? 0;
    if (!known && prior) {
      if (action === "PUSH" && idx === prior.idx + 1) {
        // Query/hash navigation within a page (e.g. a book chapter) is not a new origin.
        delta = prior.pathname !== location.pathname ? 1 : prior.delta > 0 ? prior.delta + 1 : 0;
      } else if (action === "REPLACE" && idx === prior.idx) {
        delta = prior.delta;
      }
    }
    const entry: BackEntry = { key: location.key, idx, delta };
    previous.current = { ...entry, pathname: location.pathname };
    if (!known) {
      try {
        window.history.replaceState({ ...state, bilimuzBack: entry }, "");
      } catch { /* If browser history storage is blocked, use the explicit fallback. */ }
    }
  }, [location.key, location.pathname, action]);

  return <>{children}</>;
}

export function SmartBackLink({
  fallback = "/",
  label = "Orqaga",
  className = "back-link",
  style,
}: {
  fallback?: string;
  label?: string;
  className?: string;
  style?: import("react").CSSProperties;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <Link
      to={fallback}
      replace
      className={className}
      style={style}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const entry = readBackEntry(location.key);
        if (entry && entry.delta > 0) {
          event.preventDefault();
          navigate(-entry.delta);
        }
      }}
    >
      <ArrowLeft size={16} />
      {label}
    </Link>
  );
}
