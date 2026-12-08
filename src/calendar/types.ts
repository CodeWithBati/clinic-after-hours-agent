import type { DateTime } from "luxon";
import type { LocationKey, ServiceKey } from "../clinic.js";

export interface SlotQuery {
  service: ServiceKey;
  location: LocationKey;
  from: DateTime;
  to: DateTime;
}

export interface BookingRequest {
  service: ServiceKey;
  location: LocationKey;
  start: DateTime;
  name: string;
  email?: string;
  phone?: string;
  reason?: string;
  callId?: string;
}

export interface BookingResult {
  id: string;
  start: DateTime;
  end: DateTime;
}

export interface CalendarProvider {
  readonly kind: "mock" | "calcom";
  listSlots(q: SlotQuery): Promise<DateTime[]>;
  book(req: BookingRequest): Promise<BookingResult>;
}

// The slot was free when offered but isn't now; the agent should re-check availability.
export class SlotUnavailableError extends Error {}
