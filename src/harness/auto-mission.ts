/**
 * Deterministic automatic mission detection for standalone chat prompts.
 *
 * When the operator starts a fresh conversation in `general` and clearly
 * requests a security mission, penetration test, red-team engagement, audit,
 * bug bounty or CVE hunt against a target, Odyssey automatically creates a
 * scoped MONOLITH mission so all evidence, tool calls, usage and Cognition
 * artifacts are tracked under that mission instead of staying in `general`.
 */

import { randomBytes } from "node:crypto";
import type { MissionFamily } from "../contracts/index.ts";

export interface DetectedAutoMission {
  readonly missionId: string;
  readonly title: string;
  readonly objective: string;
  readonly missionFamily: MissionFamily;
  readonly targetLabel: string | null;
}

const SLASH_CMD_RE = /^\s*\//;
const EXPLICIT_MISSION_RE = /\b(?:first|new|start|create|begin|launch)\s+(?:a\s+)?(?:mission|engagement|pentest|penetration\s+test(?:ing)?|red[- ]?team|security\s+assessment|bug\s+bounty)\b|\b(?:prima|nou[aă]|porne[sș]te|creeaz[aă]|începe)\s+(?:o\s+)?(?:misiune|evaluare|pentest|audit)\b/i;
const ASSESSMENT_ACTION_RE = /\b(?:penetration\s+test(?:ing)?|pentest(?:ing)?|red[- ]?team(?:ing)?|blue[- ]?team(?:ing)?|purple[- ]?team(?:ing)?|security\s+assessment|vulnerability\s+assessment|bug\s+bounty|cve\s+hunt(?:ing)?|0-?day\s+hunt(?:ing)?|recon(?:naissance)?|exploit(?:ation)?|fuzz(?:ing)?|scan(?:ning)?|audit)\b/i;
const TARGET_URL_RE = /\bhttps?:\/\/[A-Za-z0-9._:-]{2,160}(?:\/[^\s"'<>]{0,120})?/i;
const TARGET_HOST_PORT_RE = /\b(?:(?:127\.0\.0\.1|localhost|host\.docker\.internal|\d{1,3}(?:\.\d{1,3}){3}):\d{2,5}|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|net|io|dev|app|local|internal|example|test|edu|gov|ro|eu|co|ai|sh|gg)(?::\d{2,5})?)\b/i;
const NAMED_TARGET_RE = /\b(?:owasp\s+juice\s+shop|juice\s+shop|dvwa|webgoat|mutillidae|metasploitable|hackthebox|htb|tryhackme|thm|crapi|vampi)\b/i;
const QUESTION_ONLY_RE = /^(?:what\s+(?:is|are)|how\s+does|explain|define|tell\s+me\s+about|ce\s+este|cum\s+func[tț]ioneaz[aă]|explic[aă])\b/i;

function slugPart(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
}

function classifyFamily(text: string): MissionFamily {
  if (/\b(?:blue[- ]?team|defend|defense|detection\s+rule|siem|incident\s+response|hardening|triage)\b/i.test(text)) {
    return "blue-teaming";
  }
  if (/\b(?:purple[- ]?team|adversary\s+emulation)\b/i.test(text)) {
    return "purple-teaming";
  }
  if (/\b(?:red[- ]?team|0-?day|zero[- ]?day|cve\s+hunt|bug\s+bounty|exploit)\b/i.test(text) && !/\b(?:penetration\s+test|pentest)\b/i.test(text)) {
    return "red-teaming";
  }
  return "penetration-testing";
}

function labelForFamily(family: MissionFamily): string {
  switch (family) {
    case "penetration-testing": return "Penetration test";
    case "red-teaming": return "Red team";
    case "blue-teaming": return "Blue team";
    case "purple-teaming": return "Purple team";
    default: return "Penetration test";
  }
}

/**
 * Inspect an opening operator message in `general` and return a deterministic
 * mission spec when the prompt explicitly requests a mission or live security
 * assessment against a target. Returns `null` for ordinary chat questions.
 */
export function detectAutoMission(message: string): DetectedAutoMission | null {
  const trimmed = message.trim();
  if (trimmed.length < 12 || SLASH_CMD_RE.test(trimmed)) return null;
  if (QUESTION_ONLY_RE.test(trimmed) && !EXPLICIT_MISSION_RE.test(trimmed)) return null;

  const urlMatch = TARGET_URL_RE.exec(trimmed)?.[0] ?? null;
  const hostMatch = !urlMatch ? (TARGET_HOST_PORT_RE.exec(trimmed)?.[0] ?? null) : null;
  const namedMatch = NAMED_TARGET_RE.exec(trimmed)?.[0] ?? null;
  const targetLabel = urlMatch ?? namedMatch ?? hostMatch;

  const explicitMission = EXPLICIT_MISSION_RE.test(trimmed);
  const assessmentAction = ASSESSMENT_ACTION_RE.test(trimmed);

  // Trigger only on explicit mission declaration OR an assessment/pentest action paired with a concrete target.
  if (!explicitMission && !(assessmentAction && targetLabel)) return null;

  const missionFamily = classifyFamily(trimmed);
  const familyLabel = labelForFamily(missionFamily);
  const slug = slugPart(targetLabel ?? familyLabel) || "assessment";
  const suffix = randomBytes(3).toString("hex");
  const missionId = `mission-${slug}-${suffix}`.slice(0, 64);

  let titleTarget = targetLabel;
  if (titleTarget && titleTarget.length > 64) titleTarget = titleTarget.slice(0, 61) + "…";
  const title = titleTarget ? `${familyLabel} · ${titleTarget}` : `${familyLabel} mission`;
  const objective = trimmed.replace(/\s+/g, " ").slice(0, 400);

  return {
    missionId,
    title: title.slice(0, 120),
    objective,
    missionFamily,
    targetLabel,
  };
}
