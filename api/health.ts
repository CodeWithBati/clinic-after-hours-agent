import { ConfigError, loadConfig } from "../src/config.js";

// Setup check: shows which calendar is active and names any missing env var (never their values).
export function GET(): Response {
  try {
    const config = loadConfig();
    return Response.json({
      ok: true,
      calendar: config.calcom ? "calcom" : "mock",
      demoMode: config.demoMode,
      signatureCheck: !config.skipSignatureCheck,
    });
  } catch (err) {
    const error = err instanceof ConfigError ? err.message : "Unexpected configuration error";
    return Response.json({ ok: false, error }, { status: 500 });
  }
}
