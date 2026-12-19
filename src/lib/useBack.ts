"use client";

import { useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import { canGoBack, getBackHandler, markReplace, setBackHandler } from "./nav";

// One "back" for everything: header arrow, Telegram BackButton, browser back.
// Order: a screen's own step handler -> real history -> Home (deep links have no history).
export function useGoBack() {
  const router = useRouter();
  return useCallback(() => {
    const own = getBackHandler();
    if (own) return own();
    if (canGoBack()) router.back();
    else {
      markReplace("/");
      router.replace("/");
    }
  }, [router]);
}

// Screens with internal steps register how to step back while they are mounted.
export function useBackHandler(fn: (() => void) | null) {
  useEffect(() => {
    setBackHandler(fn);
    return () => setBackHandler(null);
  }, [fn]);
}
