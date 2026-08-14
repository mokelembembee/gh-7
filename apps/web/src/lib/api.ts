// Tiny client for the JSON API: unwraps `{ error }` bodies into typed errors.
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// The standalone API runs on its own origin (default :3300); the web app is no
// longer a proxy in front of it, so every request is cross-origin and must name
// the API host and carry the session cookie explicitly. Override the host with
// VITE_API_URL (e.g. a public API domain in prod). A `/api/...` path already
// carries the mount prefix, so this is just the origin.
export const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:3300";

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, { credentials: "include", ...init });
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON body (proxy error page etc.) — fall through to status message.
  }
  if (!response.ok) {
    const message =
      (data as { error?: string } | null)?.error ?? `Request failed (${response.status}).`;
    throw new ApiError(response.status, message);
  }
  return data as T;
}

export function postJson<T = { ok: true }>(path: string, body?: unknown): Promise<T> {
  return apiFetch<T>(path, {
    method: "POST",
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
}
