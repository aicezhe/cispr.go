"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, getToken, setGateHandler, setToken, setUnauthorizedHandler } from "./api";
import { ActivityId, Meetup, Profile, isUpcoming } from "./data";
import { setupTelegram, tg } from "./telegram";

// Global client state, via React Context (no library needed for this size):
//  - auth: who is signed in
//  - mine: every meetup I created or joined, past and future (home, "Встречи" tab)
//  - readyFilter: the type chip chosen on "Готовые встречи", kept while you open a meetup and come back
//  - toast
// Everything else (places, meetup lists) is fetched per screen with useApi.

export type Auth = { status: "loading" } | { status: "ready"; me: Profile } | { status: "error"; message: string } | { status: "gate"; url: string };

type Store = {
  auth: Auth;
  retryAuth: () => void;
  setMe: (me: Profile) => void;
  mine: Meetup[] | null; // null while loading
  refreshMine: () => Promise<void>;
  upcoming: Meetup[]; // my meetups that have not happened yet, nearest first
  readyFilter: ActivityId | "all";
  setReadyFilter: (f: ActivityId | "all") => void;
  toast: string | null;
  showToast: (text: string) => void;
};

const Ctx = createContext<Store | null>(null);

// Order of attempts: saved token -> Telegram initData -> test login (browser only).
async function authenticate(): Promise<Profile> {
  if (getToken()) {
    try {
      return await api<Profile>("/api/me");
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) throw e;
      setToken(null);
    }
  }
  const initData = tg()?.initData;
  if (initData) {
    setToken((await api<{ token: string }>("/api/auth/telegram", { body: { initData } })).token);
    return api<Profile>("/api/me");
  }
  try {
    const user = Number(localStorage.getItem("go-dev-user") ?? 0);
    setToken((await api<{ token: string }>("/api/auth/dev", { body: { user } })).token);
    return await api<Profile>("/api/me");
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) throw new ApiError(403, "Откройте приложение через Telegram");
    throw e;
  }
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [auth, setAuth] = useState<Auth>({ status: "loading" });
  const [mine, setMine] = useState<Meetup[] | null>(null);
  const [readyFilter, setReadyFilter] = useState<ActivityId | "all">("all");
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const refreshMine = useCallback(async () => {
    try {
      setMine(await api<Meetup[]>("/api/meetups/mine"));
    } catch {
      setMine((m) => m ?? []); // keep what we have; the screen still works
    }
  }, []);

  const boot = useCallback(async () => {
    try {
      const me = await authenticate();
      setAuth({ status: "ready", me });
      void refreshMine();
    } catch (e) {
      if (e instanceof ApiError && e.code === "subscribe_required") setAuth({ status: "gate", url: e.url ?? "" });
      else setAuth({ status: "error", message: e instanceof Error ? e.message : "Не удалось войти" });
    }
  }, [refreshMine]);

  const retryAuth = useCallback(() => {
    setAuth({ status: "loading" });
    void boot();
  }, [boot]);

  useEffect(() => {
    setupTelegram();
    // boot() talks to the server and only sets state after awaiting, i.e. not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void boot();
    setUnauthorizedHandler(() => {
      setToken(null);
      setAuth({ status: "loading" });
      void boot();
    });
    setGateHandler((url) => setAuth({ status: "gate", url }));
    return () => {
      setUnauthorizedHandler(null);
      setGateHandler(null);
    };
  }, [boot]);

  const showToast = useCallback((text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  const upcoming = useMemo(() => (mine ?? []).filter(isUpcoming).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)), [mine]);
  const setMe = useCallback((me: Profile) => setAuth({ status: "ready", me }), []);

  const value = useMemo<Store>(
    () => ({ auth, retryAuth, setMe, mine, refreshMine, upcoming, readyFilter, setReadyFilter, toast, showToast }),
    [auth, retryAuth, setMe, mine, refreshMine, upcoming, readyFilter, setReadyFilter, toast, showToast],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useStore must be used inside <StoreProvider>");
  return v;
}

// Pages below the auth gate always have a signed-in user.
export function useMe(): Profile {
  const { auth } = useStore();
  if (auth.status !== "ready") throw new Error("useMe called before sign-in");
  return auth.me;
}
