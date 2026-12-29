import { localTodayIso } from "./utils";

export const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const BASE = API_BASE;

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Share one in-flight GET when multiple components ask for the same endpoint
// at the same moment (for example the shell focus bar and Focus page both
// requesting /focus/lock). Non-GET requests are never deduplicated.
const inflightGets = new Map<string, Promise<unknown>>();

export function api<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const key = method === "GET" ? `${localTodayIso()}:${path}` : null;
  if (key) {
    const existing = inflightGets.get(key) as Promise<T> | undefined;
    if (existing) return existing;
  }
  const request = requestApi<T>(path, init);
  if (key) {
    inflightGets.set(key, request);
    const clear = () => {
      if (inflightGets.get(key) === request) inflightGets.delete(key);
    };
    request.then(clear, clear);
  }
  return request;
}

async function requestApi<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/api${path}`, {
      ...init,
      cache: "no-store",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        // The backend runs in UTC; day buckets and "today" follow the
        // calendar where the person using the dashboard actually is.
        "X-Liveit-Date": localTodayIso(),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(
      0,
      "We couldn't reach Liveit. Check your connection and try again.",
    );
  }

  if (response.status === 401) {
    window.dispatchEvent(new Event("liveit:unauthorized"));
  }

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      if (Array.isArray(body?.detail)) {
        // FastAPI validation errors: [{loc, msg, type}, ...]. String()
        // on that array would render "[object Object]" to the user.
        detail = body.detail
          .map((item: unknown) =>
            item && typeof item === "object" && "msg" in item
              ? String((item as { msg: unknown }).msg)
              : String(item),
          )
          .filter(Boolean)
          .join(" ");
      } else if (body?.detail) detail = String(body.detail);
      else if (body?.error?.message) detail = String(body.error.message);
    } catch {
      /* keep the status text */
    }
    // Keep useful validation messages, but never show a stack-trace-ish
    // status line to the person using the app.
    if (response.status >= 500) {
      detail = "Liveit had a problem on its side. Please try again.";
    } else if (response.status === 403) {
      detail = "That request was blocked. Refresh the page and try again.";
    } else if (response.status === 404) {
      detail = "That page or record isn't available.";
    } else if (response.status === 429) {
      detail = "Too many requests just now. Try again in a moment.";
    }
    throw new ApiError(response.status, detail);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}


/** Download the account export with the same client-day header as api(). */
export async function downloadExport(days = 365): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/api/export?days=${days}`, {
      cache: "no-store",
      credentials: "include",
      headers: { "X-Liveit-Date": localTodayIso() },
    });
  } catch {
    throw new ApiError(
      0,
      "We couldn't reach Liveit. Check your connection and try again.",
    );
  }
  if (response.status === 401) {
    window.dispatchEvent(new Event("liveit:unauthorized"));
  }
  if (!response.ok) throw new ApiError(response.status, "Export failed");
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `liveit-export-${localTodayIso()}.json`;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  // Firefox only starts the download for an anchor attached to the document,
  // and revoking the object URL in the same tick can cancel it before the
  // download has read the blob.
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
