// Plays the agent: asks for free times, reserves the first one and triggers the clinic email.
// Usage: npm run try:booking [-- you@example.com]  (an address also sends the optional patient email; BASE_URL defaults to local)
import { sign } from "retell-sdk";

const base = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const email = process.argv[2] || undefined;
const key = process.env.RETELL_API_KEY;
const callId = `local-test-${Date.now()}`;

// Signs like Retell does when RETELL_API_KEY is set; otherwise the server needs RETELL_SKIP_SIGNATURE_CHECK=true.
async function tool(path: string, args: Record<string, unknown>): Promise<any> {
  const body = JSON.stringify({ name: path, call: { call_id: callId, call_type: "web_call" }, args });
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers["x-retell-signature"] = await sign(body, key);
  const res = await fetch(`${base}/api/${path}`, { method: "POST", headers, body });
  const json = await res.json().catch(() => null);
  console.log(`\n${path} → HTTP ${res.status}\n${JSON.stringify(json, null, 2)}`);
  return json;
}

const service = "kiropraktor_forundersoegelse";
const avail = await tool("check-availability", { location: "valby", service, preferred_day: "i morgen" });
if (!avail?.ok || !avail.slots?.length) process.exit(1);

const booked = await tool("book-appointment", {
  slot_start: avail.slots[0].slot_start,
  location: "valby",
  service,
  name: "Test Testesen",
  callback_time: "i morgen formiddag",
  email,
  reason: "ondt i lænden",
});
if (!booked?.ok) process.exit(1);
console.log("\nCheck CLINIC_NOTIFY_EMAIL for the \"Ring og bekræft\" email.");
if (email && !booked.confirmation_email_sent) console.log(`No email reached ${email}. Check the server output for the Resend error.`);
else if (email) console.log(`${email} should also have the reserved time with a calendar file.`);
