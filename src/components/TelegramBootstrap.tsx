"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { markReplace } from "@/lib/nav";
import { useStore } from "@/lib/store";
import { requestWriteAccess, startMeetupId, tg } from "@/lib/telegram";
import type { Profile } from "@/lib/data";

// Runs once the user is signed in (so the profile exists):
//  1. an invitation link (start_param = meetup_<id>) opens that meetup;
//  2. asks, once, whether the bot may write to the user, and stores the answer on the profile.
export function TelegramBootstrap() {
  const router = useRouter();
  const { auth, setMe } = useStore();
  const ready = auth.status === "ready";
  const me = auth.status === "ready" ? auth.me : null;

  useEffect(() => {
    if (!ready) return;
    const id = startMeetupId();
    // sessionStorage: a page reload inside the same Mini App session must not teleport the user again
    if (id && sessionStorage.getItem("go-start-handled") !== id) {
      sessionStorage.setItem("go-start-handled", id);
      markReplace(`/meetups/${id}`);
      router.replace(`/meetups/${id}`);
    }
  }, [ready, router]);

  const asked = me ? me.canReceiveBotMessages : true;
  useEffect(() => {
    if (!ready || asked || !tg()?.initData || localStorage.getItem("go-write-asked")) return;
    localStorage.setItem("go-write-asked", "1"); // ask once, never nag
    void (async () => {
      const granted = await requestWriteAccess();
      if (granted === null) {
        localStorage.removeItem("go-write-asked"); // this client cannot ask; maybe another one can later
        return;
      }
      try {
        const r = await api<{ canReceiveBotMessages: boolean }>("/api/me/bot-access", { body: { granted } });
        setMe({ ...(me as Profile), canReceiveBotMessages: r.canReceiveBotMessages });
      } catch {}
    })();
  }, [ready, asked, me, setMe]);

  return null;
}
