import { DateTime } from "luxon";
import { CLINIC } from "../clinic.js";
import { TZ } from "../time.js";
import { SlotUnavailableError, type BookingRequest, type BookingResult, type CalendarProvider, type SlotQuery } from "./types.js";

// Cal.com API v2 requires a different cal-api-version per endpoint (docs read 2026-12-08).
const SLOTS_API_VERSION = "2024-09-04";
const BOOKINGS_API_VERSION = "2026-02-25";

export interface CalcomConfig {
  apiKey: string;
  apiUrl: string;
  eventTypeIds: Record<string, number>;
}

export class CalcomCalendar implements CalendarProvider {
  readonly kind = "calcom" as const;

  constructor(
    private readonly cfg: CalcomConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async listSlots(q: SlotQuery): Promise<DateTime[]> {
    const params = new URLSearchParams({
      eventTypeId: String(this.eventTypeId(q.location, q.service)),
      start: q.from.toUTC().toISO() ?? "",
      end: q.to.toUTC().toISO() ?? "",
      timeZone: TZ,
    });
    const res = await this.fetchImpl(`${this.cfg.apiUrl}/slots?${params}`, {
      headers: this.headers(SLOTS_API_VERSION),
    });
    const body = (await res.json().catch(() => null)) as { status?: string; data?: Record<string, unknown[]> } | null;
    if (!res.ok || body?.status !== "success" || !body.data) {
      throw new Error(`Cal.com slots failed: HTTP ${res.status}`);
    }
    // The docs' schema says string items but the examples show { start }; accept both.
    return Object.values(body.data)
      .flat()
      .map((s) => (typeof s === "string" ? s : (s as { start?: string }).start))
      .filter((s): s is string => typeof s === "string")
      .map((s) => DateTime.fromISO(s, { zone: TZ }))
      .filter((d) => d.isValid)
      .sort((a, b) => a.toMillis() - b.toMillis());
  }

  async book(req: BookingRequest): Promise<BookingResult> {
    const metadata: Record<string, string> = {
      location: CLINIC.locations[req.location].label,
      service: CLINIC.services[req.service].label,
    };
    if (req.phone) metadata.phone = req.phone.slice(0, 40);
    if (req.reason) metadata.reason = req.reason.slice(0, 400);
    if (req.callId) metadata.retellCallId = req.callId.slice(0, 100);

    const res = await this.fetchImpl(`${this.cfg.apiUrl}/bookings`, {
      method: "POST",
      headers: { ...this.headers(BOOKINGS_API_VERSION), "content-type": "application/json" },
      body: JSON.stringify({
        start: req.start.toUTC().toISO({ suppressMilliseconds: true }),
        eventTypeId: this.eventTypeId(req.location, req.service),
        // Cal.com requires an attendee email; without one the booking goes to the clinic inbox.
        attendee: { name: req.name, email: req.email, timeZone: TZ, language: "da" },
        metadata,
      }),
    });
    const body = (await res.json().catch(() => null)) as
      | { status?: string; data?: { uid?: string; start?: string; end?: string }; error?: { message?: string } }
      | null;

    if (!res.ok || body?.status !== "success" || !body.data?.uid) {
      const message = body?.error?.message ?? "";
      // A 400/409 on a slot we just offered almost always means someone else took it.
      if (res.status === 409 || /available|conflict|already/i.test(message)) {
        throw new SlotUnavailableError(message || `HTTP ${res.status}`);
      }
      throw new Error(`Cal.com booking failed: HTTP ${res.status} ${message}`.trim());
    }
    const start = DateTime.fromISO(body.data.start ?? "", { zone: TZ });
    const end = DateTime.fromISO(body.data.end ?? "", { zone: TZ });
    return {
      id: body.data.uid,
      start: start.isValid ? start : req.start.setZone(TZ),
      end: end.isValid ? end : req.start.setZone(TZ).plus({ minutes: CLINIC.services[req.service].minutes }),
    };
  }

  private eventTypeId(location: string, service: string): number {
    const id = this.cfg.eventTypeIds[`${location}.${service}`] ?? this.cfg.eventTypeIds[service];
    if (!id) throw new Error(`No Cal.com event type configured for ${location}.${service}`);
    return id;
  }

  private headers(version: string): Record<string, string> {
    return { authorization: `Bearer ${this.cfg.apiKey}`, "cal-api-version": version };
  }
}
