// Thin, typed wrapper around the Telegram Mini App SDK (window.Telegram.WebApp).
// Every call is safe when the app is opened in a normal browser: it simply does nothing.
type WebApp = {
  initData: string;
  ready(): void;
  expand(): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  disableVerticalSwipes?(): void;
  BackButton?: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
  HapticFeedback?: {
    impactOccurred(style: "light" | "medium" | "heavy"): void;
    notificationOccurred(type: "error" | "success" | "warning"): void;
    selectionChanged(): void;
  };
};

declare global {
  interface Window {
    Telegram?: { WebApp?: WebApp };
  }
}

export const tg = (): WebApp | undefined => (typeof window === "undefined" ? undefined : window.Telegram?.WebApp);

// Tell Telegram we are ready, go full height, and match the header to our page colour.
export function setupTelegram() {
  const app = tg();
  if (!app?.initData) return; // plain browser: the SDK script is loaded, but there is no Telegram to talk to
  app.ready();
  app.expand();
  app.setHeaderColor?.("#F4F1EA");
  app.setBackgroundColor?.("#F4F1EA");
  app.disableVerticalSwipes?.(); // otherwise scrolling down can close the Mini App
}

// Small native vibration on key actions (no-op outside Telegram).
export function haptic(kind: "tap" | "success" | "error" | "select" = "tap") {
  const h = tg()?.HapticFeedback;
  if (!h) return;
  if (kind === "success" || kind === "error") h.notificationOccurred(kind);
  else if (kind === "select") h.selectionChanged();
  else h.impactOccurred("light");
}
