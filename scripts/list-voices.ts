// Lists voices in the RETELL_API_KEY workspace, Danish-sounding ones first. Read-only.
import Retell from "retell-sdk";

const apiKey = process.env.RETELL_API_KEY;
if (!apiKey) {
  console.error("Missing RETELL_API_KEY in .env.local");
  process.exit(1);
}

const voices = await new Retell({ apiKey }).voice.list();
const isDanish = (v: { accent?: string; voice_name: string }) => /dan|dansk|denmark/i.test(`${v.accent ?? ""} ${v.voice_name}`);
const sorted = [...voices].sort((a, b) => Number(isDanish(b)) - Number(isDanish(a)));

for (const v of sorted.slice(0, 40)) {
  console.log(
    [isDanish(v) ? "DA" : "  ", v.voice_id.padEnd(32), v.provider.padEnd(11), v.gender.padEnd(7), v.voice_name, v.accent ? `(${v.accent})` : ""].join(" "),
  );
}
console.log(`\n${voices.length} voices in total. Put the chosen voice_id in RETELL_VOICE_ID.`);
