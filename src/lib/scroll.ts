// The page scrolls inside the app's main area, not the browser window (see AppShell): iOS 26 leaves
// bars fixed to the window stuck halfway up the screen once the keyboard has been open.

/** The box the page scrolls in. */
export const scroller = (): HTMLElement => document.querySelector('main') ?? document.documentElement

export function scrollToTop(smooth = false) {
  scroller().scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' })
}
