import { DateTime } from "luxon";
import { CLINIC } from "./clinic.js";

export const TZ = CLINIC.timeZone;

export const TIME_OF_DAY = ["tidlig_morgen", "formiddag", "eftermiddag", "sen_eftermiddag", "hele_dagen"] as const;
export type TimeOfDay = (typeof TIME_OF_DAY)[number];

const WEEKDAYS: Record<string, number> = {
  mandag: 1,
  tirsdag: 2,
  onsdag: 3,
  torsdag: 4,
  fredag: 5,
  lørdag: 6,
  lordag: 6,
  søndag: 7,
  sondag: 7,
};

const MONTHS = [
  "januar", "februar", "marts", "april", "maj", "juni",
  "juli", "august", "september", "oktober", "november", "december",
];

export function nowInClinic(): DateTime {
  return DateTime.now().setZone(TZ);
}

// "onsdag den 9. december kl. 14.30" — the wording the agent reads out.
export function formatSlotDa(dt: DateTime): string {
  const local = dt.setZone(TZ).setLocale("da");
  return `${local.toFormat("cccc")} den ${local.toFormat("d. LLLL")} kl. ${local.toFormat("HH.mm")}`;
}

export function formatDayDa(dt: DateTime): string {
  const local = dt.setZone(TZ).setLocale("da");
  return `${local.toFormat("cccc")} den ${local.toFormat("d. LLLL")}`;
}

// Turns what the caller said ("på torsdag", "i morgen", "15. december", "2026-12-15") into a date,
// so the LLM never does date arithmetic. Returns null when the phrase isn't understood.
export function resolvePreferredDay(input: string | undefined, now: DateTime): DateTime | null {
  if (!input) return null;
  const today = now.setZone(TZ).startOf("day");
  const text = input
    .toLowerCase()
    .trim()
    .replace(/^((på|om|den|næste)\s+)+/, "")
    .trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const d = DateTime.fromISO(text, { zone: TZ });
    return d.isValid ? d.startOf("day") : null;
  }
  if (text === "i dag" || text === "idag") return today;
  if (text === "i morgen" || text === "imorgen") return today.plus({ days: 1 });
  if (text === "overmorgen" || text === "i overmorgen") return today.plus({ days: 2 });
  if (text === "uge" || text === "næste uge") return today.plus({ weeks: 1 }).startOf("week");

  const weekday = WEEKDAYS[text];
  if (weekday) {
    const diff = (weekday - today.weekday + 7) % 7 || 7;
    return today.plus({ days: diff });
  }

  const m = /^(\d{1,2})\.?\s*([a-zæøå]+)?$/.exec(text);
  if (m) {
    const day = Number(m[1]);
    const monthIdx = m[2] ? MONTHS.indexOf(m[2]) : -1;
    if (m[2] && monthIdx === -1) return null;
    let candidate =
      monthIdx >= 0
        ? today.set({ month: monthIdx + 1, day })
        : today.set({ day });
    if (!candidate.isValid || candidate.day !== day) return null;
    if (candidate < today) candidate = monthIdx >= 0 ? candidate.plus({ years: 1 }) : candidate.plus({ months: 1 });
    return candidate.isValid ? candidate : null;
  }
  return null;
}

// Local minutes-after-midnight window for a part of the day.
export function timeWindow(t: TimeOfDay | undefined): [number, number] {
  switch (t) {
    case "tidlig_morgen":
      return [0, 9 * 60];
    case "formiddag":
      return [0, 12 * 60];
    case "eftermiddag":
      return [12 * 60, 24 * 60];
    case "sen_eftermiddag":
      return [15 * 60, 24 * 60];
    default:
      return [0, 24 * 60];
  }
}

export function minutesOfDay(dt: DateTime): number {
  const local = dt.setZone(TZ);
  return local.hour * 60 + local.minute;
}

export function parseHHmm(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
