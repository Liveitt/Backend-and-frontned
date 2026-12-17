export function formatMinutes(minutes: number, compact = false): string {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) return "0m";
  const rounded = Math.round(value);
  if (rounded < 60) return `${rounded}m`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  if (compact) return `${hours}h`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export function formatMinutesWords(minutes: number): string {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  if (total < 60) return `${total} minute${total === 1 ? "" : "s"}`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  const hourPart = `${hours} hour${hours === 1 ? "" : "s"}`;
  if (rest === 0) return hourPart;
  return `${hourPart} ${rest} minute${rest === 1 ? "" : "s"}`;
}

export function formatNumber(value: number): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0";
  return new Intl.NumberFormat("en-US").format(Math.round(number));
}

export function parseDay(iso: string): Date {
  return new Date(`${iso}T12:00:00`);
}

export function shortDate(iso: string): string {
  return parseDay(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export function longDate(iso: string): string {
  return parseDay(iso).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export function monthLabel(iso: string): string {
  return parseDay(iso).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

export function timeAgo(iso: string): string {
  const then = new Date(iso.endsWith("Z") ? iso : `${iso}Z`).getTime();
  const seconds = Math.max(1, Math.floor((Date.now() - then) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}

export function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Today's date in the browser's local timezone as `YYYY-MM-DD`.
 *
 * `toISOString()` is UTC, so around local midnight it disagrees with the
 * server's `date.today()` and with every other date label in the app.
 */
export function localTodayIso(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Local wall-clock timestamp without offset, for client-day APIs. */
export function localDateTimeIso(value: number | Date = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  return `${localTodayIso(date)}T${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}:${pad(date.getSeconds())}`;
}

export function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export interface ClientPlatform {
  isAndroid: boolean;
  isMobile: boolean;
  isDesktop: boolean;
  isFirefox: boolean;
  isChromium: boolean;
  isEdge: boolean;
  backendOrigin: string;
}

/** Where is the user visiting the dashboard from: phone or desktop, Firefox or Chrome. */
export function clientPlatform(): ClientPlatform {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent || "";
  const userAgentData = (navigator as unknown as { userAgentData?: { mobile?: boolean } })
    ?.userAgentData;
  const isAndroid = /Android/i.test(ua);
  // `userAgentData.mobile` can be false in Android WebViews and in browsers
  // that emulate a phone, so treat an Android/mobile UA as conclusive.
  const isMobile =
    isAndroid ||
    Boolean(userAgentData?.mobile) ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const isFirefox = /Firefox\/|FxiOS\//i.test(ua);
  const isEdge = !isFirefox && /Edg\//i.test(ua);
  const isChromium = !isFirefox && /Chrome\/|Chromium\/|Edg\//i.test(ua);
  const backendOrigin =
    typeof window === "undefined" ? "" : window.location.origin;
  return {
    isAndroid,
    isMobile,
    isDesktop: !isMobile,
    isFirefox,
    isChromium,
    isEdge,
    backendOrigin,
  };
}
