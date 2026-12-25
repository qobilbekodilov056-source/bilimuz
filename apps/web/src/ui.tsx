import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useId,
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
export function useData<T = any>(path: string, enabled = true) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState<unknown>(null),
    [loading, setLoading] = useState(true),
    [version, setVersion] = useState(0);
  useEffect(() => {
    if(!enabled){setData(null);setError(null);setLoading(false);return;}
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
  }, [path, version, enabled]);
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

// Attach the origin to the actual history entry synchronously. React may
// defer route rendering; a reload before a layout effect must not lose it.
type BackEntry = { key: string; idx: number; delta: number };
type RouterHistoryState = { key?: string; idx?: number; bilimuzBack?: BackEntry; [key: string]: unknown };
function backEntry(state:RouterHistoryState|null,key:string):BackEntry|null {
  const entry=state?.bilimuzBack;
  return entry && entry.key===key && entry.idx===state?.idx &&
    Number.isSafeInteger(entry.idx) && Number.isSafeInteger(entry.delta) &&
    entry.idx>=0 && entry.delta>=0 && entry.delta<=entry.idx ? entry : null;
}
function readBackEntry(key:string):BackEntry|null {
  return backEntry(window.history.state,key);
}
let historyInstalled=false;
export function installNavigationHistory(){
  if(historyInstalled)return;
  historyInstalled=true;
  const history=window.history;
  const push=history.pushState.bind(history);
  const replace=history.replaceState.bind(history);
  function tracked(data:unknown,url:string|URL|null|undefined,action:"push"|"replace"):unknown {
    if(!data||typeof data!=="object")return data;
    const next=data as RouterHistoryState;
    const idx=next.idx;
    if(typeof idx!=="number"||!Number.isSafeInteger(idx)||idx<0)return data;
    const key=typeof next.key==="string"?next.key:"default";
    const prior=history.state as RouterHistoryState|null;
    const previous=backEntry(prior,prior?.key??"default");
    let delta=backEntry(next,key)?.delta??0;
    if(action==="push"&&typeof prior?.idx==="number"&&idx===prior.idx+1){
      const target=url==null?new URL(window.location.href):new URL(url,window.location.href);
      if(target.origin===window.location.origin){
        delta=target.pathname!==window.location.pathname?1:previous&&previous.delta>0?previous.delta+1:0;
      }
    } else if(action==="replace"&&prior?.idx===idx){
      delta=previous?.delta??delta;
    }
    return {...next,bilimuzBack:{key,idx,delta} satisfies BackEntry};
  }
  history.pushState=(data,unused,url)=>push(tracked(data,url,"push"),unused,url);
  history.replaceState=(data,unused,url)=>replace(tracked(data,url,"replace"),unused,url);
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
        // During a deferred route transition the previous screen may still be visible.
        // Never let its fallback replace the new browser entry.
        const currentKey = window.history.state?.key ?? "default";
        if (currentKey !== location.key) { event.preventDefault(); return; }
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
