import { createHash } from "node:crypto";
import { z } from "zod";
import { CLINIC } from "../src/clinic.js";
import { sendEmail } from "../src/email/send.js";
import { clinicMessageNotice } from "../src/email/templates.js";
import { log, readToolCall, reply } from "../src/retell.js";
import { formatSlotDa, nowInClinic } from "../src/time.js";

const TOPICS = {
  afbud: "Afbud",
  flyt_tid: "Ønsker at flytte en tid",
  spoergsmaal: "Spørgsmål",
  ring_op: "Ønsker at blive ringet op",
  andet: "Andet",
} as const;

const Args = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().max(40).optional(),
  topic: z.enum(Object.keys(TOPICS) as [keyof typeof TOPICS, ...(keyof typeof TOPICS)[]]),
  message: z.string().trim().min(3).max(1000),
});

export async function POST(request: Request): Promise<Response> {
  const tc = await readToolCall(request, "take_message");
  if (!tc.ok) return tc.response;
  const { config, call } = tc;
  const callId = call.call_id;

  const parsed = Args.safeParse(tc.args);
  if (!parsed.success) {
    log("warn", "message_bad_args", { callId, issues: parsed.error.issues.map((i) => i.path.join(".")) });
    return reply({ ok: false, message: "Der manglede oplysninger. Sørg for navn, emne og selve beskeden, og prøv igen." });
  }
  const a = parsed.data;
  const phone = a.phone || call.from_number || undefined;
  const digest = createHash("sha256").update(`${a.topic}|${a.message}`).digest("hex").slice(0, 16);

  const sent = await sendEmail(config, {
    to: config.clinicNotifyEmail,
    ...clinicMessageNotice({
      name: a.name,
      phone,
      topicLabel: TOPICS[a.topic],
      message: a.message,
      receivedText: formatSlotDa(nowInClinic()),
      callId,
      demo: config.demoMode,
    }),
    idempotencyKey: `message/${callId ?? "no-call"}/${digest}`,
  });

  if (!sent.ok) {
    log("error", "message_email_failed", { callId, error: sent.error });
    return reply({
      ok: false,
      message: `Beskeden kunne ikke gives videre på grund af en teknisk fejl. Undskyld, og bed kunden ringe på ${CLINIC.phoneDisplay} i telefontiden (${CLINIC.phoneHoursText}).`,
    });
  }
  log("info", "message_taken", { callId, topic: a.topic });
  return reply({
    ok: true,
    message: `Beskeden er givet videre til klinikken. Fortæl kunden, at klinikken vender tilbage i telefontiden (${CLINIC.phoneHoursText}).`,
  });
}
