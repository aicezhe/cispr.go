"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { useEffect } from "react";
import { TAB_PATHS } from "@/lib/nav";
import { tg } from "@/lib/telegram";
import { useGoBack } from "@/lib/useBack";
import { useStore } from "@/lib/store";
import { TelegramBootstrap } from "./TelegramBootstrap";
import { Icon, IconName } from "./Icon";
import { Button } from "./ui";

const TABS: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Главная", icon: "home" },
  { href: "/my", label: "Встречи", icon: "calendar" },
  { href: "/profile", label: "Профиль", icon: "user" },
];

function Splash() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4">
      <span className="font-serif text-6xl italic text-gold">go</span>
      <span className="h-px w-16 animate-pulse bg-gold" />
    </div>
  );
}

function SignInError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-10 text-center">
      <span className="font-serif text-5xl italic text-gold">go</span>
      <p className="mb-8 mt-6 text-sm leading-relaxed text-muted">{message}</p>
      <div className="w-44">
        <Button variant="ghost" onClick={onRetry}>Повторить</Button>
      </div>
    </div>
  );
}

// The channel gate: the server says the user is not subscribed. «Проверить снова» signs in again (the server asks Telegram once more).
function GateScreen({ url, onCheck }: { url: string; onCheck: () => void }) {
  const open = () => {
    const app = tg();
    if (!url) return;
    if (app?.openTelegramLink) app.openTelegramLink(url);
    else window.open(url, "_blank", "noopener");
  };
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-10 text-center">
      <span className="font-serif text-5xl italic text-gold">go</span>
      <p className="mb-8 mt-6 text-sm leading-relaxed text-muted">Чтобы пользоваться приложением, подпишитесь на наш канал. Потом нажмите «Проверить снова».</p>
      <div className="w-full max-w-[220px] space-y-2">
        {url && <Button onClick={open}>📣 Подписаться</Button>}
        <Button variant="ghost" onClick={onCheck}>Проверить снова</Button>
      </div>
    </div>
  );
}

// Telegram's native BackButton: shown on every screen that is not a tab, wired to the same back logic as the header arrow.
function TelegramBackButton({ path }: { path: string }) {
  const goBack = useGoBack();
  const isTab = TAB_PATHS.includes(path);
  useEffect(() => {
    const btn = tg()?.BackButton;
    if (!btn) return; // plain browser, or an old Telegram client: the header arrow still works
    if (isTab) {
      btn.hide();
      return;
    }
    btn.show();
    btn.onClick(goBack);
    return () => btn.offClick(goBack);
  }, [isTab, goBack]);
  return null;
}

// A mobile-width column (max 430px), centered. On a phone it fills the screen; on a desktop it stays a narrow column.
// Until the user is signed in, only a splash or an error is shown, so every screen can assume a signed-in user.
export function PhoneShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { auth, retryAuth, toast } = useStore();
  const showTabs = auth.status === "ready" && TABS.some((t) => t.href === path);

  return (
    <div className="flex min-h-dvh justify-center">
      <div className="relative flex h-dvh w-full max-w-[430px] flex-col overflow-hidden bg-page md:border-x md:border-line">
        <TelegramBackButton path={path} />
        <TelegramBootstrap />
        <main className="no-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pt-[env(safe-area-inset-top)]">
          {auth.status === "loading" && <Splash />}
          {auth.status === "error" && <SignInError message={auth.message} onRetry={retryAuth} />}
          {auth.status === "gate" && <GateScreen url={auth.url} onCheck={retryAuth} />}
          {auth.status === "ready" && children}
        </main>

        {showTabs && (
          <nav className="absolute inset-x-0 bottom-0 z-20 min-h-[78px] border-t border-line bg-cream px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="relative flex h-full min-h-[66px]">
              {/* One gold bar for all tabs: it slides (translateX) instead of fading in and out per tab */}
              <span
                aria-hidden
                className="tab-indicator pointer-events-none absolute left-0 top-0 flex w-1/3 justify-center"
                style={{ transform: `translate3d(${TABS.findIndex((t) => t.href === path) * 100}%, 0, 0)` }}
              >
                <span className="h-[2px] w-9 bg-gold" />
              </span>
              {TABS.map((t) => {
                const active = t.href === path;
                return (
                  <Link
                    key={t.href}
                    href={t.href}
                    aria-current={active ? "page" : undefined}
                    className={`press relative flex flex-1 flex-col items-center justify-center gap-1 text-[11px] transition-colors ${active ? "text-navy" : "text-muted"}`}
                  >
                    <span className="tab-icon flex" data-active={active}>
                      <Icon name={t.icon} />
                    </span>
                    {t.label}
                  </Link>
                );
              })}
            </div>
          </nav>
        )}

        {toast && (
          // The wrapper spans the app column and centres the pill, so a long text can never run past the frame
          <div className="pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+1rem)] z-50 flex justify-center px-4">
            <div className="toast-in flex min-w-0 max-w-full items-center gap-2 rounded-full bg-navy px-4 py-2.5 text-sm text-cream shadow-lg">
              <Icon name="check" size={16} className="shrink-0 text-gold" />
              <span className="min-w-0 truncate">{toast}</span>
            </div>
          </div>
        )}

        {/* Sheets are portalled here so they cover exactly the app column */}
        <div id="overlay-root" className="pointer-events-none absolute inset-0 z-40" />
      </div>
    </div>
  );
}
