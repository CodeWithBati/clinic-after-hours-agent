// Lists voices in the RETELL_API_KEY workspace: Danish-tagged ones first, then ElevenLabs. Read-only.
import Retell from "retell-sdk";

const apiKey = process.env.RETELL_API_KEY;
if (!apiKey) {
  console.error("Missing RETELL_API_KEY in .env.local");
  process.exit(1);
}

const voices = await new Retell({ apiKey }).voice.list();
const isDanish = (v: { accent?: string; voice_name: string }) => /\b(danish|dansk|denmark)\b/i.test(`${v.accent ?? ""} ${v.voice_name}`);
const danish = voices.filter(isDanish);
const eleven = voices.filter((v) => v.provider === "elevenlabs" && !isDanish(v));

const row = (v: (typeof voices)[number]) =>
  ["  ", v.voice_id.padEnd(34), v.provider.padEnd(11), v.gender.padEnd(7), v.voice_name, v.accent ? `(${v.accent})` : ""].join(" ");

if (danish.length) {
  console.log("Danish voices:");
  danish.forEach((v) => console.log(row(v)));
} else {
  console.log("No Danish-tagged voices in this workspace. For a native Danish accent, add one from the");
  console.log("ElevenLabs community library in the Retell dashboard (Voices → add voice → search 'Danish').\n");
}
console.log("ElevenLabs voices (multilingual, can speak Danish):");
eleven.slice(0, 25).forEach((v) => console.log(row(v)));
console.log(`\n${voices.length} voices in total. Put the chosen voice_id in RETELL_VOICE_ID.`);
