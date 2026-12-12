export function studentEducationHeaders(): Record<string,string> {
  try {
    const session = JSON.parse(localStorage.getItem("bilimuz_student_session") || "null");
    if (typeof session?.code === "string" && session.code.length <= 64 && Number(session.exp) > Date.now()) {
      const code = session.code.trim().toUpperCase().replace(/[\s-]+/g, "");
      if (/^(?:[A-F0-9]{32}|[A-Z0-9]{6})$/.test(code)) return { "X-Student-Code": code };
    }
  } catch { /* Missing or expired student session. */ }
  return {};
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: { field: string; message: string }[],
  ) {
    super(message);
  }
}
export async function api<T = any>(
  path: string,
  options: {
    method?: string;
    data?: unknown;
    form?: FormData;
    signal?: AbortSignal;
    token?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<T> {
  const csrf =
    document.cookie
      .split("; ")
      .find((x) => x.startsWith("testlab_csrf="))
      ?.split("=")[1] || "";
  const pathname = path.split("?")[0];
  const method = options.method || "GET";
  const education = (method === "GET" && /^\/api\/v2\/(?:library|public\/practice)\/[^/]+$/.test(pathname))
    || (method === "POST" && /^\/api\/v2\/public\/practice\/[^/]+\/grade$/.test(pathname));
  const response = await fetch(path, {
    method: options.method || "GET",
    signal: options.signal,
    credentials: "same-origin",
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      "X-CSRF-Token": decodeURIComponent(csrf),
      ...(options.form
        ? {}
        : options.data !== undefined
          ? { "Content-Type": "application/json" }
          : {}),
      ...(options.token ? { "X-Attempt-Token": options.token } : {}),
      ...(education ? studentEducationHeaders() : {}),
      ...options.headers,
    },
    body:
      options.form ||
      (options.data !== undefined ? JSON.stringify(options.data) : undefined),
  }).catch((error:unknown)=>{
    if(error instanceof DOMException && error.name==="AbortError")throw error;
    throw new ApiError(0,"Server bilan aloqa uzildi. Internetni tekshiring. Saqlash so‘rovi yuborilgan bo‘lsa, qayta bosishdan oldin ro‘yxatni yangilang.");
  });
  let data: any;
  try {
    data = await response.json();
  } catch {
    throw new ApiError(response.status, "Server javobini o‘qib bo‘lmadi");
  }
  if (!response.ok)
    throw new ApiError(
      response.status,
      data.error || "So‘rov bajarilmadi",
      data.issues,
    );
  return data as T;
}
export const uuidToken = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
