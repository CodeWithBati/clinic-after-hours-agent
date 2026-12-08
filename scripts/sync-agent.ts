// Creates (or updates) the Retell LLM + agent in whichever workspace RETELL_API_KEY belongs to.
// Dry run by default; pass --apply to actually write. Usage: npm run agent:sync [-- --apply]
import { readFileSync } from "node:fs";
import Retell from "retell-sdk";
import type { LlmCreateParams } from "retell-sdk/resources/llm";
import type { AgentCreateParams } from "retell-sdk/resources/agent";
import { LOCATION_KEYS, SERVICE_KEYS } from "../src/clinic.js";
import { TIME_OF_DAY } from "../src/time.js";

const AGENT_NAME = "Kiropraktorerne – aftenreceptionist (demo)";
const BEGIN_MESSAGE =
  "Hej, du har ringet til Kiropraktorerne. Klinikken har lukket lige nu, men jeg er klinikkens digitale assistent " +
  "og kan hjælpe dig med at bestille en tid eller give en besked videre. Hvad kan jeg hjælpe med?";

const apply = process.argv.includes("--apply");
const env = process.env;
const apiKey = required("RETELL_API_KEY");
const baseUrl = required("PUBLIC_BASE_URL").replace(/\/$/, "");
const voiceId = env.RETELL_VOICE_ID;
const model = (env.RETELL_MODEL || "gpt-4.1") as NonNullable<LlmCreateParams.CascadingModelConfig["primary"]>["model"];
const llmId = env.RETELL_LLM_ID || undefined;
const agentId = env.RETELL_AGENT_ID || undefined;
const prompt = readFileSync(new URL("../agent/prompt.da.md", import.meta.url), "utf8");

const say = (what: string) => ({
  speak_during_execution: true,
  execution_message_description: `Sig kort på dansk, at du ${what}. Fx "Et øjeblik, jeg ${what}."`,
  speak_after_execution: true,
  timeout_ms: 20_000,
});

const tools: NonNullable<LlmCreateParams["general_tools"]> = [
  {
    type: "custom",
    name: "check_availability",
    description: "Find ledige tider. Kald den, når du kender behandling og klinik og har spurgt om ønsket dag og tidspunkt.",
    url: `${baseUrl}/api/check-availability`,
    ...say("kigger lige i kalenderen"),
    parameters: {
      type: "object",
      properties: {
        location: { type: "string", enum: [...LOCATION_KEYS], description: "valby eller dragoer" },
        service: { type: "string", enum: [...SERVICE_KEYS], description: "Behandlingstype, se prompten" },
        preferred_day: { type: "string", description: 'Kundens ønskede dag med kundens egne ord, fx "torsdag", "i morgen", "15. december"' },
        time_of_day: { type: "string", enum: [...TIME_OF_DAY], description: "Ønsket tidspunkt på dagen, hvis kunden har nævnt det" },
      },
      required: ["location", "service"],
    },
  },
  {
    type: "custom",
    name: "book_appointment",
    description: "Book den tid, kunden har valgt og bekræftet. Kald den først, når du har navn og har opsummeret aftalen.",
    url: `${baseUrl}/api/book-appointment`,
    ...say("booker tiden"),
    parameters: {
      type: "object",
      properties: {
        slot_start: { type: "string", description: "slot_start fra check_availability, helt uændret" },
        location: { type: "string", enum: [...LOCATION_KEYS] },
        service: { type: "string", enum: [...SERVICE_KEYS] },
        name: { type: "string", description: "Kundens fulde navn" },
        email: { type: "string", description: "Bekræftet e-mailadresse i normal form, fx anne.hansen@gmail.com. Udelad hvis kunden ikke vil oplyse den." },
        phone: { type: "string", description: "Kun hvis kunden har oplyst et andet nummer end det, de ringer fra" },
        reason: { type: "string", description: "Kort årsag til besøget, fx ondt i lænden" },
      },
      required: ["slot_start", "location", "service", "name"],
    },
  },
  {
    type: "custom",
    name: "take_message",
    description: "Giv en besked videre til klinikkens sekretærer: afbud, flytning af tid, spørgsmål du ikke kan svare på, eller ønske om at blive ringet op.",
    url: `${baseUrl}/api/take-message`,
    ...say("giver beskeden videre"),
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Kundens fulde navn" },
        phone: { type: "string", description: "Kun hvis kunden vil kontaktes på et andet nummer end det, de ringer fra" },
        topic: { type: "string", enum: ["afbud", "flyt_tid", "spoergsmaal", "ring_op", "andet"] },
        message: { type: "string", description: "Beskeden med de vigtigste detaljer, fx hvilken tid der skal aflyses" },
      },
      required: ["name", "topic", "message"],
    },
  },
  {
    type: "end_call",
    name: "end_call",
    description: "Afslut opkaldet, når samtalen er slut, og du har sagt farvel.",
  },
];

const llmParams: LlmCreateParams = {
  general_prompt: prompt,
  begin_message: BEGIN_MESSAGE,
  start_speaker: "agent",
  general_tools: tools,
  model_config: { type: "cascading", primary: { model }, temperature: 0.2 },
};

function agentParams(llm: string): AgentCreateParams {
  return {
    agent_name: AGENT_NAME,
    response_engine: { type: "retell-llm", llm_id: llm },
    voice_id: voiceId ?? "",
    language: "da-DK",
    timezone: "Europe/Copenhagen",
    end_call_after_silence_ms: 30_000,
    max_call_duration_ms: 15 * 60_000,
    boosted_keywords: ["Kiropraktorerne", "Valby", "Dragør", "kiropraktor", "fysioterapeut", "forundersøgelse", "snabel-a", "punktum"],
  };
}

async function main() {
  const client = new Retell({ apiKey });

  // Read-only: shows which workspace this key belongs to, so you can stop if it's the wrong one.
  const existing = await client.agent.list({ limit: 50 });
  const names = [...new Set(existing.items.map((a) => a.agent_name ?? "(unnamed)"))];
  console.log(`\nAPI key ...${apiKey.slice(-4)} → workspace with ${names.length} agent(s):`);
  for (const n of names.slice(0, 15)) console.log(`  - ${n}`);
  if (names.length > 15) console.log(`  … and ${names.length - 15} more`);

  console.log(`\nPlan (${apply ? "APPLY" : "dry run"}):`);
  console.log(`  LLM:    ${llmId ? `update ${llmId}` : "create new"} — model ${model}, ${tools.length} tools, prompt ${prompt.length} chars`);
  console.log(`  Agent:  ${agentId ? `update ${agentId}` : "create new"} — "${AGENT_NAME}", da-DK, voice ${voiceId ?? "(not set)"}`);
  for (const t of tools) console.log(`  Tool:   ${t.name}${"url" in t ? ` → ${t.url}` : ""}`);

  if (!apply) {
    console.log("\nNothing was changed. Re-run with `npm run agent:sync -- --apply` to create/update.\n");
    return;
  }
  if (!voiceId) throw new Error("Set RETELL_VOICE_ID (see `npm run agent:voices`) before --apply");

  const llm = llmId ? await client.llm.update(llmId, llmParams) : await client.llm.create(llmParams);
  const agent = agentId
    ? await client.agent.update(agentId, agentParams(llm.llm_id))
    : await client.agent.create(agentParams(llm.llm_id));

  try {
    await client.agent.publish(agent.agent_id, { version: agent.version, version_title: new Date().toISOString() });
    console.log(`\nPublished agent version ${agent.version}.`);
  } catch (err) {
    console.warn(`\nCould not publish automatically (${err instanceof Error ? err.message : err}). Publish it in the dashboard.`);
  }

  console.log(`\nDone. Add these to .env.local so the next sync updates instead of creating:`);
  console.log(`RETELL_LLM_ID=${llm.llm_id}`);
  console.log(`RETELL_AGENT_ID=${agent.agent_id}\n`);
}

function required(name: string): string {
  const v = env[name];
  if (!v) {
    console.error(`Missing ${name} in .env.local`);
    process.exit(1);
  }
  return v;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
