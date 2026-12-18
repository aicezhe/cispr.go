// Which way did the user just navigate? Used to pick the page transition.
//
//  none     first screen after the app opens: no animation, content is never delayed
//  tab      between bottom-nav tabs: short cross-fade with a small vertical shift
//  forward  push (list -> detail, next screen)
//  back     browser/Telegram back or router.back(): slides in from the left
export type Direction = "none" | "tab" | "forward" | "back";

const TABS = ["/", "/my", "/chats", "/profile"];

let previous: string | null = null;
let popped = false;

if (typeof window !== "undefined") {
  // popstate fires for back/forward (and router.back()) before the new screen renders.
  window.addEventListener("popstate", () => {
    popped = true;
  });
}

// Pure read: safe to call during render (React may render twice in dev).
export function directionTo(path: string): Direction {
  if (previous === null || previous === path) return "none";
  if (popped) return "back";
  if (TABS.includes(previous) && TABS.includes(path)) return "tab";
  return "forward";
}

// Call from an effect once the screen is on display.
export function commitNavigation(path: string) {
  previous = path;
  popped = false;
}
