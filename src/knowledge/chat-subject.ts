// Display metadata only. Never send a second prompt or rewrite the stored message.
export function chatSubject(message: string): string {
  const fallback = "New conversation";
  const line = message.trim().slice(0, 512).split(/[\r\n]/, 1)[0] ?? "";
  if (/^(?:~~~|\x60\x60\x60|-----BEGIN)/.test(line)) return fallback;

  const opening = line
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^(?:hi|hey|hello)[,!. ]+/i, "")
    .replace(/^(?:hal|sal)[,:!.] +/i, "")
    .replace(/^(?:could you |can you |would you |i (?:want|need|would like) to |i['’]d like to )/i, "")
    .replace(/^(?:please )?(?:help me (?:to )?)?/i, "");

  // Omit common pasted addresses and credential assignments from the sidebar.
  const cut = opening.search(/\b(?:https?:\/\/|www\.|bearer |(?:api[ _-]?key|password|token|secret)\s*[:=])|\S+@\S+|[\w-]{32,}/i);
  const safe = cut < 0 ? opening : opening.slice(0, cut).trim().replace(/\s+(?:for|at|from|to|on|with|in|by)$/i, "");
  const subject = safe.split(/[.!?](?=\s|$)|[。！？]/, 1)[0]?.trim();
  if (!subject) return fallback;
  const [first, ...rest] = Array.from(subject);
  const title = Array.from((first ?? "").toUpperCase() + rest.join(""));
  if (title.length <= 60) return title.join("");
  const prefix = title.slice(0, 59).join("");
  return (title[59] === " " ? prefix : prefix.replace(/\s+\S*$/, "")) + "…";
}
