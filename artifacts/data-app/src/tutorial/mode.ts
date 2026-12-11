/**
 * Whether a tutorial lesson is running in this tab. Kept in its own tiny
 * module so low-level code (realtime locks) can ask without importing the
 * lessons or the dummy data.
 */
let active = false;

export function isTutorialActive(): boolean {
  return active;
}

export function setTutorialActive(next: boolean): void {
  active = next;
}

let lastPress = 0;

/** Called when the learner presses anything on the tutorial's own card. */
export function noteTutorialPress(): void {
  lastPress = performance.now();
}

/**
 * True when a press that an open app dialog sees as "outside" landed on the
 * tutorial's card. The card may already have redrawn (an answered question
 * moves on at once), so a detached target right after a card press counts too.
 */
export function isTutorialPress(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest("[data-tutorial-ui]")) return true;
  return active && !target.isConnected && performance.now() - lastPress < 1000;
}
