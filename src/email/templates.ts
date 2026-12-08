import { CLINIC } from "../clinic.js";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface BookingEmailData {
  name: string;
  serviceLabel: string;
  locationLabel: string;
  address: string;
  directions: string;
  whenText: string;
  phone?: string;
  email?: string;
  reason?: string;
  callbackTime?: string;
  bookingId: string;
  callId?: string;
  demo: boolean;
}

export interface MessageEmailData {
  name: string;
  phone?: string;
  topicLabel: string;
  message: string;
  receivedText: string;
  callId?: string;
  demo: boolean;
}

const DEMO_NOTE = "Denne e-mail er sendt fra en demo af en digital telefonassistent.";

export function patientConfirmation(d: BookingEmailData): RenderedEmail {
  const subject = `Din reserverede tid: ${d.serviceLabel} ${d.whenText}`;
  const callLine = `En medarbejder ringer ${d.callbackTime ?? "i telefontiden"} for at bekræfte tiden.`;
  const reminders = [
    'Er du medlem af Sygeforsikring "danmark", så sig det ved dit første besøg – så får du tilskud.',
    "Har du en sundhedsforsikring, skal vi have din bevilling ved første konsultation.",
  ];
  const text = [
    `Hej ${d.name}`,
    "",
    "Tak for din opringning. Vi har reserveret denne tid til dig:",
    "",
    `Behandling: ${d.serviceLabel}`,
    `Tidspunkt: ${d.whenText}`,
    `Sted: ${CLINIC.name} ${d.locationLabel}, ${d.address}`,
    d.directions,
    "",
    callLine,
    "",
    "Husk:",
    ...reminders.map((r) => `- ${r}`),
    "",
    `Afbud: ${CLINIC.cancellationText}`,
    `Har du spørgsmål, så ring på ${CLINIC.phoneDisplay} (${CLINIC.phoneHoursText}).`,
    "",
    "Tiden er vedhæftet som kalenderfil, så du kan gemme den i din kalender.",
    "",
    "Venlig hilsen",
    CLINIC.name,
    ...(d.demo ? ["", DEMO_NOTE] : []),
  ].join("\n");

  const html = layout(
    d.demo,
    `<p>Hej ${esc(d.name)}</p>
     <p>Tak for din opringning. Vi har reserveret denne tid til dig:</p>
     ${table([
       ["Behandling", esc(d.serviceLabel)],
       ["Tidspunkt", `<strong>${esc(d.whenText)}</strong>`],
       ["Sted", `${esc(CLINIC.name)} ${esc(d.locationLabel)}<br>${esc(d.address)}<br><span style="color:#555">${esc(d.directions)}</span>`],
     ])}
     <p style="margin-top:16px">${esc(callLine)}</p>
     <p style="margin-top:20px"><strong>Husk</strong></p>
     <ul>${reminders.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
     <p><strong>Afbud:</strong> ${esc(CLINIC.cancellationText)}</p>
     <p>Har du spørgsmål, så ring på <strong>${esc(CLINIC.phoneDisplay)}</strong> (${esc(CLINIC.phoneHoursText)}).</p>
     <p>Tiden er vedhæftet som kalenderfil, så du kan gemme den i din kalender.</p>
     <p>Venlig hilsen<br>${esc(CLINIC.name)}</p>`,
  );
  return { subject, html, text };
}

export function clinicBookingNotice(d: BookingEmailData, patientEmailed: boolean): RenderedEmail {
  const subject = `Ring og bekræft: ny tid ${d.whenText} (${d.locationLabel})`;
  const rows: [string, string][] = [
    ["Ønsker opkald", d.callbackTime ?? "Ikke oplyst – ring i telefontiden"],
    ["Navn", d.name],
    ["Telefon", d.phone ?? "Ikke oplyst"],
    ...(d.email ? ([["E-mail", d.email]] as [string, string][]) : []),
    ["Behandling", d.serviceLabel],
    ["Sted", `${d.locationLabel}, ${d.address}`],
    ["Tidspunkt", d.whenText],
    ["Årsag", d.reason ?? "Ikke oplyst"],
    ["Booking-id", d.bookingId],
    ["Opkalds-id", d.callId ?? "–"],
  ];
  const status = [
    "Ring patienten op på det ønskede tidspunkt, og bekræft tiden.",
    ...(patientEmailed ? ["Patienten har også fået tiden på mail."] : []),
  ].join(" ");
  const text = [subject, "", status, "", ...rows.map(([k, v]) => `${k}: ${v}`), ...(d.demo ? ["", DEMO_NOTE] : [])].join("\n");
  const html = layout(
    d.demo,
    `<p><strong>Telefonassistenten har reserveret en tid uden for åbningstid.</strong> ${esc(status)}</p>
     ${table(rows.map(([k, v]) => [k, k === "Ønsker opkald" ? `<strong>${esc(v)}</strong>` : esc(v)]))}`,
  );
  return { subject, html, text };
}

export function clinicMessageNotice(d: MessageEmailData): RenderedEmail {
  const subject = `Ny besked fra telefonassistenten: ${d.topicLabel}`;
  const rows: [string, string][] = [
    ["Navn", d.name],
    ["Telefon", d.phone ?? "Ikke oplyst"],
    ["Emne", d.topicLabel],
    ["Besked", d.message],
    ["Modtaget", d.receivedText],
    ["Opkalds-id", d.callId ?? "–"],
  ];
  const text = [subject, "", ...rows.map(([k, v]) => `${k}: ${v}`), ...(d.demo ? ["", DEMO_NOTE] : [])].join("\n");
  const html = layout(
    d.demo,
    `<p><strong>Der er lagt en besked til klinikken uden for åbningstid.</strong></p>
     ${table(rows.map(([k, v]) => [k, esc(v)]))}`,
  );
  return { subject, html, text };
}

function layout(demo: boolean, inner: string): string {
  return `<!doctype html><html lang="da"><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1d2433;line-height:1.5">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:28px">
    <div style="font-size:18px;font-weight:bold;color:#0b5c55;margin-bottom:16px">${esc(CLINIC.name)}</div>
    ${inner}
    ${demo ? `<p style="margin-top:24px;font-size:12px;color:#888">${esc(DEMO_NOTE)}</p>` : ""}
  </div></body></html>`;
}

function table(rows: [string, string][]): string {
  return `<table style="border-collapse:collapse;width:100%">${rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 12px 8px 0;color:#555;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:8px 0;vertical-align:top">${v}</td></tr>`,
    )
    .join("")}</table>`;
}

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
