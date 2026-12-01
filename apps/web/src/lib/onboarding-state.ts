const TOUR_SEEN_KEY = "scholarpulse_onboarding_tour_done_v2";
const LEGACY_DISMISSED_KEY = "scholarpulse_onboarding_dismissed_v1";

/** 读取新手引导漫游引导seen。 */
export function readOnboardingTourSeen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      window.localStorage.getItem(TOUR_SEEN_KEY) === "1" ||
      window.localStorage.getItem(LEGACY_DISMISSED_KEY) === "1"
    );
  } catch {
    return false;
  }
}

/** 写入新手引导漫游引导seen。 */
export function writeOnboardingTourSeen(seen: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (seen) {
      window.localStorage.setItem(TOUR_SEEN_KEY, "1");
      window.localStorage.setItem(LEGACY_DISMISSED_KEY, "1");
    } else {
      window.localStorage.removeItem(TOUR_SEEN_KEY);
      window.localStorage.removeItem(LEGACY_DISMISSED_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}
