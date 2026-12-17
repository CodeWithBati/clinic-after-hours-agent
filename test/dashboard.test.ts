import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/dashboard/app.js";
import { createSessionToken, loadDashboardAuth, SESSION_COOKIE } from "../src/dashboard/auth.js";
import type { CallSource } from "../src/dashboard/calls.js";
import { liveCallSource, type RetellCallsApi } from "../src/dashboard/retell-calls.js";

const env: NodeJS.ProcessEnv = {};
const GOOD = {
  DASHBOARD_ADMIN_EMAIL: "admin@clinic.local",
  DASHBOARD_ADMIN_PASSWORD: "correct horse battery",
  DASHBOARD_SESSION_SECRET: "x".repeat(64),
};

// Swapped per test: undefined means the app builds its own source from env (demo here, no Retell vars).
let source: CallSource | undefined;
const sourceProxy: CallSource = {
  get kind() {
    return (source ?? fallback).kind;
  },
  list: () => (source ?? fallback).list(),
  get: (id) => (source ?? fallback).get(id),
  recordingUrl: (id) => (source ?? fallback).recordingUrl(id),
};
let fallback: CallSource;

let server: Server;
let base: string;

beforeAll(async () => {
  const { demoCallSource } = await import("../src/dashboard/calls.js");
  fallback = demoCallSource();
  server = createApp({ env, failedLoginDelayMs: 0, callSource: sourceProxy }).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, GOOD);
  source = undefined;
});

const get = (path: string, cookie?: string) => fetch(base + path, { redirect: "manual", headers: cookie ? { cookie } : {} });

const post = (path: string, form: Record<string, string>, cookie?: string) =>
  fetch(base + path, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams(form).toString(),
  });

function cookiesFrom(res: Response): string {
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function login(): Promise<string> {
  const res = await post("/login", { email: GOOD.DASHBOARD_ADMIN_EMAIL, password: GOOD.DASHBOARD_ADMIN_PASSWORD });
  expect(res.status).toBe(303);
  return cookiesFrom(res);
}

async function csrfFrom(path: string, cookie: string): Promise<string> {
  const html = await (await get(path, cookie)).text();
  const m = /name="_csrf" value="([^"]+)"/.exec(html);
  expect(m).not.toBeNull();
  return m![1]!;
}

describe("dashboard login", () => {
  it("sends every page to /login without a session", async () => {
    for (const path of ["/", "/schedule", "/calls", "/calls/c-1009", "/calls/c-1009/audio", "/anything", "/signup"]) {
      const res = await get(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location"), path).toBe("/login");
    }
  });

  it("shows only a login form, in Danish by default, with no sign-up", async () => {
    const res = await get("/login");
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('<html lang="da">');
    expect(html).toContain("Log ind");
    expect(html).toContain('action="/login"');
    expect(html.toLowerCase()).not.toMatch(/sign up|signup|opret/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("script-src 'none'");
  });

  it("rejects a wrong password without setting a cookie", async () => {
    const res = await post("/login", { email: GOOD.DASHBOARD_ADMIN_EMAIL, password: "wrong" });
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toHaveLength(0);
    expect(await res.text()).toContain("E-mail og adgangskode passer ikke sammen.");
  });

  it("logs in with the env credentials, email case-insensitive", async () => {
    const res = await post("/login", { email: " Admin@Clinic.LOCAL ", password: GOOD.DASHBOARD_ADMIN_PASSWORD });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    const setCookie = res.headers.getSetCookie()[0] ?? "";
    expect(setCookie).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");

    const page = await get("/", cookiesFrom(res));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Oversigt");
  });

  it("marks the cookie Secure on Vercel", async () => {
    env.VERCEL = "1";
    const res = await post("/login", { email: GOOD.DASHBOARD_ADMIN_EMAIL, password: GOOD.DASHBOARD_ADMIN_PASSWORD });
    expect(res.headers.getSetCookie()[0]).toContain("Secure");
  });

  it("refuses tampered and expired sessions", async () => {
    const cookie = await login();
    const tampered = cookie.replace(/(dash_session=)(.)/, (_m, p, c) => p + (c === "e" ? "f" : "e"));
    expect((await get("/", tampered)).status).toBe(302);

    const auth = loadDashboardAuth(env)!;
    const expired = createSessionToken(auth, Date.now() - 13 * 60 * 60 * 1000);
    expect((await get("/", `${SESSION_COOKIE}=${expired}`)).status).toBe(302);
  });

  it("signs everyone out when the password changes", async () => {
    const cookie = await login();
    expect((await get("/", cookie)).status).toBe(200);
    env.DASHBOARD_ADMIN_PASSWORD = "a new password";
    expect((await get("/", cookie)).status).toBe(302);
  });

  it("lets nobody in when the env vars are missing or the secret is short", async () => {
    delete env.DASHBOARD_ADMIN_PASSWORD;
    expect(await (await get("/login")).text()).toContain("Login er ikke klar endnu");
    const res = await post("/login", { email: GOOD.DASHBOARD_ADMIN_EMAIL, password: "" });
    expect(res.status).toBe(503);
    expect(res.headers.getSetCookie()).toHaveLength(0);

    Object.assign(env, GOOD, { DASHBOARD_SESSION_SECRET: "too-short" });
    expect((await post("/login", { email: GOOD.DASHBOARD_ADMIN_EMAIL, password: GOOD.DASHBOARD_ADMIN_PASSWORD })).status).toBe(503);
  });

  it("logs out, and needs the CSRF token to do it", async () => {
    const cookie = await login();
    expect((await post("/logout", {}, cookie)).status).toBe(403);
    const res = await post("/logout", { _csrf: await csrfFrom("/", cookie) }, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/login");
    expect(res.headers.getSetCookie()[0]).toMatch(/^dash_session=;/);
  });
});

describe("language switch", () => {
  it("switches to English and back, and only redirects to local paths", async () => {
    const res = await get("/lang/en?next=%2Fcalls%3Foutcome%3Dbooked");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/calls?outcome=booked");
    const lang = cookiesFrom(res);
    expect(lang).toBe("dash_lang=en");

    const html = await (await get("/login", lang)).text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("Sign in");

    for (const evil of ["//evil.example", "https://evil.example", "/\\evil.example"]) {
      const r = await get(`/lang/da?next=${encodeURIComponent(evil)}`);
      expect(r.headers.get("location"), evil).toBe("/");
    }
    expect(cookiesFrom(await get("/lang/xx"))).toBe("dash_lang=da");
  });

  it("translates the dashboard pages", async () => {
    const cookie = await login();
    const da = await (await get("/schedule", cookie)).text();
    expect(da).toContain("Vagtplan");
    expect(da).toContain("Kiropraktor");
    const en = await (await get("/schedule", `${cookie}; dash_lang=en`)).text();
    expect(en).toContain("Schedule");
    expect(en).toContain("Chiropractor");
  });
});

describe("dashboard pages (demo data)", () => {
  it("renders the schedule, calls and a call transcript", async () => {
    const cookie = await login();
    const schedule = await (await get("/schedule", cookie)).text();
    expect(schedule).toContain("Mette Lund");
    expect(schedule).toContain("Kasper Riis");

    const calls = await (await get("/calls?outcome=message", cookie)).text();
    expect(calls).toContain("Demodata.");
    expect(calls).toContain("Hanne Jørgensen");
    expect(calls).not.toContain("Peter Nielsen");

    const call = await (await get("/calls/c-1009", cookie)).text();
    expect(call).toContain("du har ringet til Kiropraktorerne");
    expect(call).toContain("Ny patient med ondt i lænden");
    expect(call).toContain("Der er ingen optagelse af dette opkald.");

    expect((await get("/calls/nope", cookie)).status).toBe(404);
  });

  it("switches a practitioner and a single day off, and resets", async () => {
    const cookie = await login();
    const csrf = await csrfFrom("/schedule", cookie);

    expect((await post("/schedule/toggle", { practitioner: "mette-lund" }, cookie)).status).toBe(403);

    const off = await post("/schedule/toggle", { _csrf: csrf, practitioner: "mette-lund" }, cookie);
    expect(off.status).toBe(303);
    let jar = `${cookie}; ${cookiesFrom(off)}`;
    expect(await (await get("/schedule", jar)).text()).toContain("Slået fra af personalet");

    const day = await post("/schedule/toggle", { _csrf: csrf, practitioner: "jonas-brandt", day: "1" }, jar);
    jar = `${cookie}; ${cookiesFrom(day)}`;
    expect(await (await get("/schedule", jar)).text()).toContain("Klik for at sætte dagen tilbage");

    expect((await post("/schedule/toggle", { _csrf: csrf, practitioner: "jonas-brandt", day: "9" }, jar)).status).toBe(400);
    expect((await post("/schedule/toggle", { _csrf: csrf, practitioner: "nobody" }, jar)).status).toBe(400);

    const reset = await post("/schedule/reset", { _csrf: csrf }, jar);
    jar = `${cookie}; ${cookiesFrom(reset)}`;
    const html = await (await get("/schedule", jar)).text();
    expect(html).not.toContain("Slået fra af personalet");
    expect(html).not.toContain("Klik for at sætte dagen tilbage");
  });

  it("ignores a garbled demo cookie", async () => {
    const cookie = await login();
    expect((await get("/schedule", `${cookie}; dash_demo=not-json`)).status).toBe(200);
  });
});

describe("live calls from Retell", () => {
  const AGENT = "agent_mine";
  const REC = "https://dxc03zgurdly9.cloudfront.net/abc/recording.wav";
  const at = Date.now() - 2 * 60 * 60 * 1000;
  const tool = (name: string, args: object, result: object, id: string) => [
    { role: "tool_call_invocation", tool_call_id: id, name, arguments: JSON.stringify(args) },
    { role: "tool_call_result", tool_call_id: id, content: JSON.stringify(result) },
  ];
  const calls: Record<string, object> = {
    call_booked: {
      call_id: "call_booked", agent_id: AGENT, call_type: "phone_call", call_status: "ended", from_number: "+4512345678",
      start_timestamp: at, duration_ms: 138_000, recording_url: REC,
      call_analysis: { call_summary: "The caller booked a first visit.", custom_analysis_data: { resume_da: "Booket til forundersøgelse i Valby." } },
      tool_calls: [{ name: "check_availability", success: true }, { name: "book_appointment", success: true }],
      transcript_object: [{ role: "agent", content: "Hej, du har ringet til Kiropraktorerne." }, { role: "user", content: "Jeg vil gerne bestille en tid." }],
      transcript_with_tool_calls: tool("book_appointment",
        { slot_start: "2026-12-21T09:00:00+01:00", location: "valby", service: "kiropraktor_forundersoegelse", name: "Test Person", callback_time: "i morgen formiddag", reason: "ondt i ryggen" },
        { ok: true, confirmation_email_sent: false }, "t1"),
    },
    call_failed: {
      call_id: "call_failed", agent_id: AGENT, call_type: "phone_call", call_status: "ended", from_number: "+4587654321",
      start_timestamp: at - 1000, duration_ms: 90_000,
      call_analysis: { call_summary: "Tried to book but the slot was gone." },
      tool_calls: [{ name: "book_appointment", success: true }],
      transcript_object: [{ role: "user", content: "Hej" }],
      transcript_with_tool_calls: tool("book_appointment", { slot_start: "2026-12-21T09:00:00+01:00", name: "Anden Person" }, { ok: false, error: "slot_unavailable" }, "t2"),
    },
    call_message: {
      call_id: "call_message", agent_id: AGENT, call_type: "phone_call", call_status: "ended", from_number: "+4511112222",
      start_timestamp: at - 2000, duration_ms: 70_000,
      tool_calls: [{ name: "take_message", success: true }],
    },
    call_short: { call_id: "call_short", agent_id: AGENT, call_type: "phone_call", call_status: "ended", from_number: "+4533334444", start_timestamp: at - 3000, duration_ms: 9_000 },
    call_web: { call_id: "call_web", agent_id: AGENT, call_type: "web_call", call_status: "ended", start_timestamp: at - 4000, duration_ms: 60_000 },
    call_ongoing: { call_id: "call_ongoing", agent_id: AGENT, call_type: "phone_call", call_status: "ongoing", start_timestamp: at, duration_ms: 0 },
    call_other: { call_id: "call_other", agent_id: "agent_someone_else", call_type: "phone_call", call_status: "ended", start_timestamp: at, duration_ms: 50_000, recording_url: REC },
  };
  const fakeApi = (fail = false): RetellCallsApi => ({
    async list() {
      if (fail) throw new Error("retell down");
      return { items: Object.values(calls), has_more: false };
    },
    async retrieve(id) {
      if (fail) throw new Error("retell down");
      const c = calls[id];
      if (!c) throw Object.assign(new Error("not found"), { status: 404 });
      return c;
    },
  });

  it("lists this agent's finished calls with outcomes worked out from the tool calls", async () => {
    source = liveCallSource(fakeApi(), AGENT);
    const cookie = await login();
    const html = await (await get("/calls", cookie)).text();
    expect(html).toContain("Opkaldene hentes live fra Retell.");
    expect(html).toContain("+45 12 34 56 78");
    expect(html).toContain("Booket til forundersøgelse i Valby.");
    expect(html).toContain("Webopkald");
    expect(html).not.toContain("call_ongoing");
    expect(html).not.toContain("call_other");
    expect(html).toMatch(/Booket<span class="chip-count">2/);
    expect(html).toMatch(/Besked<span class="chip-count">1/);
    expect(html).toMatch(/Lagt på<span class="chip-count">1/);

    // The summary opens in full in a native popover.
    expect(html).toContain('popovertarget="summary-call_booked"');
    expect(html).toMatch(/id="summary-call_booked" popover/);
    expect(html).toContain("Åbn opkaldet →");

    const hidden = await (await get("/calls?tests=hide", cookie)).text();
    expect(hidden).not.toContain("Webopkald");
    expect(hidden).toContain("Vis testopkald");
  });

  it("shows a call with its transcript, booking and recording", async () => {
    source = liveCallSource(fakeApi(), AGENT);
    const cookie = await login();
    const res = await get("/calls/call_booked", cookie);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Test Person");
    expect(html).toContain("Booket til forundersøgelse i Valby.");
    expect(html).toContain("Jeg vil gerne bestille en tid.");
    expect(html).toContain("Forundersøgelse hos kiropraktor");
    expect(html).toContain('src="/calls/call_booked/audio"');
    expect(html).not.toContain(REC);
    expect(res.headers.get("content-security-policy")).toContain("media-src 'self' https://dxc03zgurdly9.cloudfront.net");

    const en = await (await get("/calls/call_booked", `${cookie}; dash_lang=en`)).text();
    expect(en).toContain("The caller booked a first visit.");
  });

  it("falls back to the English summary, and never shows a failed booking as booked", async () => {
    source = liveCallSource(fakeApi(), AGENT);
    const cookie = await login();
    const html = await (await get("/calls/call_failed", cookie)).text();
    expect(html).toContain("Tried to book but the slot was gone.");
    expect(html).toContain("Der er ikke et dansk resumé af dette opkald");
    expect(html).toContain("Assistenten forsøgte at booke, men tiden kunne ikke reserveres.");
    expect(html).toContain("badge-answered");
  });

  it("redirects the player to Retell's recording, only for this agent's calls", async () => {
    source = liveCallSource(fakeApi(), AGENT);
    const cookie = await login();
    const audio = await get("/calls/call_booked/audio", cookie);
    expect(audio.status).toBe(302);
    expect(audio.headers.get("location")).toBe(REC);

    expect((await get("/calls/call_other", cookie)).status).toBe(404);
    expect((await get("/calls/call_other/audio", cookie)).status).toBe(404);
    expect((await get("/calls/call_short/audio", cookie)).status).toBe(404);
    expect((await get("/calls/..%2Fetc/audio", cookie)).status).toBe(404);
  });

  it("says so when Retell can't be reached", async () => {
    source = liveCallSource(fakeApi(true), AGENT);
    const cookie = await login();
    const calls = await get("/calls", cookie);
    expect(calls.status).toBe(502);
    expect(await calls.text()).toContain("Opkaldene kunne ikke hentes fra Retell.");
    const overview = await get("/", cookie);
    expect(overview.status).toBe(200);
    expect(await overview.text()).toContain("Opkaldene kunne ikke hentes fra Retell.");
  });
});
