import { sign } from "retell-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent: { to: string; subject: string; text: string; idempotencyKey: string; attachments?: unknown[] }[] = [];
vi.mock("../src/email/send.js", () => ({
  sendEmail: vi.fn(async (_cfg: unknown, email: (typeof sent)[number]) => {
    sent.push(email);
    return { ok: true, id: `email-${sent.length}` };
  }),
}));

const { POST: checkAvailability } = await import("../api/check-availability.js");
const { POST: bookAppointment } = await import("../api/book-appointment.js");
const { POST: takeMessage } = await import("../api/take-message.js");

const KEY = "key_test_123";

async function signed(body: unknown, key = KEY): Promise<Request> {
  const raw = JSON.stringify(body);
  return new Request("https://example.test/api", {
    method: "POST",
    headers: { "content-type": "application/json", "x-retell-signature": await sign(raw, key) },
    body: raw,
  });
}

const call = { call_id: "call_abc", from_number: "+4512345678", call_type: "phone_call" };

beforeEach(() => {
  sent.length = 0;
  vi.stubEnv("RETELL_API_KEY", KEY);
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_FROM", "Demo <booking@example.com>");
  vi.stubEnv("CLINIC_NOTIFY_EMAIL", "clinic@example.com");
  vi.stubEnv("CALCOM_API_KEY", "");
  vi.stubEnv("RETELL_SKIP_SIGNATURE_CHECK", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("signature check", () => {
  it("rejects a request signed with another workspace's key", async () => {
    const res = await checkAvailability(await signed({ call, args: { location: "valby", service: "kiropraktor_opfoelgning" } }, "other_key"));
    expect(res.status).toBe(401);
  });

  it("cannot be bypassed on the production deployment", async () => {
    vi.stubEnv("RETELL_SKIP_SIGNATURE_CHECK", "true");
    vi.stubEnv("VERCEL_ENV", "production");
    const res = await checkAvailability(
      new Request("https://example.test/api", { method: "POST", body: JSON.stringify({ args: {} }) }),
    );
    expect(res.status).toBe(401);
  });
});

describe("booking flow", () => {
  it("offers slots, books one, emails patient (with .ics) and clinic", async () => {
    const res = await checkAvailability(
      await signed({ call, name: "check_availability", args: { location: "valby", service: "kiropraktor_forundersoegelse", preferred_day: "torsdag" } }),
    );
    expect(res.status).toBe(200);
    const avail = (await res.json()) as { ok: boolean; slots: { slot_start: string; spoken: string }[] };
    expect(avail.ok).toBe(true);
    expect(avail.slots.length).toBeGreaterThan(0);
    expect(avail.slots[0]!.spoken).toMatch(/^torsdag den \d+\. \w+ kl\. \d{2}\.\d{2}$/);

    const bookRes = await bookAppointment(
      await signed({
        call,
        name: "book_appointment",
        args: {
          slot_start: avail.slots[0]!.slot_start,
          location: "valby",
          service: "kiropraktor_forundersoegelse",
          name: "Anne Hansen",
          email: "anne.hansen snabel-a gmail punktum com",
          reason: "ondt i lænden",
        },
      }),
    );
    const booked = (await bookRes.json()) as { ok: boolean; confirmation_email_sent: boolean };
    expect(booked).toMatchObject({ ok: true, confirmation_email_sent: true });
    expect(sent.map((e) => e.to)).toEqual(["anne.hansen@gmail.com", "clinic@example.com"]);
    expect(sent[0]!.attachments).toHaveLength(1);
    expect(sent[0]!.idempotencyKey).toMatch(/^booking\/demo-[0-9a-f]+\/patient$/);
  });

  it("reserves without an email and asks the clinic to call back at the wished time", async () => {
    const avail = (await (
      await checkAvailability(await signed({ call, args: { location: "dragoer", service: "kiropraktor_opfoelgning", preferred_day: "fredag" } }))
    ).json()) as { slots: { slot_start: string }[] };
    const res = await bookAppointment(
      await signed({
        call,
        args: {
          slot_start: avail.slots[0]!.slot_start,
          location: "dragoer",
          service: "kiropraktor_opfoelgning",
          name: "Ole Jensen",
          callback_time: "i morgen formiddag",
        },
      }),
    );
    const booked = (await res.json()) as { ok: boolean; confirmation_email_sent: boolean; message: string };
    expect(booked).toMatchObject({ ok: true, confirmation_email_sent: false });
    expect(booked.message).toContain("ringer i morgen formiddag");
    expect(sent.map((e) => e.to)).toEqual(["clinic@example.com"]);
    expect(sent[0]!.subject).toMatch(/^Ring og bekræft:/);
    expect(sent[0]!.text).toContain("Ønsker opkald: i morgen formiddag");
    expect(sent[0]!.text).not.toContain("E-mail:");
  });

  it("asks the agent to re-spell an invalid email instead of booking", async () => {
    const res = await bookAppointment(
      await signed({
        call,
        args: { slot_start: "2030-01-07T09:00:00+01:00", location: "valby", service: "kiropraktor_opfoelgning", name: "Anne", email: "anne snabel-a" },
      }),
    );
    expect(await res.json()).toMatchObject({ ok: false, error: "email_invalid" });
    expect(sent).toHaveLength(0);
  });

  it("refuses physiotherapy in Dragør", async () => {
    const res = await checkAvailability(await signed({ call, args: { location: "dragoer", service: "fysioterapi_foerste" } }));
    expect(await res.json()).toMatchObject({ ok: false });
  });
});

describe("take_message", () => {
  it("emails the clinic, using the caller id when no phone is given", async () => {
    const res = await takeMessage(await signed({ call, args: { name: "Ole", topic: "afbud", message: "Aflyser tid torsdag kl. 9" } }));
    expect(await res.json()).toMatchObject({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("clinic@example.com");
    expect(sent[0]!.subject).toContain("Afbud");
  });
});
