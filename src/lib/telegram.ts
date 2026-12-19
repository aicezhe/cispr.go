// Thin, typed wrapper around the Telegram Mini App SDK (window.Telegram.WebApp).
// Every call is safe when the app is opened in a normal browser: it simply does nothing.
type WebApp = {
  initData: string;
  initDataUnsafe?: { start_param?: string }; // unsigned copy: fine for choosing a screen, never for trust
  version?: string;
  isVersionAtLeast?(v: string): boolean;
  openTelegramLink?(url: string): void; // Bot API 6.1
  shareMessage?(preparedId: string, cb?: (sent: boolean) => void): void; // Bot API 8.0
  requestWriteAccess?(cb?: (granted: boolean) => void): void; // Bot API 6.9
  onEvent?(name: string, cb: (e: { error?: string }) => void): void;
  offEvent?(name: string, cb: (e: { error?: string }) => void): void;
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

const atLeast = (v: string) => !!tg()?.isVersionAtLeast?.(v);

// ---- deep links ---------------------------------------------------------------
// An invitation link is https://t.me/<bot>/<app>?startapp=meetup_<id>; Telegram hands the value over as start_param.
const MEETUP_PARAM = /^meetup_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export const startMeetupId = (): string | null => tg()?.initDataUnsafe?.start_param?.match(MEETUP_PARAM)?.[1] ?? null;

// ---- sharing --------------------------------------------------------------------
// Preferred: a prepared message (rich card with a button) via shareMessage, if the client supports it (8.0+).
// Fallback: the plain t.me/share/url dialog via openTelegramLink (6.1+), and window.open in a normal browser.
// Returns "sent" (card sent), "opened" (share dialog opened) or "cancelled" (the user closed the dialog).
export function shareInvite(shareUrl: string, preparedId: string | null): Promise<"sent" | "opened" | "cancelled"> {
  const app = tg();
  const fallback = () => {
    if (app?.openTelegramLink) app.openTelegramLink(shareUrl);
    else window.open(shareUrl, "_blank", "noopener");
    return "opened" as const;
  };
  if (!app || !preparedId || !app.shareMessage || !atLeast("8.0")) return Promise.resolve(fallback());

  return new Promise((resolve) => {
    let error: string | undefined;
    const onFail = (e: { error?: string }) => {
      error = e?.error;
    };
    app.onEvent?.("shareMessageFailed", onFail);
    app.shareMessage!(preparedId, (sent) => {
      // the failure event may arrive just after the callback: give it a moment before deciding
      setTimeout(() => {
        app.offEvent?.("shareMessageFailed", onFail);
        if (sent) resolve("sent");
        else if (!error || error === "USER_DECLINED") resolve("cancelled");
        else resolve(fallback()); // UNSUPPORTED, MESSAGE_EXPIRED, MESSAGE_SEND_FAILED, UNKNOWN_ERROR
      }, 60);
    });
  });
}

// ---- bot write access -------------------------------------------------------------
export function requestWriteAccess(): Promise<boolean | null> {
  const app = tg();
  if (!app?.requestWriteAccess || !atLeast("6.9")) return Promise.resolve(null); // cannot ask here
  return new Promise((resolve) => app.requestWriteAccess!((granted) => resolve(granted)));
}
