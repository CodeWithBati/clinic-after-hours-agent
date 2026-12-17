import { DateTime } from "luxon";
import Retell from "retell-sdk";
import { z } from "zod";
import { LOCATION_KEYS, SERVICE_KEYS, type LocationKey, type ServiceKey } from "../clinic.js";
import { TZ } from "../time.js";
import { demoCallSource, type CallRecord, type CallSource, type MessageTopic, type Outcome, type Turn } from "./calls.js";

// The custom post-call field scripts/sync-agent.ts adds to the agent; older calls don't have it.
export const DANISH_SUMMARY_FIELD = "resume_da";
const DROPPED_UNDER_SEC = 20;
const LIST_LIMIT = 100;
const CALL_ID = /^[A-Za-z0-9_-]{1,128}$/;
const TOPICS = ["afbud", "flyt_tid", "spoergsmaal", "ring_op", "andet"] as const;

// The two Retell calls the dashboard makes; tests pass a fake.
export interface RetellCallsApi {
  list(params: Record<string, unknown>): Promise<unknown>;
  retrieve(callId: string): Promise<unknown>;
}

// Live calls when the agent is known; otherwise the demo data, and the banner says so.
export function createCallSource(env: NodeJS.ProcessEnv): CallSource {
  const apiKey = env.RETELL_API_KEY;
  const agentId = env.RETELL_AGENT_ID;
  if (!apiKey || !agentId) return demoCallSource();
  const client = new Retell({ apiKey, timeout: 10_000, maxRetries: 1 });
  return liveCallSource(client.call as unknown as RetellCallsApi, agentId);
}

export function liveCallSource(api: RetellCallsApi, agentId: string): CallSource {
  // Retell call ids are global to the workspace, so every lookup checks the agent too.
  const fetchOwn = async (id: string): Promise<RawCall | null> => {
    if (!CALL_ID.test(id)) return null;
    let raw: unknown;
    try {
      raw = await api.retrieve(id);
    } catch (err) {
      if ((err as { status?: number }).status === 404) return null;
      throw err;
    }
    const call = RawCall.safeParse(raw);
    return call.success && call.data.agent_id === agentId ? call.data : null;
  };

  return {
    kind: "live",
    async list() {
      const res = (await api.list({ filter_criteria: { agent_id: [agentId] }, sort_order: "descending", limit: LIST_LIMIT })) as { items?: unknown[] };
      const calls: CallRecord[] = [];
      for (const item of res.items ?? []) {
        const call = RawCall.safeParse(item);
        if (call.success && call.data.agent_id === agentId && call.data.call_status === "ended") calls.push(toRecord(call.data));
      }
      return calls;
    },
    async get(id) {
      const call = await fetchOwn(id);
      return call ? toDetail(call) : null;
    },
    async recordingUrl(id) {
      const url = (await fetchOwn(id))?.recording_url;
      return url && url.startsWith("https://") ? url : null;
    },
  };
}

const Utterance = z.object({
  role: z.string(),
  content: z.string().optional(),
  name: z.string().optional(),
  arguments: z.string().optional(),
  tool_call_id: z.string().optional(),
});

const RawCall = z.object({
  call_id: z.string(),
  agent_id: z.string().optional(),
  call_type: z.string().optional(),
  call_status: z.string().optional(),
  from_number: z.string().nullish(),
  start_timestamp: z.number().optional(),
  duration_ms: z.number().nullish(),
  recording_url: z.string().nullish(),
  call_analysis: z.object({ call_summary: z.string().optional(), custom_analysis_data: z.unknown().optional() }).nullish(),
  tool_calls: z.array(z.object({ name: z.string(), success: z.boolean().optional() })).nullish(),
  transcript_object: z.array(z.object({ role: z.string(), content: z.string() })).nullish(),
  transcript_with_tool_calls: z.array(Utterance).nullish(),
});
type RawCall = z.infer<typeof RawCall>;

// List view: the list endpoint has no transcript, so the outcome comes from which tools ran.
function toRecord(c: RawCall): CallRecord {
  const durationSec = Math.round((c.duration_ms ?? 0) / 1000);
  const ran = (name: string) => (c.tool_calls ?? []).some((t) => t.name === name && t.success !== false);
  const custom = c.call_analysis?.custom_analysis_data as Record<string, unknown> | undefined;
  const da = custom?.[DANISH_SUMMARY_FIELD];
  return {
    id: c.call_id,
    at: c.start_timestamp ? DateTime.fromMillis(c.start_timestamp, { zone: TZ }) : DateTime.now().setZone(TZ),
    durationSec,
    isTest: c.call_type === "web_call",
    callerNumber: c.call_type === "web_call" ? undefined : formatPhone(c.from_number ?? undefined),
    outcome: outcomeFor(ran("book_appointment"), ran("take_message"), durationSec),
    summary: { en: c.call_analysis?.call_summary || undefined, da: typeof da === "string" && da.trim() ? da.trim() : undefined },
  };
}

// Detail view: reads the tool arguments and results, so a failed booking isn't shown as booked.
function toDetail(c: RawCall): CallRecord {
  const base = toRecord(c);
  const utterances = c.transcript_with_tool_calls ?? [];
  const results = new Map(utterances.filter((u) => u.role === "tool_call_result").map((u) => [u.tool_call_id, parseJson(u.content)]));
  const invocations = utterances
    .filter((u) => u.role === "tool_call_invocation")
    .map((u) => ({ name: u.name, args: parseJson(u.arguments), result: results.get(u.tool_call_id) ?? {} }));

  const bookings = invocations.filter((i) => i.name === "book_appointment");
  const booked = bookings.find((i) => i.result.ok === true) ?? bookings.at(-1);
  const messages = invocations.filter((i) => i.name === "take_message");
  const message = messages.find((i) => i.result.ok === true);

  let booking: CallRecord["booking"];
  if (booked) {
    const start = typeof booked.args.slot_start === "string" ? DateTime.fromISO(booked.args.slot_start, { setZone: true }) : null;
    booking = {
      start: start?.isValid ? start.setZone(TZ) : undefined,
      location: oneOf(booked.args.location, LOCATION_KEYS) as LocationKey | undefined,
      service: oneOf(booked.args.service, SERVICE_KEYS) as ServiceKey | undefined,
      callbackTime: str(booked.args.callback_time),
      reason: str(booked.args.reason),
      email: booked.result.confirmation_email_sent === true ? str(booked.args.email) : undefined,
      failed: booked.result.ok !== true,
    };
  }

  const transcript: Turn[] = (c.transcript_object ?? [])
    .filter((t) => (t.role === "agent" || t.role === "user") && t.content.trim())
    .map((t) => ({ who: t.role === "agent" ? "agent" : "caller", text: t.content.trim() }));
  const callerSpoke = transcript.some((t) => t.who === "caller");

  let recordingHost: string | undefined;
  try {
    if (c.recording_url) recordingHost = new URL(c.recording_url).host;
  } catch {
    recordingHost = undefined;
  }

  return {
    ...base,
    callerName: str(booked?.args.name) ?? str(message?.args.name),
    outcome: outcomeFor(booking ? !booking.failed : false, Boolean(message), callerSpoke ? base.durationSec : 0),
    booking,
    message: message && {
      topic: oneOf(message.args.topic, TOPICS) as MessageTopic | undefined,
      text: str(message.args.message) ?? "",
      phone: str(message.args.phone),
    },
    transcript,
    recordingHost,
  };
}

function outcomeFor(booked: boolean, messaged: boolean, durationSec: number): Outcome {
  if (booked) return "booked";
  if (messaged) return "message";
  return durationSec < DROPPED_UNDER_SEC ? "dropped" : "answered";
}

// "+4512345678" → "+45 12 34 56 78"; other numbers are shown as Retell gives them.
export function formatPhone(n: string | undefined): string | undefined {
  if (!n) return undefined;
  const m = /^\+45(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(n.replace(/\s/g, ""));
  return m ? `+45 ${m.slice(1).join(" ")}` : n;
}

function parseJson(s: string | undefined): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(s ?? "");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function oneOf(v: unknown, allowed: readonly string[]): string | undefined {
  return typeof v === "string" && allowed.includes(v) ? v : undefined;
}
