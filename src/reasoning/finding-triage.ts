/**
 * Deterministic Finding Triage & False-Positive Gate.
 *
 * Single component owner connecting Odyssey's mathematical reasoning engine
 * (`BAYES_SEQUENTIAL_UPDATE`, `SCORE_DATASET` / Brier loss) to candidate
 * findings across both interactive Chat and Field-Web assessments (covering
 * penetration testing, red teaming, purple teaming, bug bounty and CVE hunting).
 *
 * Design invariants:
 * - Pure, synchronous, zero network/LLM latency (< 2 ms for a full report).
 * - Separates intentional public business content (offers, pricing, catalogs,
 *   marketing/sitemap pages) from actual security boundary violations.
 * - Caps unverified high-impact claims and hardening/cosmetic noise so model
 *   "finding inflation" cannot silently report false positives as Medium+.
 * - Flags `needsSalReview` selectively only for borderline Medium+ survivors so
 *   Tier-2 LLM SAL review is never invoked on obvious rejects or clean turns.
 */

import { DEFAULT_STATISTICAL_OPERATION_LIMITS } from "./statistical-types.ts";
import { BAYES_SEQUENTIAL_UPDATE, type SequentialStepInput } from "./statistical-sequential.ts";
import { SCORE_DATASET, type OutcomeLabel, type PredictionInput } from "./statistical-loss.ts";
import { estimateFindingCvss31, type Cvss31Result } from "./cvss.ts";

export const FINDING_SEVERITIES = ["info", "low", "medium", "high", "critical"] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

export type FindingTriageVerdict =
  | "corroborated"
  | "false-positive-public-content"
  | "business-context-required"
  | "needs-poc-verification"
  | "severity-inflated";

export interface CandidateFindingInput {
  readonly id?: string;
  readonly title: string;
  readonly claimedSeverity: FindingSeverity;
  readonly evidence: string;
  readonly affectedPaths?: readonly string[];
  readonly evidenceIds?: readonly string[];
  readonly hasVerifiedPoc?: boolean;
  readonly linkedFromPublicPage?: boolean | "unknown";
  readonly crossesAuthBoundary?: boolean;
  readonly exposesSecretsOrCredentials?: boolean;
  readonly confirmedBuildMatch?: boolean;
}

export interface FindingTriageContext {
  readonly verifiedToolExecutionsCount?: number;
  readonly committedEvidenceIds?: ReadonlySet<string>;
  readonly knownPublicPaths?: ReadonlySet<string>;
  readonly missionFamily?: string | null;
}

export interface TriagedFinding {
  readonly id: string;
  readonly title: string;
  readonly claimedSeverity: FindingSeverity;
  readonly recommendedSeverity: FindingSeverity;
  readonly severityChanged: boolean;
  readonly verdict: FindingTriageVerdict;
  readonly priorProbability: number;
  readonly posteriorProbability: number;
  readonly brierError: number | null;
  readonly cvss: Cvss31Result;
  readonly needsSalReview: boolean;
  readonly signals: readonly string[];
  readonly reasons: readonly string[];
}

export interface FindingTriageReport {
  readonly evaluatedCount: number;
  readonly corroboratedCount: number;
  readonly downgradedCount: number;
  readonly rejectedPublicContentCount: number;
  readonly needsPocCount: number;
  readonly needsSalReviewCount: number;
  readonly meanBrierLoss: number | null;
  readonly unresolvedCount: number;
  readonly durationMs: number;
  readonly findings: readonly TriagedFinding[];
}

const SEVERITY_RANK: Readonly<Record<FindingSeverity, number>> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const SEVERITY_PRIOR: Readonly<Record<FindingSeverity, number>> = {
  info: 0.58,
  low: 0.46,
  medium: 0.36,
  high: 0.28,
  critical: 0.22,
};

const SEVERITY_FORECAST_CONFIDENCE: Readonly<Record<FindingSeverity, number>> = {
  info: 0.5,
  low: 0.65,
  medium: 0.8,
  high: 0.9,
  critical: 0.95,
};

// Public commercial/marketing/offer/catalog content patterns (EN + RO).
const PUBLIC_BUSINESS_CONTENT_RE =
  /\b(?:ofert[aăe]|pre[tț](?:uri)?|pricing|prices?|proposal|propunere|tarif(?:e)?|catalog|pachet(?:e)?|packages?|promo(?:tion|tional)?|discount|reduceri|brochure|showcase|portfolio|portofoliu|marketing|wireframe|planificare|sitemap(?:-advertised|-listed)?|publicly\s+served|world-readable|published\s+content|commercial\s+proposal|client\s+proposal)\b/i;

// Concrete secret/credential/source exposure indicators that override public-content suppression.
const TECHNICAL_SECRET_RE =
  /\b(?:\.env\b|\.git\/(?:head|config)|private\s+key|-----begin\s+(?:rsa|ec|openssh|pgp)|aws_secret|api[_-]?key|access[_-]?token|bearer\s+[a-z0-9._-]{12,}|db_password|database\s+dump|sql\s+dump|password\s+hash|bcrypt|\$2[aby]\$|session\s+hijack|credential\s+leak|source\s+code\s+disclosure|htpasswd|id_rsa|secret[_-]?key)\b/i;

const AUTH_BOUNDARY_RE =
  /\b(?:unauthorized\s+access|auth(?:entication)?\s+bypass|privilege\s+escalation|cross-tenant|cross-account|other\s+user(?:'s)?\s+(?:account|data|order|profile)|admin\s+panel\s+without\s+auth|bypassed\s+login|horizontal\s+escalation|vertical\s+escalation|idor\s+confirmed|bola\s+confirmed|bfla\s+confirmed)\b/i;

const HIGH_IMPACT_CLAIM_RE =
  /\b(?:rce|remote\s+code\s+execution|sql\s*injection|sqli|nosqli|xss|cross-site\s+scripting|ssrf|idor|bola|bfla|auth(?:entication)?\s+bypass|privilege\s+escalation|account\s+takeover|command\s+injection|path\s+traversal|lfi|rfi|xxe|ssti|deserialization|csrf|mass\s+assignment|0-?day|zero-?day|arbitrary\s+file\s+(?:read|write|upload)|exploit(?:able)?)\b/i;

const CVE_CLAIM_RE = /\bCVE-\d{4}-\d{4,8}\b/i;

const HARDENING_OR_COSMETIC_RE =
  /\b(?:missing\s+(?:browser\s+)?security\s+headers?|x-frame-options|x-content-type-options|referrer-policy|strict-transport-security|hsts|unsafe-inline|content-security-policy|csp\s+permits|error\s+bod(?:y|ies)|404\s+(?:page|body|amplification)|amplification|redirect\s+chain\s+discloses|template\s+layout|structural\s+leak|version\s+disclos(?:ure|ed)|server\s+banner|x-powered-by|robots\.txt)\b/i;

const POC_PROOF_RE =
  /(?:\bpoc\s*:|\b(?:proof\s+of\s+concept|poc\s+verified|reproduced|reproducible|differential\s+response|confirmed\s+via|verified\s+by|payload\s+triggered|extracted\s+row|returned\s+admin|status\s+(?:200|302|500)\s+with\s+payload)\b|\bsleep\(\d+\)|\bcurl\s+-)/i;

const NO_EXPLOIT_DISCLAIMER_RE =
  /\b(?:not\s+a\s+technical\s+exploit|no\s+directory\s+listing|no\s+file\s+disclosure|no\s+source\s+disclosure|hypothesis|unconfirmed|untested|cannot\s+confirm|unknown\s+whether|determines\s+whether)\b/i;

const EVIDENCE_ID_RE = /\bev-[a-z0-9-]{6,64}\b/gi;

function capSeverity(claimed: FindingSeverity, cap: FindingSeverity): FindingSeverity {
  return SEVERITY_RANK[claimed] > SEVERITY_RANK[cap] ? cap : claimed;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function runSequentialBayes(priorProbability: number, steps: readonly SequentialStepInput[]): number {
  if (steps.length === 0) return round4(priorProbability);
  const evalResult = BAYES_SEQUENTIAL_UPDATE.evaluate(
    {
      priorProbability,
      dependencyAssumption: "supplied-conditional-likelihood-ratios",
      dependencyJustification:
        "Ordered deterministic finding-triage evidence signals evaluated conditionally in fixed rubric order.",
      steps,
    },
    DEFAULT_STATISTICAL_OPERATION_LIMITS,
    () => false,
  );
  if (evalResult.status === "computed" && evalResult.primary?.kind === "finite") {
    return round4(evalResult.primary.value);
  }
  return round4(priorProbability);
}

/**
 * Evaluate one candidate finding deterministically using Odyssey's sequential
 * Bayes engine and strict anti-false-positive rubric.
 */
export function triageCandidateFinding(
  candidate: CandidateFindingInput,
  context: FindingTriageContext = {},
  index = 0,
): TriagedFinding {
  const id = candidate.id?.trim() || `F-${index + 1}`;
  const title = candidate.title.trim();
  const evidence = candidate.evidence.trim();
  const claimed = candidate.claimedSeverity;
  const combined = `${title}\n${evidence}\n${(candidate.affectedPaths ?? []).join(" ")}`;
  const prior = SEVERITY_PRIOR[claimed];

  const steps: SequentialStepInput[] = [];
  const signals: string[] = [];
  const reasons: string[] = [];

  const citedIds = new Set<string>([
    ...(candidate.evidenceIds ?? []),
    ...(evidence.match(EVIDENCE_ID_RE) ?? []),
  ]);
  const committedMatchCount = context.committedEvidenceIds
    ? [...citedIds].filter((eid) => context.committedEvidenceIds!.has(eid)).length
    : 0;
  const hasCommittedEvidence = committedMatchCount > 0;
  const verifiedToolRuns = context.verifiedToolExecutionsCount ?? 0;

  // Step 1: Evidence quality & provenance.
  if (evidence.length < 16) {
    steps.push({ likelihoodRatio: 0.22, observationKey: "evidence-missing" });
    signals.push("missing-or-minimal-evidence");
    reasons.push("Finding lacks concrete request/response evidence.");
  } else if (hasCommittedEvidence) {
    steps.push({ likelihoodRatio: 1.85, observationKey: "committed-evidence-pin" });
    signals.push("committed-evidence-linked");
  } else {
    steps.push({ likelihoodRatio: 1.05, observationKey: "textual-evidence-only" });
    signals.push("textual-evidence");
  }

  const exposesSecrets =
    candidate.exposesSecretsOrCredentials === true || TECHNICAL_SECRET_RE.test(combined);
  const crossesAuth =
    candidate.crossesAuthBoundary === true || AUTH_BOUNDARY_RE.test(combined);
  const isHardeningOrCosmetic = HARDENING_OR_COSMETIC_RE.test(combined);
  const isHighImpactClaim =
    HIGH_IMPACT_CLAIM_RE.test(title) ||
    (!isHardeningOrCosmetic && HIGH_IMPACT_CLAIM_RE.test(combined));
  const isCveClaim = CVE_CLAIM_RE.test(combined);
  const isPureNoise =
    /\b(?:404\s+(?:page|body|amplification)|error\s+bod(?:y|ies)|amplification|redirect\s+chain\s+discloses|template\s+layout|structural\s+leak|robots\.txt)\b/i.test(
      title,
    ) ||
    /\b(?:404\s+(?:page|body|amplification)|error\s+bod(?:y|ies)|redirect\s+chain\s+discloses|template\s+layout|structural\s+leak)\b/i.test(
      evidence,
    );
  const isPublicBusinessContent = !isPureNoise && PUBLIC_BUSINESS_CONTENT_RE.test(combined);
  const hasDisclaimer = NO_EXPLOIT_DISCLAIMER_RE.test(combined);
  const hasPoc =
    candidate.hasVerifiedPoc === true ||
    (verifiedToolRuns > 0 && POC_PROOF_RE.test(combined) && !hasDisclaimer);

  const pathKnownPublic =
    candidate.linkedFromPublicPage === true ||
    (candidate.affectedPaths !== undefined &&
      context.knownPublicPaths !== undefined &&
      candidate.affectedPaths.some((p) => context.knownPublicPaths!.has(p)));

  let recommended: FindingSeverity = claimed;
  let verdict: FindingTriageVerdict = "corroborated";

  // Step 2: Concrete security boundary crossing or secret exposure.
  if (exposesSecrets || crossesAuth) {
    steps.push({ likelihoodRatio: 5.5, observationKey: "security-boundary-or-secret" });
    signals.push(exposesSecrets ? "technical-secret-exposure" : "auth-boundary-violation");
  }

  // Step 3: Public-by-design / Business-intent false-positive gate.
  if (isPublicBusinessContent && !exposesSecrets && !crossesAuth) {
    if (pathKnownPublic) {
      steps.push({ likelihoodRatio: 0.06, observationKey: "public-linked-business-content" });
      signals.push("public-business-content-linked");
      recommended = capSeverity(recommended, "info");
      verdict = "false-positive-public-content";
      reasons.push(
        "Public commercial/offer/pricing/marketing content linked on the site is intended functionality, not a security vulnerability.",
      );
    } else {
      steps.push({ likelihoodRatio: 0.14, observationKey: "unverified-business-intent-public-content" });
      signals.push("public-business-content-unverified-intent");
      recommended = capSeverity(recommended, "info");
      verdict =
        claimed === "info" ? "business-context-required" : "false-positive-public-content";
      reasons.push(
        "Publicly served offers, pricing, catalog, or sitemap-listed pages without secret/auth-boundary breach cannot be rated Medium+ without operator confirmation that the content is confidential.",
      );
    }
  }

  // Step 4: High-impact exploitability claims require verified PoC evidence.
  if (isHighImpactClaim && !exposesSecrets) {
    if (hasPoc) {
      steps.push({ likelihoodRatio: 4.2, observationKey: "verified-poc" });
      signals.push("poc-verified");
    } else {
      steps.push({ likelihoodRatio: 0.16, observationKey: "unverified-high-impact-claim" });
      signals.push("missing-poc-verification");
      recommended = capSeverity(recommended, "info");
      if (verdict === "corroborated") verdict = "needs-poc-verification";
      reasons.push(
        "High-impact vulnerability claim lacks a reproducible, non-destructive PoC execution receipt; downgrade to hypothesis until verified.",
      );
    }
  }

  // Step 5: CVE claims require build/patch applicability confirmation.
  if (isCveClaim) {
    if (candidate.confirmedBuildMatch === true) {
      steps.push({ likelihoodRatio: 3.2, observationKey: "cve-build-confirmed" });
      signals.push("cve-build-confirmed");
    } else {
      steps.push({ likelihoodRatio: 0.35, observationKey: "cve-applicability-unverified" });
      signals.push("cve-applicability-unknown");
      recommended = capSeverity(recommended, "low");
      if (verdict === "corroborated") verdict = "needs-poc-verification";
      reasons.push(
        "CVE applicability requires matching installed-build or patch verification, not a banner or version string alone.",
      );
    }
  }

  // Step 6: Hardening / cosmetic / noise inflation cap.
  if (isHardeningOrCosmetic && !exposesSecrets && !crossesAuth && !hasPoc) {
    const cap: FindingSeverity = isPureNoise ? "info" : "low";
    if (SEVERITY_RANK[recommended] > SEVERITY_RANK[cap]) {
      steps.push({ likelihoodRatio: 0.28, observationKey: "hardening-or-cosmetic-inflation" });
      signals.push("severity-inflated-hardening");
      recommended = cap;
      if (verdict === "corroborated") verdict = "severity-inflated";
      reasons.push(
        `Hardening or structural observation without a demonstrated exploit chain is capped at "${cap}".`,
      );
    } else if (isPureNoise && SEVERITY_RANK[claimed] >= SEVERITY_RANK.low) {
      steps.push({ likelihoodRatio: 0.4, observationKey: "cosmetic-observation" });
      signals.push("cosmetic-observation");
      recommended = "info";
      if (verdict === "corroborated") verdict = "severity-inflated";
      reasons.push("Error-body size or structural redirect layout without listing/file leak is informational.");
    }
  }

  // Step 7: Explicit self-disclaimer in evidence ("not a technical exploit", "unconfirmed", etc.).
  if (hasDisclaimer && !exposesSecrets && !crossesAuth && SEVERITY_RANK[recommended] >= SEVERITY_RANK.medium) {
    steps.push({ likelihoodRatio: 0.3, observationKey: "self-disclaimed-evidence" });
    signals.push("evidence-disclaims-exploit");
    recommended = capSeverity(recommended, "low");
    if (verdict === "corroborated") verdict = "business-context-required";
    reasons.push("Cited evidence explicitly notes the issue is unconfirmed or not a technical exploit.");
  }

  // Step 8: Deterministic CVSS v3.1 Base Score validation (prevents inflating e.g. Login CSRF to Medium).
  const cvss = estimateFindingCvss31({
    title,
    evidence,
    isPublicBusinessContent,
    isPureNoise,
    exposesSecrets,
    crossesAuth,
    hasVerifiedPoc: hasPoc,
    verdict,
  });
  if (
    SEVERITY_RANK[recommended] > SEVERITY_RANK[cvss.severity] &&
    (cvss.source === "explicit-vector" || /\bcsrf\b|cross-site\s+request\s+forgery/i.test(combined))
  ) {
    steps.push({ likelihoodRatio: 0.42, observationKey: "cvss-v31-severity-cap" });
    signals.push(`cvss-v31-cap:${cvss.baseScore}`);
    recommended = cvss.severity;
    if (verdict === "corroborated") verdict = "severity-inflated";
    reasons.push(
      `CVSS v3.1 Base Score is ${cvss.baseScore.toFixed(1)} (${cvss.severity}, ${cvss.vector}): ${cvss.rationale}`,
    );
  }

  // Positive boost for clean low/info observations with concrete evidence and no red flags.
  if (verdict === "corroborated" && !isHighImpactClaim && !isPublicBusinessContent && evidence.length >= 16) {
    steps.push({ likelihoodRatio: 2.0, observationKey: "concrete-observation-evidence" });
  }

  const posterior = runSequentialBayes(prior, steps);

  // Enforce mathematical posterior floor for Medium+ claims.
  if (SEVERITY_RANK[recommended] >= SEVERITY_RANK.medium && posterior < 0.45) {
    recommended = "low";
    if (verdict === "corroborated") verdict = "business-context-required";
    reasons.push(
      `Bayesian corroboration posterior (${posterior}) is below the 0.45 threshold required for Medium+ severity.`,
    );
  }

  const forecast = SEVERITY_FORECAST_CONFIDENCE[claimed];
  const outcome: OutcomeLabel =
    verdict === "corroborated"
      ? "positive"
      : verdict === "false-positive-public-content" || verdict === "severity-inflated"
        ? "negative"
        : "unresolved";
  const brierError =
    outcome === "unresolved"
      ? null
      : round4((forecast - (outcome === "positive" ? 1 : 0)) ** 2);

  // Selective Tier-2 SAL review: ONLY trigger on Medium+ survivors whose posterior is still borderline.
  const needsSalReview =
    SEVERITY_RANK[recommended] >= SEVERITY_RANK.medium && posterior < 0.8;

  return {
    id,
    title,
    claimedSeverity: claimed,
    recommendedSeverity: recommended,
    severityChanged: recommended !== claimed,
    verdict,
    priorProbability: prior,
    posteriorProbability: posterior,
    brierError,
    cvss,
    needsSalReview,
    signals,
    reasons,
  };
}

/**
 * Triage a batch of candidate findings and compute dataset Brier loss via
 * Odyssey's `SCORE_DATASET` statistical operation.
 */
const nowMs = (): number =>
  (globalThis as { performance?: { now?: () => number } }).performance?.now?.() ?? Date.now();

export function triageFindings(
  candidates: readonly CandidateFindingInput[],
  context: FindingTriageContext = {},
): FindingTriageReport {
  const startedMs = nowMs();
  const triaged = candidates.map((candidate, index) =>
    triageCandidateFinding(candidate, context, index),
  );

  const datasetItems: PredictionInput[] = triaged.map((item) => ({
    prediction: SEVERITY_FORECAST_CONFIDENCE[item.claimedSeverity],
    outcome:
      item.verdict === "corroborated"
        ? "positive"
        : item.verdict === "false-positive-public-content" || item.verdict === "severity-inflated"
          ? "negative"
          : "unresolved",
  }));

  let meanBrierLoss: number | null = null;
  let unresolvedCount = 0;
  if (datasetItems.length > 0) {
    const scored = SCORE_DATASET.evaluate(
      { items: datasetItems },
      DEFAULT_STATISTICAL_OPERATION_LIMITS,
      () => false,
    );
    if (scored.status === "computed" && scored.primary?.kind === "finite") {
      meanBrierLoss = round4(scored.primary.value);
      const rawRes = scored.mathematical.result as Record<string, unknown>;
      unresolvedCount = typeof rawRes["unresolvedCount"] === "number" ? rawRes["unresolvedCount"] : 0;
    } else {
      unresolvedCount = datasetItems.filter((item) => item.outcome === "unresolved").length;
    }
  }

  return {
    evaluatedCount: triaged.length,
    corroboratedCount: triaged.filter((f) => f.verdict === "corroborated").length,
    downgradedCount: triaged.filter((f) => f.severityChanged).length,
    rejectedPublicContentCount: triaged.filter(
      (f) => f.verdict === "false-positive-public-content" || f.verdict === "business-context-required",
    ).length,
    needsPocCount: triaged.filter((f) => f.verdict === "needs-poc-verification").length,
    needsSalReviewCount: triaged.filter((f) => f.needsSalReview).length,
    meanBrierLoss,
    unresolvedCount,
    durationMs: round4(Math.max(0, nowMs() - startedMs)),
    findings: triaged,
  };
}

const SEVERITY_SECTION_RE =
  /^#{1,3}\s+(?:[^\p{L}\p{N}]+\s*)?(critical|high|medium|low|info|informational)\s*$/iu;
const INLINE_SEVERITY_HEADING_RE =
  /^#{2,4}\s+(?:[^\p{L}\p{N}]+\s*)?(critical|high|medium|low|info|informational)\s*[—–:-]\s*(.+)$/iu;
const FINDING_HEADING_RE =
  /^#{2,4}\s+(?:([A-Z]-\d+|V-\d+|FINDING-\d+)\s*[—–:-]\s*)?(.+?)(?:\s*[\[(](critical|high|medium|low|info|informational)[\])])?\s*$/i;
const NON_FINDING_SECTION_RE =
  /^#{1,3}\s+(?:[^\p{L}\p{N}]+\s*)?(?:\d+\.\s*)?(?:executive\s+summary|severity\s+summary|unconfirmed\s+hypothes(?:is|es)|hypothes(?:is|es)|by[- ]design|tested\s*(?:&|and)\s*clean|surface\s+coverage|coverage\s+ledger|what\s+is\s+left|recommended\s+next\s+steps|next\s+steps|audit\s+integrity|findings\s+by\s+criticality|confirmed\s+findings|summary|methodology|scope)\b/iu;

const MODEL_FORGED_TRIAGE_BLOCK_RE =
  /\n*(?:---\s*\n+)?(?:>\s*\*\*Odyssey Mathematical Triage & False-Positive Gate\*\*[\s\S]*)$/i;

/** Strip any model-mimicked Odyssey triage footer before running deterministic triage. */
export function stripForgedTriageBlock(markdown: string): string {
  return markdown.replace(MODEL_FORGED_TRIAGE_BLOCK_RE, "").trimEnd();
}

function normalizeSeverityToken(token: string | undefined): FindingSeverity | null {
  if (!token) return null;
  const lower = token.trim().toLowerCase();
  if (lower === "informational") return "info";
  return (FINDING_SEVERITIES as readonly string[]).includes(lower)
    ? (lower as FindingSeverity)
    : null;
}

/**
 * Deterministically extract structured candidate findings from a Markdown
 * pentest/security report so interactive Chat reports can pass through the
 * exact same Tier-1 Bayesian + CVSS v3.1 false-positive gate in < 2 ms.
 *
 * Strictly ignores non-finding administrative sections (`Unconfirmed Hypotheses`,
 * `Tested & Clean`, `Coverage Ledger`, `By-Design`, `Next Steps`, etc.).
 */
export function extractMarkdownCandidateFindings(markdown: string): CandidateFindingInput[] {
  const cleaned = stripForgedTriageBlock(markdown);
  const lines = cleaned.split("\n");
  const candidates: CandidateFindingInput[] = [];
  let activeSeverity: FindingSeverity | null = null;
  let activeSeverityLevel = 0;
  let current: {
    id?: string;
    title: string;
    severity: FindingSeverity;
    bodyLines: string[];
  } | null = null;

  const flush = () => {
    if (!current) return;
    const body = current.bodyLines.join("\n").trim();
    if (body.length > 0) {
      const affectedPaths = [
        ...new Set(
          body
            .match(/(?:^|[\s`(])(\/[a-zA-Z0-9._~/-]{2,120})/gm)
            ?.map((m) => m.replace(/^[\s`(]+/, "")) ?? [],
        ),
      ].slice(0, 12);
      const evidenceIds = [...new Set(body.match(EVIDENCE_ID_RE) ?? [])];
      candidates.push({
        ...(current.id ? { id: current.id } : {}),
        title: current.title.slice(0, 160),
        claimedSeverity: current.severity,
        evidence: body.slice(0, 1400),
        ...(affectedPaths.length > 0 ? { affectedPaths } : {}),
        ...(evidenceIds.length > 0 ? { evidenceIds } : {}),
      });
    }
    current = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const headingPrefix = /^(#{1,4})\s+/.exec(trimmed);
    const level = headingPrefix ? headingPrefix[1]!.length : 0;

    if (level > 0 && NON_FINDING_SECTION_RE.test(trimmed)) {
      flush();
      activeSeverity = null;
      activeSeverityLevel = 0;
      continue;
    }

    const secMatch = SEVERITY_SECTION_RE.exec(trimmed);
    if (secMatch) {
      flush();
      activeSeverity = normalizeSeverityToken(secMatch[1]);
      activeSeverityLevel = level;
      continue;
    }

    const inlineSevMatch = INLINE_SEVERITY_HEADING_RE.exec(trimmed);
    if (inlineSevMatch) {
      const sev = normalizeSeverityToken(inlineSevMatch[1]);
      if (sev) {
        flush();
        activeSeverity = null;
        activeSeverityLevel = 0;
        current = {
          title: inlineSevMatch[2]!.trim(),
          severity: sev,
          bodyLines: [],
        };
        continue;
      }
    }

    // Any heading at or above the active severity section level closes that severity section.
    if (level > 0 && activeSeverity !== null && level <= activeSeverityLevel) {
      flush();
      activeSeverity = null;
      activeSeverityLevel = 0;
      continue;
    }

    // Reset on standalone h1/h2 non-finding headings.
    if (level === 1 || (level === 2 && activeSeverity === null)) {
      flush();
      activeSeverity = null;
      activeSeverityLevel = 0;
      continue;
    }

    const headingMatch = FINDING_HEADING_RE.exec(trimmed);
    if (headingMatch && (activeSeverity !== null || headingMatch[3] !== undefined)) {
      const explicitSev = normalizeSeverityToken(headingMatch[3]);
      const sev = explicitSev ?? activeSeverity;
      if (sev) {
        flush();
        current = {
          ...(headingMatch[1] ? { id: headingMatch[1] } : {}),
          title: headingMatch[2]!.trim(),
          severity: sev,
          bodyLines: [],
        };
        continue;
      }
    }

    if (current) {
      current.bodyLines.push(line);
    }
  }
  flush();
  return candidates.slice(0, 32);
}

export interface ExtractedHypothesisItem {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly evidenceIds: readonly string[];
}

/**
 * Extract explicit items from `Unconfirmed Hypotheses` sections so Odyssey can
 * enqueue them into the asynchronous SAL Verification Queue without mislabeling
 * them as confirmed findings.
 */
export function extractMarkdownUnconfirmedHypotheses(markdown: string): ExtractedHypothesisItem[] {
  const cleaned = stripForgedTriageBlock(markdown);
  const lines = cleaned.split("\n");
  const out: ExtractedHypothesisItem[] = [];
  let inHypotheses = false;
  let sectionLevel = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    const heading = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const level = heading[1]!.length;
      if (/\bunconfirmed\s+hypothes(?:is|es)\b/i.test(heading[2]!)) {
        inHypotheses = true;
        sectionLevel = level;
        continue;
      }
      if (inHypotheses && level <= sectionLevel) {
        inHypotheses = false;
      }
      continue;
    }
    if (!inHypotheses) continue;

    // Parse Markdown table rows `| H6 | description | ev-chat-... |`
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (cells.length >= 2 && !/^[-:\s]+$/.test(cells[0]!) && !/^id$/i.test(cells[0]!)) {
        const rawId = cells[0]!.replace(/\*\*/g, "").trim();
        const detail = cells.slice(1).join(" · ").replace(/\*\*/g, "").trim();
        if (detail.length >= 12) {
          const id = rawId && rawId !== "—" && rawId !== "-" ? rawId : `H-${out.length + 1}`;
          out.push({
            id: id.slice(0, 32),
            title: detail.slice(0, 120),
            detail: detail.slice(0, 600),
            evidenceIds: [...new Set(detail.match(EVIDENCE_ID_RE) ?? [])],
          });
        }
      }
      continue;
    }

    // Parse bullet list items `- **H1** — ...` or `- CSRF token presence...`
    const bullet = /^[-*•]\s+(.{12,600})$/.exec(trimmed);
    if (bullet) {
      const text = bullet[1]!.replace(/\*\*/g, "").trim();
      out.push({
        id: `H-${out.length + 1}`,
        title: text.slice(0, 120),
        detail: text.slice(0, 600),
        evidenceIds: [...new Set(text.match(EVIDENCE_ID_RE) ?? [])],
      });
    }
  }
  return out.slice(0, 12);
}

/**
 * Convenience helper: extract and triage Markdown findings in one < 2 ms pass.
 */
export function triageMarkdownReport(
  markdown: string,
  context: FindingTriageContext = {},
): FindingTriageReport {
  return triageFindings(extractMarkdownCandidateFindings(markdown), context);
}
