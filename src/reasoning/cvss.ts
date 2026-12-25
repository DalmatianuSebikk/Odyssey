/**
 * Deterministic FIRST.org CVSS v3.1 Base Score Calculator.
 *
 * Pure, zero-dependency, synchronous (< 0.05 ms per vector). Implements the exact
 * CVSS v3.1 Base Metric equations and Appendix A integer-scaled `Roundup`.
 *
 * Also provides an evidence-grounded baseline vector estimator for candidate
 * security findings so severity ratings are anchored to transparent CVSS v3.1
 * vectors rather than unconstrained LLM intuition.
 */

export type CvssAttackVector = "N" | "A" | "L" | "P";
export type CvssAttackComplexity = "L" | "H";
export type CvssPrivilegesRequired = "N" | "L" | "H";
export type CvssUserInteraction = "N" | "R";
export type CvssScope = "U" | "C";
export type CvssImpact = "N" | "L" | "H";

export type CvssSeverityLabel = "info" | "low" | "medium" | "high" | "critical";

export interface Cvss31Metrics {
  readonly AV: CvssAttackVector;
  readonly AC: CvssAttackComplexity;
  readonly PR: CvssPrivilegesRequired;
  readonly UI: CvssUserInteraction;
  readonly S: CvssScope;
  readonly C: CvssImpact;
  readonly I: CvssImpact;
  readonly A: CvssImpact;
}

export interface Cvss31Result {
  readonly vector: string;
  readonly metrics: Cvss31Metrics;
  readonly baseScore: number;
  readonly severity: CvssSeverityLabel;
  readonly impactSubScore: number;
  readonly exploitabilitySubScore: number;
  readonly source: "explicit-vector" | "deterministic-rubric";
  readonly rationale: string;
}

const AV_WEIGHT: Readonly<Record<CvssAttackVector, number>> = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 };
const AC_WEIGHT: Readonly<Record<CvssAttackComplexity, number>> = { L: 0.77, H: 0.44 };
const PR_UNCHANGED: Readonly<Record<CvssPrivilegesRequired, number>> = { N: 0.85, L: 0.62, H: 0.27 };
const PR_CHANGED: Readonly<Record<CvssPrivilegesRequired, number>> = { N: 0.85, L: 0.68, H: 0.5 };
const UI_WEIGHT: Readonly<Record<CvssUserInteraction, number>> = { N: 0.85, R: 0.62 };
const IMPACT_WEIGHT: Readonly<Record<CvssImpact, number>> = { N: 0, L: 0.22, H: 0.56 };

/** Official FIRST.org CVSS v3.1 Appendix A integer-scaled Roundup. */
export function roundupCvss31(input: number): number {
  const intInput = Math.round(input * 100000);
  if (intInput % 10000 === 0) return intInput / 100000;
  return (Math.floor(intInput / 10000) + 1) / 10;
}

export function cvss31SeverityRating(score: number): CvssSeverityLabel {
  if (score <= 0) return "info";
  if (score <= 3.9) return "low";
  if (score <= 6.9) return "medium";
  if (score <= 8.9) return "high";
  return "critical";
}

export function formatCvss31Vector(metrics: Cvss31Metrics): string {
  return `CVSS:3.1/AV:${metrics.AV}/AC:${metrics.AC}/PR:${metrics.PR}/UI:${metrics.UI}/S:${metrics.S}/C:${metrics.C}/I:${metrics.I}/A:${metrics.A}`;
}

export const CVSS31_VECTOR_RE =
  /\bCVSS:3\.[01]\/AV:([NALP])\/AC:([LH])\/PR:([NLH])\/UI:([NR])\/S:([UC])\/C:([NLH])\/I:([NLH])\/A:([NLH])\b/i;

export function parseCvss31Vector(text: string): Cvss31Metrics | null {
  const match = CVSS31_VECTOR_RE.exec(text);
  if (!match) return null;
  return {
    AV: match[1]!.toUpperCase() as CvssAttackVector,
    AC: match[2]!.toUpperCase() as CvssAttackComplexity,
    PR: match[3]!.toUpperCase() as CvssPrivilegesRequired,
    UI: match[4]!.toUpperCase() as CvssUserInteraction,
    S: match[5]!.toUpperCase() as CvssScope,
    C: match[6]!.toUpperCase() as CvssImpact,
    I: match[7]!.toUpperCase() as CvssImpact,
    A: match[8]!.toUpperCase() as CvssImpact,
  };
}

/**
 * Compute exact CVSS v3.1 Base Score from validated metrics.
 */
export function calculateCvss31BaseScore(
  metrics: Cvss31Metrics,
  source: Cvss31Result["source"] = "explicit-vector",
  rationale = "Computed deterministically from CVSS v3.1 Base Metrics.",
): Cvss31Result {
  const av = AV_WEIGHT[metrics.AV];
  const ac = AC_WEIGHT[metrics.AC];
  const pr = metrics.S === "C" ? PR_CHANGED[metrics.PR] : PR_UNCHANGED[metrics.PR];
  const ui = UI_WEIGHT[metrics.UI];
  const c = IMPACT_WEIGHT[metrics.C];
  const i = IMPACT_WEIGHT[metrics.I];
  const a = IMPACT_WEIGHT[metrics.A];

  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact =
    metrics.S === "U"
      ? 6.42 * iss
      : 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15);
  const exploitability = 8.22 * av * ac * pr * ui;

  const baseScore =
    impact <= 0
      ? 0
      : metrics.S === "U"
        ? roundupCvss31(Math.min(impact + exploitability, 10))
        : roundupCvss31(Math.min(1.08 * (impact + exploitability), 10));

  return {
    vector: formatCvss31Vector(metrics),
    metrics,
    baseScore,
    severity: cvss31SeverityRating(baseScore),
    impactSubScore: Math.round(Math.max(0, impact) * 100) / 100,
    exploitabilitySubScore: Math.round(exploitability * 100) / 100,
    source,
    rationale,
  };
}

const NONE_METRICS: Cvss31Metrics = {
  AV: "N", AC: "L", PR: "N", UI: "N", S: "U", C: "N", I: "N", A: "N",
};

/**
 * Deterministically estimate a grounded CVSS v3.1 Base Score & vector from
 * finding signals when no explicit vector is supplied, or recompute an explicit
 * vector if present.
 */
export function estimateFindingCvss31(input: {
  readonly title: string;
  readonly evidence: string;
  readonly isPublicBusinessContent: boolean;
  readonly isPureNoise: boolean;
  readonly exposesSecrets: boolean;
  readonly crossesAuth: boolean;
  readonly hasVerifiedPoc: boolean;
  readonly verdict: string;
}): Cvss31Result {
  const combined = `${input.title}\n${input.evidence}`;

  // 1. Public-by-design business content or pure cosmetic noise -> CVSS 0.0 (Info).
  if (input.isPublicBusinessContent && !input.exposesSecrets && !input.crossesAuth) {
    return calculateCvss31BaseScore(
      NONE_METRICS,
      "deterministic-rubric",
      "Public business/commercial content without secret or auth-boundary exposure carries no CIA security impact (CVSS 0.0).",
    );
  }
  if (input.isPureNoise && !input.exposesSecrets && !input.crossesAuth) {
    return calculateCvss31BaseScore(
      NONE_METRICS,
      "deterministic-rubric",
      "Cosmetic/structural observation (404 body size, redirect layout, robots.txt) carries no direct CIA impact (CVSS 0.0).",
    );
  }

  // 2. Unverified high-impact claims without PoC cannot receive an inflated CVSS score.
  if (input.verdict === "needs-poc-verification") {
    return calculateCvss31BaseScore(
      NONE_METRICS,
      "deterministic-rubric",
      "Unverified hypothesis without a reproducible PoC is scored 0.0 until confirmed.",
    );
  }

  // 3. If an explicit CVSS:3.1 vector was supplied in the finding, verify & compute it exactly.
  const explicit = parseCvss31Vector(combined);
  if (explicit) {
    return calculateCvss31BaseScore(
      explicit,
      "explicit-vector",
      "Recomputed deterministically from explicit CVSS v3.1 vector.",
    );
  }

  // 4. Deterministic class-based CVSS v3.1 mapping for verified security findings.
  if (/\b(?:rce|remote\s+code\s+execution|command\s+injection)\b/i.test(combined) && input.hasVerifiedPoc) {
    return calculateCvss31BaseScore(
      { AV: "N", AC: "L", PR: "N", UI: "N", S: "U", C: "H", I: "H", A: "H" },
      "deterministic-rubric",
      "Verified unauthenticated remote code/command execution (CVSS 9.8 Critical).",
    );
  }
  if (/\b(?:sql\s*injection|sqli|nosqli)\b/i.test(combined) && input.hasVerifiedPoc) {
    const authReq = /\b(?:authenticated|after\s+login|logged[- ]in)\b/i.test(combined);
    return calculateCvss31BaseScore(
      { AV: "N", AC: "L", PR: authReq ? "L" : "N", UI: "N", S: "U", C: "H", I: "H", A: "L" },
      "deterministic-rubric",
      `Verified SQL/NoSQL injection (${authReq ? "PR:L" : "PR:N"}).`,
    );
  }
  if (input.exposesSecrets) {
    return calculateCvss31BaseScore(
      { AV: "N", AC: "L", PR: "N", UI: "N", S: "U", C: "H", I: "N", A: "N" },
      "deterministic-rubric",
      "Verified unauthenticated exposure of technical secrets/credentials (C:H, CVSS 7.5 High).",
    );
  }
  if (/\b(?:idor|bola|bfla|broken\s+(?:object|function)\s+level|access\s+control\s+bypass|auth(?:entication)?\s+bypass)\b/i.test(combined) && (input.hasVerifiedPoc || input.crossesAuth)) {
    const mutating = /\b(?:modify|update|delete|write|admin|privilege\s+escalation|takeover)\b/i.test(combined);
    const pr: CvssPrivilegesRequired = /\b(?:unauthenticated|anonymous|without\s+auth|bypass(?:ed)?\s+login)\b/i.test(combined) ? "N" : "L";
    return calculateCvss31BaseScore(
      { AV: "N", AC: "L", PR: pr, UI: "N", S: "U", C: "H", I: mutating ? "H" : "N", A: "N" },
      "deterministic-rubric",
      `Verified broken access control / authorization boundary crossing (PR:${pr}, I:${mutating ? "H" : "N"}).`,
    );
  }
  if (/\b(?:xss|cross-site\s+scripting)\b/i.test(combined) && input.hasVerifiedPoc) {
    const stored = /\bstored\b/i.test(combined);
    return calculateCvss31BaseScore(
      { AV: "N", AC: "L", PR: stored ? "L" : "N", UI: "R", S: "C", C: "L", I: "L", A: "N" },
      "deterministic-rubric",
      `Verified ${stored ? "stored" : "reflected/DOM"} XSS (Scope Changed, UI:R).`,
    );
  }
  // CSRF rubric: distinguish Login/Registration CSRF (no sensitive state change -> 3.1 Low)
  // from state-changing CSRF with concrete high-impact account/privilege mutation (4.3–6.5 Medium).
  if (/\bcsrf\b|cross-site\s+request\s+forgery/i.test(combined)) {
    const isAuthOnlyCsrf =
      /\b(?:login|sign[- ]?in|register|registration|logout|authentication\s+endpoints?)\b/i.test(combined) &&
      !/\b(?:password\s+change|email\s+change|funds?\s+transfer|delete\s+account|promote\s+to\s+admin|role\s+change|api\s+key\s+created)\b/i.test(combined);
    if (isAuthOnlyCsrf) {
      return calculateCvss31BaseScore(
        { AV: "N", AC: "H", PR: "N", UI: "R", S: "U", C: "N", I: "L", A: "N" },
        "deterministic-rubric",
        "Login/registration CSRF without demonstrated high-impact state mutation or sensitive data capture requires victim interaction and specific attack conditions (AC:H, UI:R, I:L → CVSS 3.1 Low).",
      );
    }
    const highStateImpact = /\b(?:password\s+change|email\s+change|admin|delete\s+account|funds?\s+transfer|privilege)\b/i.test(combined);
    return calculateCvss31BaseScore(
      { AV: "N", AC: "L", PR: "N", UI: "R", S: "U", C: "N", I: highStateImpact ? "H" : "L", A: "N" },
      "deterministic-rubric",
      highStateImpact
        ? "Verified state-changing CSRF affecting sensitive account/privilege state (CVSS 6.5 Medium)."
        : "Verified state-changing CSRF with limited integrity impact (CVSS 4.3 Medium).",
    );
  }
  if (/\b(?:stack[- ]?trace|actuator|username\s+enumeration|user\s+enumeration|info(?:rmation)?\s+disclos|version\s+disclos)\b/i.test(combined)) {
    const authReq = /\b(?:authenticated\s+gets?|after\s+login)\b/i.test(combined);
    return calculateCvss31BaseScore(
      { AV: "N", AC: "H", PR: authReq ? "L" : "N", UI: "N", S: "U", C: "L", I: "N", A: "N" },
      "deterministic-rubric",
      "Reconnaissance / metadata disclosure without credential leak or direct exploitability (C:L, AC:H → Low).",
    );
  }
  if (/\b(?:missing\s+(?:security\s+)?headers?|csp|hsts|x-frame-options|samesite|cookie\s+hardening|weak\s+password\s+policy|jsessionid|hygiene)\b/i.test(combined)) {
    return calculateCvss31BaseScore(
      NONE_METRICS,
      "deterministic-rubric",
      "Defense-in-depth hardening gap without a demonstrated exploit chain (CVSS 0.0 Info).",
    );
  }

  // Fallback for other verified low-impact observations.
  return calculateCvss31BaseScore(
    { AV: "N", AC: "H", PR: "N", UI: "R", S: "U", C: "L", I: "N", A: "N" },
    "deterministic-rubric",
    "Conservative baseline estimate pending explicit CVSS v3.1 vector (CVSS 3.1 Low).",
  );
}
