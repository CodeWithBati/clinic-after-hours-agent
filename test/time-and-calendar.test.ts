import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { pickSlots } from "../src/calendar/index.js";
import { MockCalendar } from "../src/calendar/mock.js";
import { normalizeEmail } from "../src/email/address.js";
import { buildIcs } from "../src/email/ics.js";
import { formatSlotDa, resolvePreferredDay, TZ } from "../src/time.js";

// Monday 7 December 2026, 20:00 in Copenhagen — after closing.
const NOW = DateTime.fromISO("2026-12-07T20:00:00", { zone: TZ });
const day = (s: string | undefined) => resolvePreferredDay(s, NOW)?.toISODate() ?? null;

describe("resolvePreferredDay", () => {
  it("understands relative Danish days", () => {
    expect(day("i dag")).toBe("2026-12-07");
    expect(day("i morgen")).toBe("2026-12-08");
    expect(day("overmorgen")).toBe("2026-12-09");
  });

  it("maps weekdays to the next occurrence, never today", () => {
    expect(day("torsdag")).toBe("2026-12-10");
    expect(day("på næste fredag")).toBe("2026-12-11");
    expect(day("mandag")).toBe("2026-12-14");
  });

  it("handles dates with and without month, rolling past dates forward", () => {
    expect(day("15. december")).toBe("2026-12-15");
    expect(day("den 3.")).toBe("2027-01-03");
    expect(day("3. december")).toBe("2027-12-03");
    expect(day("2026-12-16")).toBe("2026-12-16");
  });

  it("returns null for what it doesn't understand", () => {
    expect(day("snart")).toBeNull();
    expect(day("31. februar")).toBeNull();
    expect(day(undefined)).toBeNull();
  });
});

describe("formatSlotDa", () => {
  it("formats in Danish, Copenhagen time", () => {
    expect(formatSlotDa(DateTime.fromISO("2026-12-09T13:30:00Z"))).toBe("onsdag den 9. december kl. 14.30");
  });
});

describe("MockCalendar", () => {
  const cal = new MockCalendar(() => NOW);
  const week = { from: NOW, to: NOW.plus({ days: 14 }) };

  it("only offers slots inside opening hours on open days", async () => {
    const slots = await cal.listSlots({ service: "kiropraktor_forundersoegelse", location: "valby", ...week });
    expect(slots.length).toBeGreaterThan(20);
    for (const s of slots) {
      const local = s.setZone(TZ);
      expect(local.weekday).toBeLessThanOrEqual(5);
      expect(local.hour).toBeGreaterThanOrEqual(7);
      const closeHour = local.weekday === 5 ? 16 : 18;
      expect(local.plus({ minutes: 30 }).hour * 60 + local.plus({ minutes: 30 }).minute).toBeLessThanOrEqual(closeHour * 60);
      expect(["2026-12-24", "2026-12-25"]).not.toContain(local.toISODate());
    }
  });

  it("books a free slot and rejects a taken one", async () => {
    const [slot] = await cal.listSlots({ service: "kiropraktor_opfoelgning", location: "valby", ...week });
    const ok = await cal.book({ service: "kiropraktor_opfoelgning", location: "valby", start: slot!, name: "Test" });
    expect(ok.end.diff(ok.start, "minutes").minutes).toBe(15);
    await expect(
      cal.book({ service: "kiropraktor_opfoelgning", location: "valby", start: NOW.plus({ hours: 1 }), name: "Test" }),
    ).rejects.toThrow();
  });
});

describe("pickSlots", () => {
  const at = (iso: string) => DateTime.fromISO(iso, { zone: TZ });
  const all = ["2026-12-09T08:00", "2026-12-09T08:30", "2026-12-09T10:00", "2026-12-09T13:00", "2026-12-10T09:00"].map(at);

  it("prefers the requested day and spaces slots apart", () => {
    const r = pickSlots(all, { preferredDay: at("2026-12-09T00:00") });
    expect(r.preferredDayHadSlots).toBe(true);
    expect(r.slots.map((s) => s.toFormat("dd HH:mm"))).toEqual(["09 08:00", "09 10:00", "09 13:00"]);
  });

  it("falls back to later days and filters by time of day", () => {
    const r = pickSlots(all, { preferredDay: at("2026-12-09T00:00"), timeOfDay: "sen_eftermiddag" });
    expect(r.preferredDayHadSlots).toBe(false);
    expect(r.slots).toHaveLength(0);
    const morning = pickSlots(all, { preferredDay: at("2026-12-10T00:00"), timeOfDay: "formiddag" });
    expect(morning.slots.map((s) => s.toFormat("dd HH:mm"))).toEqual(["10 09:00"]);
  });
});

describe("buildIcs", () => {
  it("writes UTC times, CRLF line endings and folds long lines", () => {
    const ics = buildIcs({
      uid: "abc",
      start: DateTime.fromISO("2026-12-09T14:30:00", { zone: TZ }),
      end: DateTime.fromISO("2026-12-09T15:00:00", { zone: TZ }),
      summary: "Forundersøgelse hos kiropraktor – Kiropraktorerne",
      location: "Kiropraktorerne Valby, Gearhalsvej 1, st., 2500 Valby",
      description: "Indgang fra Pakkerivej. ".repeat(10),
    });
    expect(ics).toContain("DTSTART:20261209T133000Z\r\n");
    expect(ics).toContain("LOCATION:Kiropraktorerne Valby\\, Gearhalsvej 1\\, st.\\, 2500 Valby");
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
  });
});

describe("normalizeEmail", () => {
  it("accepts spoken Danish separators", () => {
    expect(normalizeEmail("Anne.Hansen snabel-a gmail punktum com")).toBe("anne.hansen@gmail.com");
    expect(normalizeEmail(" anne@kir.dk ")).toBe("anne@kir.dk");
  });
});
