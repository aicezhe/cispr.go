// Navigation bookkeeping: which way did the user just go (for transitions), and can we go back?
//
//  none     first screen after the app opens: no animation, content is never delayed
//  tab      between bottom-nav tabs: short cross-fade with a small vertical shift
//  forward  push (list -> detail, next screen)
//  back     browser/Telegram back or router.back(): slides in from the left
export type Direction = "none" | "tab" | "forward" | "back";

export const TAB_PATHS = ["/", "/my", "/chats", "/profile"];

// Our own stack of visited screens. A deep link (e.g. /meetups/<id> opened from an invitation) starts a
// stack of length 1, so "back" there must go Home instead of doing nothing.
let stack: string[] = [];
let popped = false;

if (typeof window !== "undefined") {
  // popstate fires for back/forward (and router.back()) before the new screen renders.
  window.addEventListener("popstate", () => {
    popped = true;
  });
}

// Pure read: safe to call during render (React may render twice in dev).
export function directionTo(path: string): Direction {
  const previous = stack.at(-1);
  if (previous === undefined || previous === path) return "none";
  if (popped) return "back";
  if (TAB_PATHS.includes(previous) && TAB_PATHS.includes(path)) return "tab";
  return "forward";
}

// Call from an effect once the screen is on display.
export function commitNavigation(path: string) {
  if (stack.at(-1) !== path) {
    if (popped) {
      stack.pop();
      if (stack.at(-1) !== path) stack = [path];
    } else stack.push(path);
  }
  popped = false;
}

export const canGoBack = () => stack.length > 1;

// A screen with internal steps (the create wizard) can take over "back": step back instead of leaving.
let backHandler: (() => void) | null = null;
export const setBackHandler = (fn: (() => void) | null) => {
  backHandler = fn;
};
export const getBackHandler = () => backHandler;
