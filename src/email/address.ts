// Callers spell addresses out loud; accept the Danish words in case the LLM passes them through.
export function normalizeEmail(input: string): string {
  return input
    .toLowerCase()
    .replace(/\s*(snabel-a|snabel a|snabela)\s*/g, "@")
    .replace(/\s+(punktum|prik)\s+/g, ".")
    .replace(/\s+/g, "")
    .replace(/\.+$/, "");
}
