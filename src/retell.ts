import { verify } from "retell-sdk";
import { ConfigError, loadConfig, type AppConfig } from "./config.js";

export interface RetellCall {
  call_id?: string;
  call_type?: string;
  from_number?: string;
  to_number?: string;
}

export type ToolCall =
  | { ok: true; args: unknown; call: RetellCall; config: AppConfig }
  | { ok: false; response: Response };

// Retell signs the exact raw body (header "x-retell-signature: v=<ts>,d=<hmac>") with the workspace API key.
export async function readToolCall(request: Request, tool: string): Promise<ToolCall> {
  let config: AppConfig;
  try {
    config = loadConfig();
  } catch (err) {
    log("error", "config_invalid", { tool, error: err instanceof ConfigError ? err.message : String(err) });
    return { ok: false, response: Response.json({ error: "server_misconfigured" }, { status: 500 }) };
  }

  const raw = await request.text();
  if (!config.skipSignatureCheck) {
    const signature = request.headers.get("x-retell-signature") ?? "";
    const valid = signature && config.retellApiKey ? await verify(raw, config.retellApiKey, signature) : false;
    if (!valid) {
      log("warn", "signature_rejected", { tool });
      return { ok: false, response: Response.json({ error: "invalid_signature" }, { status: 401 }) };
    }
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { ok: false, response: Response.json({ error: "invalid_json" }, { status: 400 }) };
  }
  const obj = isRecord(body) ? body : {};
  const args = "args" in obj ? obj.args : obj;
  const call = isRecord(obj.call) ? (obj.call as RetellCall) : {};
  return { ok: true, args, call, config };
}

// The body is handed to the LLM as the tool result, so it carries a Danish instruction in `message`.
export function reply(data: Record<string, unknown>): Response {
  return Response.json(data, { status: 200 });
}

// Structured log line for Vercel's log viewer. Pass ids and outcomes only, never names, emails or reasons.
export function log(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ level, event, ...fields, at: new Date().toISOString() });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
