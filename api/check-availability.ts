import { z } from "zod";
import { getCalendar, pickSlots } from "../src/calendar/index.js";
import { CLINIC, LOCATION_KEYS, SERVICE_KEYS, serviceOffered } from "../src/clinic.js";
import { log, readToolCall, reply } from "../src/retell.js";
import { formatDayDa, formatSlotDa, nowInClinic, resolvePreferredDay, TIME_OF_DAY } from "../src/time.js";

const SEARCH_DAYS = 14;

const Args = z.object({
  location: z.enum(LOCATION_KEYS),
  service: z.enum(SERVICE_KEYS),
  preferred_day: z.string().trim().max(60).optional(),
  time_of_day: z.enum(TIME_OF_DAY).optional(),
});

export async function POST(request: Request): Promise<Response> {
  const tc = await readToolCall(request, "check_availability");
  if (!tc.ok) return tc.response;
  const callId = tc.call.call_id;

  const parsed = Args.safeParse(tc.args);
  if (!parsed.success) {
    log("warn", "check_availability_bad_args", { callId, issues: parsed.error.issues.map((i) => i.path.join(".")) });
    return reply({
      ok: false,
      message: "Parametrene var ugyldige. Afklar behandling (kiropraktor/fysioterapeut, ny/kendt patient) og klinik (Valby/Dragør), og prøv igen.",
    });
  }
  const { location, service, preferred_day, time_of_day } = parsed.data;

  if (!serviceOffered(location, service)) {
    return reply({
      ok: false,
      message: `I ${CLINIC.locations[location].label} tilbyder vi kun kiropraktik. Tilbyd kunden fysioterapi i Valby i stedet.`,
    });
  }

  const now = nowInClinic();
  const preferredDay = resolvePreferredDay(preferred_day, now);
  const from = preferredDay && preferredDay > now ? preferredDay : now;
  const to = from.plus({ days: SEARCH_DAYS }).endOf("day");

  let all;
  const calendar = getCalendar(tc.config);
  try {
    all = await calendar.listSlots({ service, location, from, to });
  } catch (err) {
    log("error", "calendar_slots_failed", { callId, calendar: calendar.kind, error: String(err) });
    return reply({
      ok: false,
      message: "Kalenderen svarer ikke lige nu. Undskyld over for kunden, og tilbyd at tage imod en besked med take_message, så ringer klinikken tilbage.",
    });
  }

  const picked = pickSlots(all, { preferredDay, timeOfDay: time_of_day });
  log("info", "check_availability", { callId, calendar: calendar.kind, location, service, offered: picked.slots.length });

  let message: string;
  if (picked.slots.length === 0) {
    message = `Der er ingen ledige tider de næste ${SEARCH_DAYS} dage på det ønskede tidspunkt. Spørg om et andet tidspunkt på dagen, eller tilbyd at tage imod en besked med take_message.`;
  } else if (preferred_day && !preferredDay) {
    message = "Den ønskede dag blev ikke forstået, så her er de første ledige tider. Læs dem op, og spørg om en af dem passer.";
  } else if (preferredDay && !picked.preferredDayHadSlots) {
    message = `Der er ingen ledige tider ${formatDayDa(preferredDay)} på det ønskede tidspunkt. Sig det til kunden, og tilbyd disse alternativer.`;
  } else {
    message = "Læs tiderne op, og lad kunden vælge. Brug den valgte slot_start præcis som den står her, når du kalder book_appointment.";
  }

  return reply({
    ok: true,
    today: formatDayDa(now),
    preferred_day: preferredDay ? formatDayDa(preferredDay) : null,
    slots: picked.slots.map((s) => ({ slot_start: s.toISO({ suppressMilliseconds: true }), spoken: formatSlotDa(s) })),
    message,
  });
}
