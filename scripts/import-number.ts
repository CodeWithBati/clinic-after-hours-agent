// Imports the Twilio +45 number into Retell over the Elastic SIP trunk and routes inbound calls to the agent.
// Dry run by default; pass --apply to write. Usage: npm run number:import [-- --apply]
import Retell from "retell-sdk";

const apply = process.argv.includes("--apply");
const env = process.env;
const missing = ["RETELL_API_KEY", "RETELL_AGENT_ID", "TWILIO_PHONE_NUMBER", "TWILIO_TERMINATION_URI"].filter((k) => !env[k]);
if (missing.length) {
  console.error(`Missing in .env.local: ${missing.join(", ")}`);
  process.exit(1);
}

const phone = env.TWILIO_PHONE_NUMBER!.replace(/[\s-]/g, "");
// Retell wants the trunk's host only, e.g. kiro-demo.pstn.twilio.com, without "sip:".
const termination = env.TWILIO_TERMINATION_URI!.replace(/^sips?:/, "").trim();
const agentId = env.RETELL_AGENT_ID!;
const username = env.TWILIO_SIP_USERNAME || undefined;
const password = env.TWILIO_SIP_PASSWORD || undefined;

if (!/^\+45\d{8}$/.test(phone)) {
  console.error(`TWILIO_PHONE_NUMBER should look like +45XXXXXXXX, got ${phone}`);
  process.exit(1);
}

const client = new Retell({ apiKey: env.RETELL_API_KEY! });
const existing = await client.phoneNumber.retrieve(phone).catch(() => null);
const agent = await client.agent.retrieve(agentId);

console.log(`\nPlan (${apply ? "APPLY" : "dry run"}):`);
console.log(`  Number:      ${phone} — ${existing ? "already in Retell, will update routing" : "import as a new custom (SIP trunk) number"}`);
console.log(`  Termination: ${termination}`);
console.log(`  SIP auth:    ${username ? `username ${username}, password set: ${password ? "yes" : "NO"}` : "none (IP-based)"}`);
console.log(`  Inbound to:  "${agent.agent_name}" (${agentId})`);
console.log(`  Countries:   inbound allowed from anywhere (you are testing from abroad)`);

if (!apply) {
  console.log("\nNothing was changed. Re-run with `npm run number:import -- --apply`.\n");
  process.exit(0);
}

const inbound_agents = [{ agent_id: agentId, weight: 1 }];
const result = existing
  ? await client.phoneNumber.update(phone, { inbound_agents, auth_username: username, auth_password: password })
  : await client.phoneNumber.import({
      phone_number: phone,
      termination_uri: termination,
      sip_trunk_auth_username: username,
      sip_trunk_auth_password: password,
      inbound_agents,
      nickname: "Kiropraktorerne demo (+45)",
    });

console.log(`\nDone: ${result.phone_number} (${result.phone_number_type}) → inbound agent ${result.inbound_agents?.map((a) => a.agent_id).join(", ")}\n`);
