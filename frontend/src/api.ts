const KEY = "twiggy.token";
let memory: string | null = null; // fallback when storage is blocked

export const session = {
  get(): string | null {
    try { return sessionStorage.getItem(KEY) ?? memory; } catch { return memory; }
  },
  set(token: string | null) {
    memory = token;
    try {
      if (token) sessionStorage.setItem(KEY, token);
      else sessionStorage.removeItem(KEY);
    } catch { /* memory only */ }
    if (!token) window.dispatchEvent(new Event("signed-out"));
  },
};

export class ApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export async function send(method: string, path: string, body?: unknown, signal?: AbortSignal) {
  const token = session.get();
  const response = await fetch(`/api/v1/${path}`, {
    method,
    signal,
    headers: {
      ...(body !== undefined && { "Content-Type": "application/json" }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch((error) => {
    if (error.name === "AbortError") throw error;
    throw new ApiError("OFFLINE", "Cannot reach the server. Check your connection and try again.");
  });
  if (!response.ok) {
    const error = (await response.json().catch(() => null))?.error;
    if (response.status === 401 && token) session.set(null); // expired session
    const field = error?.details?.fields?.[0];
    const message = field ? `${field.field.replace("body.", "")}: ${field.message}` : error?.message;
    throw new ApiError(error?.code ?? "HTTP", message ?? `Request failed (${response.status}).`);
  }
  return response;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  return (await (await send(method, path, body)).json()).data as T;
}

export const rupees = (value: number) => `₹${value.toLocaleString("en-IN")}`;
export const words = (value: string) =>
  value.replaceAll("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";
