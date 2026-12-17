// Creates (or updates) the Retell LLM + agent in whichever workspace RETELL_API_KEY belongs to.
// Dry run by default; pass --apply to actually write. Usage: npm run agent:sync [-- --apply]
import { readFileSync } from "node:fs";
import Retell from "retell-sdk";
import type { LlmCreateParams } from "retell-sdk/resources/llm";
import type { AgentCreateParams } from "retell-sdk/resources/agent";
import { LOCATION_KEYS, SERVICE_KEYS } from "../src/clinic.js";
import { TIME_OF_DAY } from "../src/time.js";

const AGENT_NAME = "Kiropraktorerne – aftenreceptionist (demo)";
// Danish first (the default); English lets speech recognition follow a caller who switches.
const LANGUAGES: AgentCreateParams["language"] = ["da-DK", "en-US"];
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
    description: "Reservér den tid, kunden har valgt og bekræftet. Kald den først, når du har navn og ønsket tidspunkt for opkaldet og har opsummeret aftalen.",
    url: `${baseUrl}/api/book-appointment`,
    ...say("booker tiden"),
    parameters: {
      type: "object",
      properties: {
        slot_start: { type: "string", description: "slot_start fra check_availability, helt uændret" },
        location: { type: "string", enum: [...LOCATION_KEYS] },
        service: { type: "string", enum: [...SERVICE_KEYS] },
        name: { type: "string", description: "Kundens fulde navn" },
        callback_time: { type: "string", description: 'Hvornår kunden vil ringes op for at bekræfte tiden, med kundens egne ord, fx "i morgen formiddag"' },
        email: { type: "string", description: "Kun hvis kunden selv har bedt om en bekræftelse på mail: adressen i normal form, fx anne.hansen@gmail.com" },
        phone: { type: "string", description: "Kun hvis kunden har oplyst et andet nummer end det, de ringer fra" },
        reason: { type: "string", description: "Kort årsag til besøget, fx ondt i lænden" },
      },
      required: ["slot_start", "location", "service", "name", "callback_time"],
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
    language: LANGUAGES,
    timezone: "Europe/Copenhagen",
    end_call_after_silence_ms: 30_000,
    max_call_duration_ms: 15 * 60_000,
    boosted_keywords: ["Kiropraktorerne", "Valby", "Dragør", "kiropraktor", "fysioterapeut", "forundersøgelse", "snabel-a", "punktum"],
    // After the call only: same one analysis unit per call. The presets are listed so the English summary stays.
    post_call_analysis_data: [
      { type: "system-presets", name: "call_summary" },
      { type: "system-presets", name: "call_successful" },
      { type: "system-presets", name: "user_sentiment" },
      {
        type: "string",
        name: "resume_da", // read by src/dashboard/retell-calls.ts
        description: "Et kort resumé af opkaldet på dansk til klinikkens personale: hvad den, der ringede, ville, og hvad der blev aftalt. 1–3 sætninger.",
        examples: ["Ny patient med ondt i lænden. Booket til forundersøgelse i Valby og vil ringes op i morgen formiddag for at bekræfte tiden."],
        required: false,
      },
    ],
    // Recording and log links expire after 24 hours; the dashboard asks Retell for a fresh one on each play.
    opt_in_signed_url: true,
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
  const updating = Boolean(llmId && agentId);
  console.log(`  LLM:    ${updating ? `update ${llmId}` : "create new"} — model ${model}, ${tools.length} tools, prompt ${prompt.length} chars`);
  console.log(`  Agent:  ${updating ? `update ${agentId} (new draft, then publish)` : "create new"} — "${AGENT_NAME}", ${[LANGUAGES].flat().join(" + ")}, voice ${voiceId ?? "(not set)"}`);
  console.log("  After:  Retell's summary + a Danish summary (resume_da); recording links expire after 24 h");
  for (const t of tools) console.log(`  Tool:   ${t.name}${"url" in t ? ` → ${t.url}` : ""}`);
  const numbers = agentId ? await numbersFor(client, agentId) : [];
  for (const n of numbers) {
    console.log(`  Number: ${n.phone_number} (now on version ${versionOf(n, agentId!) ?? "latest"}) → move to the new version after publish`);
  }

  if (!apply) {
    console.log("\nNothing was changed. Re-run with `npm run agent:sync -- --apply` to create/update.\n");
    return;
  }
  if (!voiceId) throw new Error("Set RETELL_VOICE_ID (see `npm run agent:voices`) before --apply");

  let ids: { llmId: string; agentId: string; version: number };
  if (llmId && agentId) {
    ids = await updateExisting(client, llmId, agentId);
  } else {
    const llm = await client.llm.create(llmParams);
    const agent = await client.agent.create(agentParams(llm.llm_id));
    ids = { llmId: llm.llm_id, agentId: agent.agent_id, version: agent.version };
  }

  try {
    await client.agent.publish(ids.agentId, { version: ids.version, version_title: new Date().toISOString() });
  } catch {
    // Retell answers publish with an empty body that the SDK fails to parse; the check below is what counts.
  }
  const after = await client.agent.retrieve(ids.agentId, { version: ids.version });
  console.log(
    after.is_published
      ? `\nPublished agent version ${ids.version}.`
      : `\nVersion ${ids.version} is saved but NOT published. Publish it in the Retell dashboard.`,
  );

  // Numbers pinned to an older version keep answering with it until they are moved.
  if (after.is_published) {
    for (const n of numbers) {
      const inbound_agents = (n.inbound_agents ?? []).map((a) =>
        a.agent_id === ids.agentId ? { ...a, agent_version: ids.version } : a,
      );
      const updated = await client.phoneNumber.update(n.phone_number, { inbound_agents });
      console.log(`Moved ${n.phone_number} to version ${versionOf(updated, ids.agentId)}.`);
    }
  }

  if (!llmId || !agentId) {
    console.log(`\nDone. Add these to .env.local so the next sync updates instead of creating:`);
    console.log(`RETELL_LLM_ID=${ids.llmId}`);
    console.log(`RETELL_AGENT_ID=${ids.agentId}\n`);
  }
}

// Published versions are immutable, so edits go into a new draft copied from the latest version.
async function updateExisting(client: Retell, llm: string, agent: string) {
  let current = await client.agent.retrieve(agent);
  if (current.is_published) {
    await client.agent.createVersion(agent, { base_version: current.version });
    current = await client.agent.retrieve(agent);
    console.log(`\nCreated draft version ${current.version} from the published one.`);
  }
  const engine = current.response_engine;
  const llmVersion = engine.type === "retell-llm" && typeof engine.version === "number" ? engine.version : undefined;
  await client.llm.update(llm, { ...llmParams, version: llmVersion } as Parameters<typeof client.llm.update>[1]);
  await client.agent.update(agent, {
    ...agentParams(llm),
    response_engine: { type: "retell-llm", llm_id: llm, version: llmVersion },
    version: current.version,
  } as Parameters<typeof client.agent.update>[1]);
  return { llmId: llm, agentId: agent, version: current.version };
}

async function numbersFor(client: Retell, agent: string) {
  const { items } = await client.phoneNumber.list({ limit: 100 });
  return items.filter((n) => n.inbound_agents?.some((a) => a.agent_id === agent));
}

function versionOf(n: { inbound_agents?: { agent_id: string; agent_version?: string | number }[] | null }, agent: string) {
  return n.inbound_agents?.find((a) => a.agent_id === agent)?.agent_version;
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
