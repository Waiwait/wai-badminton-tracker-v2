import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatSessionDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatClock12h(totalMinutes: number, includePeriod: boolean): string {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  const hour24 = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  const period = hour24 < 12 ? "am" : "pm";
  const hour12 = hour24 % 12 || 12;
  const base = minute > 0 ? `${hour12}:${String(minute).padStart(2, "0")}` : String(hour12);
  return includePeriod ? `${base}${period}` : base;
}

export function formatSessionTimeRange(
  startTime?: string | null,
  durationMinutes?: number | null
): string | null {
  if (!startTime) return null;
  const parts = startTime.split(":");
  if (parts.length < 2) return startTime;
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return startTime;

  const startTotal = hours * 60 + minutes;
  const duration = durationMinutes && durationMinutes > 0 ? durationMinutes : 120;
  const endTotal = (startTotal + duration) % 1440;
  const startIsPm = (((startTotal % 1440) + 1440) % 1440) >= 720;
  const endIsPm = endTotal >= 720;

  const startStr = formatClock12h(startTotal, startIsPm !== endIsPm);
  const endStr = formatClock12h(endTotal, true);
  return `${startStr} - ${endStr}`;
}

export function getTodayLocalIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatGbp(raw?: string | number | null): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return null;
  return `£${num.toFixed(2)}`;
}

export function getSessionShareUrl(clubSlug: string, uuid: string): string {
  return `${window.location.origin}/c/${clubSlug}/sessions?session=${uuid}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
