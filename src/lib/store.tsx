"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, getToken, setToken, setUnauthorizedHandler } from "./api";
import { Criteria, EMPTY_CRITERIA, Meetup, Profile } from "./data";
import { setupTelegram, tg } from "./telegram";

// Global client state, via React Context (no library needed for this size):
//  - auth: who is signed in
//  - mine: the meetups I take part in (used by the home screen, tabs and chats)
//  - criteria: answers from the search wizard
//  - toast + local chat notes
// Everything else (places, meetup lists) is fetched per screen with useApi.

export type Auth = { status: "loading" } | { status: "ready"; me: Profile } | { status: "error"; message: string };
export type Note = { id: string; text: string; at: string };

type Store = {
  auth: Auth;
  retryAuth: () => void;
  setMe: (me: Profile) => void;
  mine: Meetup[] | null; // null while loading
  refreshMine: () => Promise<void>;
  criteria: Criteria;
  setCriteria: (patch: Partial<Criteria>) => void;
  resetCriteria: (activity?: Criteria["activity"]) => void;
  notes: Record<string, Note[]>; // chat messages, stored on this device only (no chat backend yet)
  addNote: (meetupId: string, text: string) => void;
  toast: string | null;
  showToast: (text: string) => void;
};

const Ctx = createContext<Store | null>(null);
const NOTES_KEY = "go-chat-notes-v1";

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
  const [criteria, setCriteriaState] = useState<Criteria>(EMPTY_CRITERIA);
  const [notes, setNotes] = useState<Record<string, Note[]>>({});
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
      setAuth({ status: "error", message: e instanceof Error ? e.message : "Не удалось войти" });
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
    return () => setUnauthorizedHandler(null);
  }, [boot]);

  // Chat notes live in localStorage; loaded after mount because the server cannot read it.
  /* eslint-disable react-hooks/set-state-in-effect -- reading localStorage is only possible after mount */
  useEffect(() => {
    try {
      setNotes(JSON.parse(localStorage.getItem(NOTES_KEY) ?? "{}"));
    } catch {}
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  const addNote = useCallback((meetupId: string, text: string) => {
    const at = new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    setNotes((all) => {
      const next = { ...all, [meetupId]: [...(all[meetupId] ?? []), { id: crypto.randomUUID(), text, at }] };
      localStorage.setItem(NOTES_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const showToast = useCallback((text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  const setCriteria = useCallback((patch: Partial<Criteria>) => setCriteriaState((c) => ({ ...c, ...patch })), []);
  const resetCriteria = useCallback((activity: Criteria["activity"] = null) => setCriteriaState({ ...EMPTY_CRITERIA, activity }), []);
  const setMe = useCallback((me: Profile) => setAuth({ status: "ready", me }), []);

  const value = useMemo<Store>(
    () => ({ auth, retryAuth, setMe, mine, refreshMine, criteria, setCriteria, resetCriteria, notes, addNote, toast, showToast }),
    [auth, retryAuth, setMe, mine, refreshMine, criteria, setCriteria, resetCriteria, notes, addNote, toast, showToast],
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
