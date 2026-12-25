"use client";

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/data${path}`, {
    method: init.method ?? "GET",
    headers: {
      "x-requested-with": "dashboard",
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
  }
  if (res.status === 403 && data.code === "PASSWORD_CHANGE_REQUIRED" && typeof window !== "undefined" && window.location.pathname !== "/account") {
    window.location.href = "/account";
  }
  if (!res.ok) throw new ApiError(data.error ?? "Something went wrong. Try again.", res.status, data.code);
  return data as T;
}

export async function authCall<T>(path: "/api/auth/login" | "/api/auth/logout", body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "x-requested-with": "dashboard", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? "Something went wrong. Try again.", res.status, data.code);
  return data as T;
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
