import { Resend } from "resend";
import type { AppConfig } from "../config.js";

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  replyTo?: string;
  attachments?: { filename: string; content: string; contentType: string }[];
}

export type SendResult = { ok: true; id: string } | { ok: false; error: string };

// Resend returns { data, error } instead of throwing; the idempotency key stops a repeated tool call
// from sending the same email twice.
export async function sendEmail(config: AppConfig, email: OutgoingEmail): Promise<SendResult> {
  const resend = new Resend(config.resendApiKey);
  try {
    const { data, error } = await resend.emails.send(
      {
        from: config.emailFrom,
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        replyTo: email.replyTo,
        attachments: email.attachments?.map((a) => ({
          filename: a.filename,
          content: Buffer.from(a.content, "utf8"),
          contentType: a.contentType,
        })),
      },
      { idempotencyKey: email.idempotencyKey.slice(0, 256) },
    );
    if (error || !data) return { ok: false, error: error?.message ?? "Unknown Resend error" };
    return { ok: true, id: data.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
