import { createHash } from "node:crypto";
import { DateTime } from "luxon";
import { CLINIC } from "../clinic.js";
import { TZ, nowInClinic, parseHHmm } from "../time.js";
import { SlotUnavailableError, type BookingRequest, type BookingResult, type CalendarProvider, type SlotQuery } from "./types.js";

const STEP_MINUTES = 30;
const LEAD_MINUTES = 120;
const BUSY_SHARE = 0.45;

// Demo calendar: slots inside opening hours, with a fixed pseudo-random share marked busy so the
// schedule looks lived-in. Nothing is stored, so a booked slot can be offered again on a later call.
export class MockCalendar implements CalendarProvider {
  readonly kind = "mock" as const;

  constructor(private readonly now: () => DateTime = nowInClinic) {}

  async listSlots(q: SlotQuery): Promise<DateTime[]> {
    const minutes = CLINIC.services[q.service].minutes;
    const earliest = this.now().plus({ minutes: LEAD_MINUTES });
    const slots: DateTime[] = [];

    for (let day = q.from.setZone(TZ).startOf("day"); day <= q.to; day = day.plus({ days: 1 })) {
      const hours = CLINIC.openingHours[day.weekday];
      if (!hours || (CLINIC.closedDates as readonly string[]).includes(day.toISODate() ?? "")) continue;
      const close = parseHHmm(hours.close);
      for (let m = parseHHmm(hours.open); m + minutes <= close; m += STEP_MINUTES) {
        const start = day.plus({ minutes: m });
        if (start < earliest || start < q.from || start > q.to) continue;
        if (isBusy(start, q.location)) continue;
        slots.push(start);
      }
    }
    return slots;
  }

  async book(req: BookingRequest): Promise<BookingResult> {
    const day = req.start.setZone(TZ);
    const free = await this.listSlots({
      service: req.service,
      location: req.location,
      from: day.startOf("day"),
      to: day.endOf("day"),
    });
    if (!free.some((s) => s.toMillis() === req.start.toMillis())) {
      throw new SlotUnavailableError("Slot is not free in the demo calendar");
    }
    const id = "demo-" + hash([req.callId ?? "", req.start.toMillis(), req.service, req.location, req.name].join("|")).slice(0, 12);
    return { id, start: day, end: day.plus({ minutes: CLINIC.services[req.service].minutes }) };
  }
}

function isBusy(start: DateTime, location: string): boolean {
  const h = hash(`${location}|${start.toISO()}`);
  return parseInt(h.slice(0, 8), 16) / 0xffffffff < BUSY_SHARE;
}

function hash(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}
