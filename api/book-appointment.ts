import { DateTime } from "luxon";
import { z } from "zod";
import { getCalendar, SlotUnavailableError, type BookingResult } from "../src/calendar/index.js";
import { CLINIC, LOCATION_KEYS, SERVICE_KEYS, serviceOffered } from "../src/clinic.js";
import { normalizeEmail } from "../src/email/address.js";
import { buildIcs } from "../src/email/ics.js";
import { sendEmail } from "../src/email/send.js";
import { clinicBookingNotice, patientConfirmation, type BookingEmailData } from "../src/email/templates.js";
import { log, readToolCall, reply } from "../src/retell.js";
import { formatSlotDa, nowInClinic } from "../src/time.js";

const Args = z.object({
  slot_start: z.string().trim().min(10),
  location: z.enum(LOCATION_KEYS),
  service: z.enum(SERVICE_KEYS),
  name: z.string().trim().min(2).max(100),
  // Optional here so agent versions published before the call-back flow keep working.
  callback_time: z.string().trim().max(200).optional(),
  email: z.string().trim().max(254).optional(),
  phone: z.string().trim().max(40).optional(),
  reason: z.string().trim().max(300).optional(),
});

const RECHECK = "Kald check_availability igen, og brug slot_start præcis som den blev returneret.";

export async function POST(request: Request): Promise<Response> {
  const tc = await readToolCall(request, "book_appointment");
  if (!tc.ok) return tc.response;
  const { config, call } = tc;
  const callId = call.call_id;

  const parsed = Args.safeParse(tc.args);
  if (!parsed.success) {
    log("warn", "book_bad_args", { callId, issues: parsed.error.issues.map((i) => i.path.join(".")) });
    return reply({ ok: false, message: "Der manglede oplysninger til bookingen. Sørg for navn, behandling, klinik og en slot_start fra check_availability." });
  }
  const a = parsed.data;

  if (!serviceOffered(a.location, a.service)) {
    return reply({ ok: false, message: `I ${CLINIC.locations[a.location].label} tilbyder vi kun kiropraktik.` });
  }

  const start = DateTime.fromISO(a.slot_start, { setZone: true });
  if (!start.isValid || start <= nowInClinic()) {
    return reply({ ok: false, message: `Tidspunktet er ugyldigt eller overstået. ${RECHECK}` });
  }

  let email: string | undefined;
  if (a.email) {
    email = normalizeEmail(a.email);
    if (!z.string().email().safeParse(email).success) {
      return reply({
        ok: false,
        error: "email_invalid",
        message: "E-mailadressen ser forkert ud. Bed kunden stave den igen og prøv igen, eller kald book_appointment uden email – klinikken ringer alligevel og bekræfter tiden.",
      });
    }
  }
  const phone = a.phone || call.from_number || undefined;

  const calendar = getCalendar(config);
  let booking: BookingResult;
  try {
    booking = await calendar.book({
      service: a.service,
      location: a.location,
      start,
      name: a.name,
      // Cal.com requires an attendee email; without one the clinic inbox stands in.
      email: email ?? (calendar.kind === "calcom" ? config.clinicNotifyEmail : undefined),
      phone,
      reason: a.reason,
      callId,
    });
  } catch (err) {
    if (err instanceof SlotUnavailableError) {
      log("info", "book_slot_taken", { callId, calendar: calendar.kind });
      return reply({ ok: false, error: "slot_unavailable", message: `Tiden er desværre lige blevet optaget. Undskyld over for kunden. ${RECHECK}` });
    }
    log("error", "book_failed", { callId, calendar: calendar.kind, error: String(err) });
    return reply({
      ok: false,
      message: "Bookingen kunne ikke gennemføres på grund af en teknisk fejl. Undskyld, og tilbyd at tage imod en besked med take_message, så ringer klinikken tilbage.",
    });
  }

  const loc = CLINIC.locations[a.location];
  const svc = CLINIC.services[a.service];
  const whenText = formatSlotDa(booking.start);
  const data: BookingEmailData = {
    name: a.name,
    serviceLabel: svc.label,
    locationLabel: loc.label,
    address: loc.address,
    directions: loc.directions,
    whenText,
    phone,
    email,
    reason: a.reason,
    callbackTime: a.callback_time,
    bookingId: booking.id,
    callId,
    demo: config.demoMode,
  };

  let patientEmailed = false;
  if (email) {
    const rendered = patientConfirmation(data);
    const ics = buildIcs({
      uid: booking.id,
      start: booking.start,
      end: booking.end,
      summary: `${svc.label} – ${CLINIC.name}`,
      location: `${CLINIC.name} ${loc.label}, ${loc.address}`,
      description: `${loc.directions}\nAfbud: ${CLINIC.cancellationText}\nTelefon: ${CLINIC.phoneDisplay}`,
    });
    const sent = await sendEmail(config, {
      to: email,
      ...rendered,
      replyTo: config.clinicNotifyEmail,
      idempotencyKey: `booking/${booking.id}/patient`,
      attachments: [{ filename: "tid-hos-kiropraktorerne.ics", content: ics, contentType: "text/calendar; charset=utf-8; method=PUBLISH" }],
    });
    patientEmailed = sent.ok;
    if (!sent.ok) log("error", "patient_email_failed", { callId, bookingId: booking.id, error: sent.error });
  }

  const notice = await sendEmail(config, {
    to: config.clinicNotifyEmail,
    ...clinicBookingNotice(data, patientEmailed),
    idempotencyKey: `booking/${booking.id}/clinic`,
  });
  // In demo-calendar mode this email is the only record of the booking.
  if (!notice.ok) log("error", "clinic_email_failed", { callId, bookingId: booking.id, error: notice.error });

  log("info", "booked", { callId, calendar: calendar.kind, bookingId: booking.id, patientEmailed, clinicNotified: notice.ok });

  const callback = a.callback_time ? ` ${a.callback_time}` : " i telefontiden";
  let message = `Tiden er reserveret: ${svc.label} ${whenText} i ${loc.label}. Fortæl kunden, at en medarbejder ringer${callback} for at bekræfte tiden.`;
  if (patientEmailed) message += ` Der er også sendt en mail til ${email}.`;
  else if (email) message += " Mailen kunne ikke sendes, så sig, at kunden i stedet får tiden bekræftet i telefonen.";

  return reply({ ok: true, booking_id: booking.id, spoken: whenText, confirmation_email_sent: patientEmailed, message });
}

