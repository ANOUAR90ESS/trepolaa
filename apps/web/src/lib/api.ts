"use client";

import type { ApiErrorBody } from "@wms/shared";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

let accessToken: string | null = null;
let refreshToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setTokens(tokens: { accessToken: string; refreshToken?: string } | null) {
  accessToken = tokens?.accessToken ?? null;
  if (tokens?.refreshToken) refreshToken = tokens.refreshToken;
  if (!tokens) refreshToken = null;

  if (typeof window !== "undefined") {
    if (tokens) {
      localStorage.setItem("wms.accessToken", tokens.accessToken);
      if (tokens.refreshToken) localStorage.setItem("wms.refreshToken", tokens.refreshToken);
    } else {
      localStorage.removeItem("wms.accessToken");
      localStorage.removeItem("wms.refreshToken");
    }
  }
}

export function loadTokensFromStorage() {
  if (typeof window === "undefined") return;
  accessToken = localStorage.getItem("wms.accessToken");
  refreshToken = localStorage.getItem("wms.refreshToken");
}

export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

export class ApiError extends Error {
  status: number;
  body?: ApiErrorBody;
  constructor(status: number, message: string, body?: ApiErrorBody) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function tryRefresh(): Promise<boolean> {
  if (!refreshToken) return false;
  const res = await fetch(`${API_URL}/api/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken }),
  });
  if (!res.ok) return false;
  const data = await res.json();
  setTokens({ accessToken: data.accessToken });
  return true;
}

/**
 * Every request goes through here so the 401 -> refresh -> retry-once
 * flow (and the "log the user out if refresh also fails" flow) happens in
 * exactly one place instead of being duplicated per call site.
 */
export async function apiFetch<T>(path: string, options: RequestInit = {}, _retried = false): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...options.headers,
    },
  });

  if (res.status === 401 && !_retried) {
    const refreshed = await tryRefresh();
    if (refreshed) return apiFetch<T>(path, options, true);
    setTokens(null);
    onUnauthorized?.();
    throw new ApiError(401, "Session expired");
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => undefined)) as ApiErrorBody | undefined;
    throw new ApiError(res.status, body?.error?.message ?? res.statusText, body);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

export const api = {
  get: <T>(path: string) => apiFetch<T>(path, { method: "GET" }),
  post: <T>(path: string, body?: unknown) => apiFetch<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) => apiFetch<T>(path, { method: "PATCH", body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) => apiFetch<T>(path, { method: "PUT", body: body ? JSON.stringify(body) : undefined }),
};

export function getAccessToken() {
  return accessToken;
}
