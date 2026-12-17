import { DateTime } from "luxon";
import { z } from "zod";
import { CLINIC, type LocationKey } from "../clinic.js";

// Demo practitioners. Names are invented; the hours sit inside CLINIC.openingHours and only chiropractors work in Dragør.
export type Weekday = 1 | 2 | 3 | 4 | 5;
export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5];

export interface Shift {
  start: string;
  end: string;
  location: LocationKey;
}

export interface Practitioner {
  id: string;
  name: string;
  role: "Chiropractor" | "Physiotherapist";
  week: Partial<Record<Weekday, Shift>>;
  // Days relative to today, so the demo never goes stale.
  away?: { fromDays: number; toDays: number; reason: "holiday" };
}

const v = (start: string, end: string): Shift => ({ start, end, location: "valby" });
const d = (start: string, end: string): Shift => ({ start, end, location: "dragoer" });

export const PRACTITIONERS: readonly Practitioner[] = [
  { id: "mette-lund", name: "Mette Lund", role: "Chiropractor", week: { 1: v("07:00", "15:00"), 2: v("08:00", "16:00"), 3: v("07:00", "15:00"), 4: v("10:00", "18:00"), 5: v("07:00", "13:00") } },
  { id: "anders-holm", name: "Anders Holm", role: "Chiropractor", week: { 1: d("09:00", "17:00"), 2: v("07:00", "14:00"), 4: d("09:00", "17:00"), 5: d("08:00", "16:00") } },
  { id: "sofie-kjaer", name: "Sofie Kjær", role: "Chiropractor", week: { 2: d("10:00", "18:00"), 3: v("10:00", "18:00"), 4: v("07:00", "15:00"), 5: v("07:00", "12:00") } },
  { id: "kasper-riis", name: "Kasper Riis", role: "Chiropractor", week: { 1: v("07:00", "15:00"), 3: d("08:00", "16:00"), 5: v("07:00", "15:00") }, away: { fromDays: -3, toDays: 16, reason: "holiday" } },
  { id: "jonas-brandt", name: "Jonas Brandt", role: "Physiotherapist", week: { 1: v("07:00", "15:00"), 2: v("07:00", "15:00"), 3: v("07:00", "15:00"), 4: v("07:00", "15:00"), 5: v("07:00", "14:00") } },
  { id: "line-oestergaard", name: "Line Østergaard", role: "Physiotherapist", week: { 1: v("11:00", "18:00"), 3: v("11:00", "18:00"), 4: v("08:00", "16:00"), 5: v("09:00", "16:00") } },
];

// What staff switched off in this browser. Kept in a cookie because Vercel functions keep nothing between requests.
export interface DemoState {
  off: string[];
  days: Record<string, Weekday[]>;
}

export const DEMO_COOKIE = "dash_demo";
export const EMPTY_STATE: DemoState = { off: [], days: {} };

const StateSchema = z.object({
  off: z.array(z.string()).max(50),
  days: z.record(z.string(), z.array(z.number().int().min(1).max(5))),
});

export function parseDemoState(raw: string | undefined): DemoState {
  if (!raw) return EMPTY_STATE;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
    if (!parsed.success) return EMPTY_STATE;
    const known = new Set(PRACTITIONERS.map((p) => p.id));
    const days: DemoState["days"] = {};
    for (const [id, list] of Object.entries(parsed.data.days)) {
      if (known.has(id)) days[id] = [...new Set(list)] as Weekday[];
    }
    return { off: parsed.data.off.filter((id) => known.has(id)), days };
  } catch {
    return EMPTY_STATE;
  }
}

export function serializeDemoState(state: DemoState): string {
  return Buffer.from(JSON.stringify(state)).toString("base64url");
}

export function findPractitioner(id: unknown): Practitioner | undefined {
  return PRACTITIONERS.find((p) => p.id === id);
}

export function toggleAvailable(state: DemoState, id: string): DemoState {
  const off = state.off.includes(id) ? state.off.filter((x) => x !== id) : [...state.off, id];
  return { ...state, off };
}

export function toggleDay(state: DemoState, id: string, day: Weekday): DemoState {
  const current = state.days[id] ?? [];
  const next = current.includes(day) ? current.filter((x) => x !== day) : [...current, day];
  return { ...state, days: { ...state.days, [id]: next } };
}

export type StatusKind = "on" | "off" | "away" | "unavailable" | "closed";

// Wording happens in app.ts so it can follow the dashboard language.
export interface TodayStatus {
  kind: StatusKind;
  shift?: Shift;
  awayTo?: DateTime;
  awayReason?: "holiday";
}

export function awayRange(p: Practitioner, today: DateTime): { from: DateTime; to: DateTime; reason: "holiday" } | null {
  if (!p.away) return null;
  const start = today.startOf("day");
  return { from: start.plus({ days: p.away.fromDays }), to: start.plus({ days: p.away.toDays }), reason: p.away.reason };
}

export function dayIsOn(p: Practitioner, state: DemoState, day: Weekday): boolean {
  return Boolean(p.week[day]) && !(state.days[p.id] ?? []).includes(day);
}

export function clinicClosed(day: DateTime): boolean {
  return !CLINIC.openingHours[day.weekday] || (CLINIC.closedDates as readonly string[]).includes(day.toISODate() ?? "");
}

export function statusToday(p: Practitioner, state: DemoState, today: DateTime): TodayStatus {
  if (state.off.includes(p.id)) return { kind: "unavailable" };
  const away = awayRange(p, today);
  if (away && today >= away.from && today <= away.to.endOf("day")) return { kind: "away", awayTo: away.to, awayReason: away.reason };
  if (clinicClosed(today)) return { kind: "closed" };
  const day = today.weekday as Weekday;
  const shift = p.week[day];
  if (!shift || !dayIsOn(p, state, day)) return { kind: "off" };
  return { kind: "on", shift };
}
