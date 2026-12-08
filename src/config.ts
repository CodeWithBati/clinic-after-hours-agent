import { z } from "zod";

const EnvSchema = z.object({
  RETELL_API_KEY: z.string().optional(),
  RETELL_SKIP_SIGNATURE_CHECK: z.string().optional(),
  RESEND_API_KEY: z.string().min(1),
  EMAIL_FROM: z.string().min(3),
  CLINIC_NOTIFY_EMAIL: z.string().email(),
  DEMO_MODE: z.string().optional(),
  CALCOM_API_KEY: z.string().optional(),
  CALCOM_API_URL: z.string().url().optional(),
  CALCOM_EVENT_TYPE_IDS: z.string().optional(),
  VERCEL_ENV: z.string().optional(),
});

export interface AppConfig {
  retellApiKey: string | undefined;
  skipSignatureCheck: boolean;
  resendApiKey: string;
  emailFrom: string;
  clinicNotifyEmail: string;
  demoMode: boolean;
  calcom: { apiKey: string; apiUrl: string; eventTypeIds: Record<string, number> } | null;
}

export class ConfigError extends Error {}

// Read per request so a fixed env var takes effect on the next call without a redeploy.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(blankToUndefined(env));
  if (!parsed.success) {
    const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new ConfigError(`Missing or invalid environment variables: ${names}`);
  }
  const e = parsed.data;

  // Never allow the bypass on the production deployment.
  const skipSignatureCheck = e.RETELL_SKIP_SIGNATURE_CHECK === "true" && e.VERCEL_ENV !== "production";
  if (!skipSignatureCheck && !e.RETELL_API_KEY) {
    throw new ConfigError("Missing or invalid environment variables: RETELL_API_KEY");
  }

  let calcom: AppConfig["calcom"] = null;
  if (e.CALCOM_API_KEY) {
    let ids: unknown;
    try {
      ids = JSON.parse(e.CALCOM_EVENT_TYPE_IDS ?? "");
    } catch {
      throw new ConfigError("CALCOM_EVENT_TYPE_IDS must be JSON when CALCOM_API_KEY is set");
    }
    const idMap = z.record(z.string(), z.number().int().positive()).safeParse(ids);
    if (!idMap.success) throw new ConfigError("CALCOM_EVENT_TYPE_IDS must map service keys to numeric ids");
    calcom = {
      apiKey: e.CALCOM_API_KEY,
      apiUrl: (e.CALCOM_API_URL ?? "https://api.cal.com/v2").replace(/\/$/, ""),
      eventTypeIds: idMap.data,
    };
  }

  return {
    retellApiKey: e.RETELL_API_KEY,
    skipSignatureCheck,
    resendApiKey: e.RESEND_API_KEY,
    emailFrom: e.EMAIL_FROM,
    clinicNotifyEmail: e.CLINIC_NOTIFY_EMAIL,
    demoMode: e.DEMO_MODE !== "false",
    calcom,
  };
}

function blankToUndefined(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v === "" ? undefined : v]));
}
