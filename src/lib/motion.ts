// Single source of truth for motion. Nothing else in the app hard-codes a duration, easing or distance.
//
// CSS reads these through custom properties (see `motionCssVars`, applied to <html> in layout.tsx);
// JS (swipe-to-dismiss, sheet unmount timing) imports the numbers directly.

export const motion = {
  // milliseconds
  duration: {
    press: 120, // button / card press feedback
    fade: 180, // data fading in after a skeleton
    tab: 240, // tab -> tab cross-fade
    slide: 280, // forward / back slide, wizard steps
    sheetIn: 300,
    sheetOut: 220,
    backdrop: 220,
    toast: 240,
    check: 380, // checkmark draw
    progress: 300, // onboarding progress line
    indicator: 280, // active tab indicator
    reveal: 320, // staggered list item
  },
  // quiet ease-out: fast start, long soft landing, no overshoot (nothing bounces)
  ease: {
    out: "cubic-bezier(0.22, 1, 0.36, 1)",
    inOut: "cubic-bezier(0.45, 0, 0.25, 1)",
  },
  // pixels
  distance: {
    shift: 10, // vertical shift on tab changes (brief: 8-12)
    slide: 24, // horizontal travel on forward/back
    reveal: 8, // list item rise
    toast: 12,
  },
  scale: {
    press: 0.98,
  },
  stagger: {
    step: 50, // ms between items (brief: 40-60)
    maxItems: 8, // items after the 8th appear without animation
  },
  sheet: {
    dismissDistance: 96, // px dragged down to dismiss
    dismissVelocity: 0.5, // px/ms flick
  },
} as const;

// CSS custom properties for <html style>. Names are what globals.css uses.
export const motionCssVars: Record<string, string> = {
  "--m-d-press": `${motion.duration.press}ms`,
  "--m-d-fade": `${motion.duration.fade}ms`,
  "--m-d-tab": `${motion.duration.tab}ms`,
  "--m-d-slide": `${motion.duration.slide}ms`,
  "--m-d-sheet-in": `${motion.duration.sheetIn}ms`,
  "--m-d-sheet-out": `${motion.duration.sheetOut}ms`,
  "--m-d-backdrop": `${motion.duration.backdrop}ms`,
  "--m-d-toast": `${motion.duration.toast}ms`,
  "--m-d-check": `${motion.duration.check}ms`,
  "--m-d-progress": `${motion.duration.progress}ms`,
  "--m-d-indicator": `${motion.duration.indicator}ms`,
  "--m-d-reveal": `${motion.duration.reveal}ms`,
  "--m-ease": motion.ease.out,
  "--m-ease-in-out": motion.ease.inOut,
  "--m-shift": `${motion.distance.shift}px`,
  "--m-slide": `${motion.distance.slide}px`,
  "--m-reveal": `${motion.distance.reveal}px`,
  "--m-toast": `${motion.distance.toast}px`,
  "--m-press": String(motion.scale.press),
  "--m-stagger": `${motion.stagger.step}ms`,
  "--m-sheet-y": "100%",
};

// Inline style for a list item: its position drives the animation delay. Items beyond maxItems get no class.
export function revealProps(index: number): { className: string; style: React.CSSProperties } {
  if (index >= motion.stagger.maxItems) return { className: "", style: {} };
  return { className: "reveal", style: { "--i": index } as React.CSSProperties };
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
