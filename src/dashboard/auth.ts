import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { CookieOptions, NextFunction, Request, Response } from "express";

export const SESSION_COOKIE = "dash_session";
const SESSION_MS = 12 * 60 * 60 * 1000;

export interface DashboardAuth {
  email: string;
  password: string;
  secret: string;
}

export interface Session {
  sub: string;
  exp: number;
}

// Read per request like loadConfig. Null means login is off: nobody gets in until all three are set.
export function loadDashboardAuth(env: NodeJS.ProcessEnv = process.env): DashboardAuth | null {
  const email = env.DASHBOARD_ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.DASHBOARD_ADMIN_PASSWORD;
  const secret = env.DASHBOARD_SESSION_SECRET;
  if (!email || !password || !secret || secret.length < 32) return null;
  return { email, password, secret };
}

export function credentialsMatch(auth: DashboardAuth, email: string, password: string): boolean {
  // Check both before combining, so the timing doesn't reveal which one was wrong.
  const emailOk = digestEqual(email.trim().toLowerCase(), auth.email);
  const passwordOk = digestEqual(password, auth.password);
  return emailOk && passwordOk;
}

export function createSessionToken(auth: DashboardAuth, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ sub: auth.email, exp: now + SESSION_MS })).toString("base64url");
  return `${payload}.${mac(auth, `session|${payload}`)}`;
}

export function verifySessionToken(auth: DashboardAuth, token: string | undefined, now = Date.now()): Session | null {
  if (!token) return null;
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined) return null;
  if (!stringEqual(sig, mac(auth, `session|${payload}`))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<Session>;
    if (data.sub !== auth.email || typeof data.exp !== "number" || data.exp <= now) return null;
    return { sub: data.sub, exp: data.exp };
  } catch {
    return null;
  }
}

// One token per session; every POST behind the login must echo it back.
export function csrfToken(auth: DashboardAuth, sessionToken: string): string {
  return mac(auth, `csrf|${sessionToken}`);
}

export function cookieOptions(env: NodeJS.ProcessEnv, maxAge: number = SESSION_MS): CookieOptions {
  // VERCEL=1 on every deployment; plain http://localhost can't hold a Secure cookie in every browser.
  return { httpOnly: true, sameSite: "lax", secure: env.VERCEL === "1", path: "/", maxAge };
}

export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// Guards every route registered after it. Unauthenticated requests go to /login.
export function requireAuth(env: NodeJS.ProcessEnv) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const auth = loadDashboardAuth(env);
    const token = readCookie(req, SESSION_COOKIE);
    const session = auth ? verifySessionToken(auth, token) : null;
    if (!auth || !token || !session) {
      if (token) res.clearCookie(SESSION_COOKIE, { ...cookieOptions(env), maxAge: undefined });
      res.redirect(req.method === "GET" || req.method === "HEAD" ? 302 : 303, "/login");
      return;
    }
    const csrf = csrfToken(auth, token);
    if (req.method === "POST") {
      const sent: unknown = (req.body as Record<string, unknown> | undefined)?._csrf;
      if (typeof sent !== "string" || !stringEqual(sent, csrf)) {
        const message = typeof res.locals.t === "function" ? (res.locals.t as (k: "error.form") => string)("error.form") : "Form expired.";
        res.status(403).type("text").send(message);
        return;
      }
    }
    res.locals.user = session.sub;
    res.locals.csrf = csrf;
    next();
  };
}

// Keyed on the credentials as well, so changing the email, password or secret signs everyone out.
function mac(auth: DashboardAuth, data: string): string {
  const key = createHmac("sha256", auth.secret).update(`key|${auth.email}|${auth.password}`).digest();
  return createHmac("sha256", key).update(data).digest("base64url");
}

function digestEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}

function stringEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
