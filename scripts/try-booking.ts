// Plays the agent: asks for free times, books the first one and triggers both emails.
// Usage: npm run try:booking -- you@example.com   (BASE_URL defaults to the local server)
import { sign } from "retell-sdk";

const base = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const email = process.argv[2];
const key = process.env.RETELL_API_KEY;
const callId = `local-test-${Date.now()}`;

if (!email) {
  console.error("Usage: npm run try:booking -- you@example.com");
  process.exit(1);
}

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
  email,
  reason: "ondt i lænden",
});
console.log(
  booked?.confirmation_email_sent
    ? `\nCheck ${email} for the confirmation and CLINIC_NOTIFY_EMAIL for the clinic copy.`
    : "\nThe booking ran but no confirmation email went out. Check the server output for the Resend error.",
);
