import { DateTime } from "luxon";
import type { AppConfig } from "../config.js";
import { minutesOfDay, timeWindow, TZ, type TimeOfDay } from "../time.js";
import { CalcomCalendar } from "./calcom.js";
import { MockCalendar } from "./mock.js";
import type { CalendarProvider } from "./types.js";

export * from "./types.js";

export function getCalendar(config: AppConfig): CalendarProvider {
  return config.calcom ? new CalcomCalendar(config.calcom) : new MockCalendar();
}

export interface PickOptions {
  preferredDay: DateTime | null;
  timeOfDay?: TimeOfDay;
  max?: number;
  minGapMinutes?: number;
}

export interface Picked {
  slots: DateTime[];
  preferredDayHadSlots: boolean;
}

// Up to `max` slots, preferring the requested day, spaced apart so the caller gets a real choice.
export function pickSlots(all: DateTime[], opts: PickOptions): Picked {
  const max = opts.max ?? 3;
  const gap = opts.minGapMinutes ?? 60;
  const [from, to] = timeWindow(opts.timeOfDay);
  const inWindow = all
    .filter((s) => {
      const m = minutesOfDay(s);
      return m >= from && m < to;
    })
    .sort((a, b) => a.toMillis() - b.toMillis());

  const dayStart = opts.preferredDay?.setZone(TZ).startOf("day");
  const onPreferredDay = dayStart ? inWindow.filter((s) => s.setZone(TZ).hasSame(dayStart, "day")) : [];
  const after = dayStart ? inWindow.filter((s) => s >= dayStart && !s.setZone(TZ).hasSame(dayStart, "day")) : inWindow;

  const pool = onPreferredDay.length > 0 ? [...onPreferredDay, ...after] : after;
  const chosen: DateTime[] = [];
  for (const s of pool) {
    if (chosen.length >= max) break;
    const last = chosen[chosen.length - 1];
    if (!last || !last.setZone(TZ).hasSame(s.setZone(TZ), "day") || s.diff(last, "minutes").minutes >= gap) {
      chosen.push(s);
    }
  }
  return { slots: chosen, preferredDayHadSlots: onPreferredDay.length > 0 };
}
