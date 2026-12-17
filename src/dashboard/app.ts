import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import type { DateTime } from "luxon";
import pug from "pug";
import { CLINIC } from "../clinic.js";
import { log } from "../retell.js";
import { nowInClinic } from "../time.js";
import {
  SESSION_COOKIE,
  cookieOptions,
  createSessionToken,
  credentialsMatch,
  loadDashboardAuth,
  readCookie,
  requireAuth,
  verifySessionToken,
} from "./auth.js";
import { OUTCOMES, SERVICE_LABELS, TOPIC_LABELS, formatDuration, type CallRecord, type CallSource, type Outcome } from "./calls.js";
import { LANG_COOKIE, luxonLocale, parseLang, safeNext, translator, type Lang, type Translate } from "./i18n.js";
import { createCallSource } from "./retell-calls.js";
import {
  DEMO_COOKIE,
  EMPTY_STATE,
  PRACTITIONERS,
  WEEKDAYS,
  awayRange,
  dayIsOn,
  findPractitioner,
  parseDemoState,
  serializeDemoState,
  statusToday,
  toggleAvailable,
  toggleDay,
  type TodayStatus,
  type Weekday,
} from "./schedule.js";

export interface DashboardOptions {
  env?: NodeJS.ProcessEnv;
  failedLoginDelayMs?: number;
  // Tests inject one; otherwise it's built per request from env (Retell when RETELL_AGENT_ID is set).
  callSource?: CallSource;
}

// process.cwd() is the project root locally and in the Vercel bundle (vercel.json includeFiles: views/**).
const VIEWS = path.join(process.cwd(), "views");
const PUBLIC = path.join(process.cwd(), "public");
const DEMO_COOKIE_MS = 30 * 24 * 60 * 60 * 1000;
const LANG_COOKIE_MS = 365 * 24 * 60 * 60 * 1000;
const SUMMARY_SNIPPET = 140;

export function createApp(opts: DashboardOptions = {}): express.Express {
  const env = opts.env ?? process.env;
  const failedLoginDelayMs = opts.failedLoginDelayMs ?? 1000;
  const calls = (): CallSource => opts.callSource ?? createCallSource(env);
  const app = express();
  app.disable("x-powered-by");

  const render = (res: Response, view: string, locals: Record<string, unknown> = {}, status = 200): void => {
    const html = pug.renderFile(path.join(VIEWS, `${view}.pug`), {
      cache: env.VERCEL === "1",
      clinicName: CLINIC.name,
      ...res.locals,
      ...locals,
    });
    res.status(status).type("html").send(html);
  };

  app.use((req, res, next) => {
    res.set(securityHeaders());
    const lang = parseLang(readCookie(req, LANG_COOKIE));
    const next_ = encodeURIComponent(req.originalUrl);
    res.locals.lang = lang;
    res.locals.t = translator(lang);
    res.locals.langLinks = { da: `/lang/da?next=${next_}`, en: `/lang/en?next=${next_}` };
    next();
  });
  // Only reached locally: on Vercel the CDN serves public/ before the rewrite to this function.
  app.use(express.static(PUBLIC, { index: false }));
  app.use(express.urlencoded({ extended: false, limit: "10kb" }));

  // Before the login check so the sign-in page can switch language too.
  app.get("/lang/:lang", (req, res) => {
    const lang = parseLang(req.params.lang);
    res.cookie(LANG_COOKIE, lang, cookieOptions(env, LANG_COOKIE_MS));
    res.redirect(302, safeNext(req.query.next));
  });

  app.get("/login", (req, res) => {
    const auth = loadDashboardAuth(env);
    if (auth && verifySessionToken(auth, readCookie(req, SESSION_COOKIE))) return res.redirect(302, "/");
    render(res, "login", { title: t(res)("login.title"), notConfigured: !auth });
  });

  app.post("/login", async (req, res) => {
    const auth = loadDashboardAuth(env);
    const title = t(res)("login.title");
    if (!auth) {
      log("error", "dashboard_login_not_configured");
      return render(res, "login", { title, notConfigured: true }, 503);
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = typeof body.email === "string" ? body.email.slice(0, 254) : "";
    const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
    if (!credentialsMatch(auth, email, password)) {
      log("warn", "dashboard_login_failed");
      // Slows down guessing; serverless instances share no memory for a real lockout.
      await new Promise((r) => setTimeout(r, failedLoginDelayMs));
      return render(res, "login", { title, error: t(res)("login.error"), email }, 401);
    }
    res.cookie(SESSION_COOKIE, createSessionToken(auth), cookieOptions(env));
    log("info", "dashboard_login");
    res.redirect(303, "/");
  });

  // Everything below needs a valid session; POSTs also need the CSRF token.
  app.use(requireAuth(env));

  app.post("/logout", (_req, res) => {
    res.clearCookie(SESSION_COOKIE, { ...cookieOptions(env), maxAge: undefined });
    res.redirect(303, "/login");
  });

  app.get("/", async (req, res) => {
    const tr = t(res);
    const lang = langOf(res);
    const now = nowInClinic();
    const state = parseDemoState(readCookie(req, DEMO_COOKIE));
    const source = calls();
    const list = await loadList(source);
    const week = (list ?? []).filter((c) => c.at >= now.startOf("day").minus({ days: 7 }));
    const count = (o: Outcome) => week.filter((c) => c.outcome === o).length;
    const team = PRACTITIONERS.map((p) => ({ name: p.name, role: tr(`role.${p.role}` as const), status: statusView(statusToday(p, state, now), tr, lang) }));
    render(res, "overview", {
      title: tr("overview.title"),
      active: "overview",
      live: source.kind === "live",
      today: dayLabel(now, lang),
      tiles: list
        ? [
            { label: tr("tiles.calls"), value: week.length },
            { label: tr("tiles.booked"), value: count("booked") },
            { label: tr("tiles.messages"), value: count("message") },
            { label: tr("tiles.callbacks"), value: count("booked") + count("message"), hint: tr("tiles.callbacksHint") },
          ]
        : null,
      callsError: !list,
      onDuty: team.filter((p) => p.status.kind === "on"),
      notIn: team.filter((p) => p.status.kind !== "on"),
      latest: (list ?? []).slice(0, 5).map((c) => callRow(c, tr, lang)),
    });
  });

  app.get("/schedule", (req, res) => {
    const tr = t(res);
    const lang = langOf(res);
    const now = nowInClinic();
    const state = parseDemoState(readCookie(req, DEMO_COOKIE));
    const rows = PRACTITIONERS.map((p) => {
      const away = awayRange(p, now);
      return {
        id: p.id,
        name: p.name,
        role: tr(`role.${p.role}` as const),
        available: !state.off.includes(p.id),
        status: statusView(statusToday(p, state, now), tr, lang),
        away: away ? `${tr(`away.${away.reason}` as const)}: ${shortDate(away.from, lang)} – ${shortDate(away.to, lang)}` : null,
        days: WEEKDAYS.map((day) => {
          const shift = p.week[day];
          return shift
            ? { day, hours: `${shift.start}–${shift.end}`, location: CLINIC.locations[shift.location].label, on: dayIsOn(p, state, day) }
            : { day, hours: null, location: null, on: false };
        }),
      };
    });
    render(res, "schedule", {
      title: tr("schedule.title"),
      active: "schedule",
      live: calls().kind === "live",
      dayNames: WEEKDAYS.map((d) => ({ day: d, name: tr(`day.${d}` as const), today: now.weekday === d })),
      rows,
      changed: state.off.length > 0 || Object.values(state.days).some((l) => l.length > 0),
    });
  });

  app.post("/schedule/toggle", (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const p = findPractitioner(body.practitioner);
    if (!p) return res.status(400).type("text").send("Unknown practitioner.");
    let state = parseDemoState(readCookie(req, DEMO_COOKIE));
    if (body.day === undefined) {
      state = toggleAvailable(state, p.id);
    } else {
      const day = Number(body.day);
      if (!WEEKDAYS.includes(day as Weekday) || !p.week[day as Weekday]) return res.status(400).type("text").send("Unknown day.");
      state = toggleDay(state, p.id, day as Weekday);
    }
    res.cookie(DEMO_COOKIE, serializeDemoState(state), cookieOptions(env, DEMO_COOKIE_MS));
    res.redirect(303, "/schedule");
  });

  app.post("/schedule/reset", (_req, res) => {
    res.cookie(DEMO_COOKIE, serializeDemoState(EMPTY_STATE), cookieOptions(env, DEMO_COOKIE_MS));
    res.redirect(303, "/schedule");
  });

  app.get("/calls", async (req, res) => {
    const tr = t(res);
    const lang = langOf(res);
    const source = calls();
    const list = await loadList(source);
    const filter = typeof req.query.outcome === "string" && (OUTCOMES as readonly string[]).includes(req.query.outcome) ? (req.query.outcome as Outcome) : null;
    const hideTests = req.query.tests === "hide";
    const pool = (list ?? []).filter((c) => !hideTests || !c.isTest);
    const href = (outcome: Outcome | null, hide: boolean) => {
      const q = new URLSearchParams();
      if (outcome) q.set("outcome", outcome);
      if (hide) q.set("tests", "hide");
      const s = q.toString();
      return s ? `/calls?${s}` : "/calls";
    };
    render(
      res,
      "calls",
      {
        title: tr("calls.title"),
        active: "calls",
        live: source.kind === "live",
        callsError: !list,
        filter,
        allHref: href(null, hideTests),
        total: pool.length,
        filters: OUTCOMES.map((o) => ({ key: o, label: tr(`outcome.${o}` as const), count: pool.filter((c) => c.outcome === o).length, href: href(o, hideTests) })),
        hasTests: (list ?? []).some((c) => c.isTest),
        testsToggle: { href: href(filter, !hideTests), label: tr(hideTests ? "calls.showTests" : "calls.hideTests") },
        calls: pool.filter((c) => !filter || c.outcome === filter).map((c) => callRow(c, tr, lang)),
        empty: (list ?? []).length === 0,
      },
      list ? 200 : 502,
    );
  });

  app.get("/calls/:id", async (req, res, next) => {
    const tr = t(res);
    const lang = langOf(res);
    const source = calls();
    let call: CallRecord | null;
    try {
      call = await source.get(req.params.id);
    } catch (err) {
      log("error", "dashboard_call_failed", { error: String(err) });
      return render(res, "calls", { title: tr("calls.title"), active: "calls", live: true, callsError: true, calls: [], filters: [] }, 502);
    }
    if (!call) return next();
    // Lets the player load the recording from Retell's storage host, and nothing else.
    if (call.recordingHost && /^[a-z0-9.-]+$/i.test(call.recordingHost)) {
      res.set("Content-Security-Policy", contentSecurityPolicy(call.recordingHost));
    }
    const summary = pickSummary(call, lang);
    const b = call.booking;
    render(res, "call", {
      title: tr("calls.title"),
      active: "calls",
      live: source.kind === "live",
      call: {
        ...callRow(call, tr, lang),
        summary: summary.text,
        summaryFallback: summary.fallback,
        audio: call.recordingHost ? `/calls/${encodeURIComponent(call.id)}/audio` : null,
        booking: b && {
          failed: b.failed,
          service: b.service ? SERVICE_LABELS[lang][b.service] : null,
          location: b.location ? CLINIC.locations[b.location].label : null,
          when: b.start ? b.start.setLocale(luxonLocale(lang)).toFormat(lang === "da" ? "cccc 'den' d. LLLL 'kl.' HH.mm" : "cccc d LLLL, HH:mm") : null,
          reason: b.reason,
          callbackTime: b.callbackTime,
          email: b.email ? tr("call.emailSent", { email: b.email }) : tr("call.emailNone"),
        },
        message: call.message && {
          topic: call.message.topic ? TOPIC_LABELS[lang][call.message.topic] : null,
          text: call.message.text,
          phone: call.message.phone,
        },
        transcript: call.transcript ?? [],
      },
    });
  });

  app.get("/calls/:id/audio", async (req, res, next) => {
    try {
      const url = await calls().recordingUrl(req.params.id);
      if (!url) return next();
      res.redirect(302, url);
    } catch (err) {
      log("error", "dashboard_recording_failed", { error: String(err) });
      res.status(502).type("text").send(t(res)("calls.error"));
    }
  });

  app.use((_req, res) => render(res, "not-found", { title: t(res)("notFound.title") }, 404));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    log("error", "dashboard_error", { error: String(err) });
    res.status(500).type("text").send("Something went wrong. Please try again.");
  });

  return app;
}

async function loadList(source: CallSource): Promise<CallRecord[] | null> {
  try {
    return await source.list();
  } catch (err) {
    log("error", "dashboard_calls_failed", { source: source.kind, error: String(err) });
    return null;
  }
}

const t = (res: Response): Translate => res.locals.t as Translate;
const langOf = (res: Response): Lang => res.locals.lang as Lang;

function callRow(c: CallRecord, tr: Translate, lang: Lang) {
  const summary = pickSummary(c, lang).text ?? "";
  return {
    id: c.id,
    href: `/calls/${encodeURIComponent(c.id)}`,
    when: c.at.setLocale(luxonLocale(lang)).toFormat(lang === "da" ? "ccc d. LLL, HH:mm" : "ccc d LLL, HH:mm"),
    caller: c.callerName ?? (c.isTest ? tr("calls.webCall") : (c.callerNumber ?? tr("calls.unknownCaller"))),
    number: c.callerName ? c.callerNumber : null,
    isTest: c.isTest,
    duration: formatDuration(c.durationSec),
    outcome: c.outcome,
    outcomeLabel: tr(`outcome.${c.outcome}` as const),
    snippet: summary.length > SUMMARY_SNIPPET ? `${summary.slice(0, SUMMARY_SNIPPET - 1).trimEnd()}…` : summary,
    summaryFull: summary,
    popoverId: `summary-${c.id.replace(/[^A-Za-z0-9_-]/g, "")}`,
  };
}

// Danish comes from the agent's resume_da field on newer calls; otherwise Retell's English summary.
function pickSummary(c: CallRecord, lang: Lang): { text?: string; fallback: boolean } {
  const wanted = c.summary[lang];
  if (wanted) return { text: wanted, fallback: false };
  const other = c.summary[lang === "da" ? "en" : "da"];
  return { text: other, fallback: Boolean(other) };
}

function statusView(s: TodayStatus, tr: Translate, lang: Lang) {
  let detail: string | undefined;
  if (s.kind === "on" && s.shift) detail = `${s.shift.start}–${s.shift.end}, ${CLINIC.locations[s.shift.location].label}`;
  if (s.kind === "away" && s.awayTo && s.awayReason) detail = tr("status.awayUntil", { reason: tr(`away.${s.awayReason}` as const), date: shortDate(s.awayTo, lang) });
  if (s.kind === "unavailable") detail = tr("status.switchedOff");
  return { kind: s.kind, label: tr(`status.${s.kind}` as const), detail };
}

function dayLabel(d: DateTime, lang: Lang): string {
  return d.setLocale(luxonLocale(lang)).toFormat(lang === "da" ? "cccc 'den' d. LLLL" : "cccc d LLLL");
}

function shortDate(d: DateTime, lang: Lang): string {
  return d.setLocale(luxonLocale(lang)).toFormat(lang === "da" ? "d. LLL" : "d LLL");
}

function contentSecurityPolicy(mediaHost?: string): string {
  const media = mediaHost ? `'self' https://${mediaHost}` : "'self'";
  return `default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self' data:; media-src ${media}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;
}

function securityHeaders(): Record<string, string> {
  return {
    "Cache-Control": "no-store",
    "Content-Security-Policy": contentSecurityPolicy(),
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow",
  };
}
