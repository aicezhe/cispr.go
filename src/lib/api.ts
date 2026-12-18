"use client";

import { useCallback, useEffect, useState } from "react";

const KEY = "go-token";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const getToken = () => (typeof window === "undefined" ? null : localStorage.getItem(KEY));
export const setToken = (t: string | null) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));

// The store registers a function here that signs the user in again when the server says 401.
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Нет соединения. Проверьте интернет.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/api/auth")) onUnauthorized?.();
    throw new ApiError(res.status, data?.error ?? "Ошибка сервера");
  }
  return data as T;
}

// Minimal data-fetching hook (what SWR/React Query do, without the dependency).
// Keeps showing the old data while a new request is in flight; reload() refetches.
export function useApi<T>(path: string | null) {
  const [res, setRes] = useState<{ path: string | null; n: number; data?: T; error?: ApiError }>({ path: null, n: 0 });
  const [n, setN] = useState(0);

  useEffect(() => {
    if (!path) return;
    let stale = false;
    api<T>(path).then(
      (data) => !stale && setRes({ path, n, data }),
      (error) => !stale && setRes({ path, n, error }),
    );
    return () => {
      stale = true; // ignore the answer if the path changed or the component unmounted
    };
  }, [path, n]);

  const reload = useCallback(() => setN((x) => x + 1), []);
  const current = res.path === path;
  const done = current && res.n === n;
  return {
    data: current ? res.data : undefined,
    error: done ? res.error : undefined,
    loading: !!path && !done,
    reload,
  };
}
