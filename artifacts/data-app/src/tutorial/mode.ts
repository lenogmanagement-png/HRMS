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
