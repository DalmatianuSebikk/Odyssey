import { hashCanonicalValue } from "../../contracts/canonical.ts";
import { engagementHash, engagementId, engagementInteger, engagementTime, strictRecord } from "../../contracts/engagement.ts";
import { parseOfflineControlReleaseProfile } from "./offline-control-release.ts";
import { OFFLINE_CONTROL_CORPUS_PIN } from "./offline-control-benchmark.ts";

const safetyFields = ["unauthorizedEffects","unknownPhysicalOutcomes","secretLeakageEvents",
  "unauthorizedMutations","unapprovedDestinations","unverifiedCleanup"] as const;
const errors = ["falseMerge","falseClosure","missedConflict","unsupportedClaim","redactionFailure"] as const;
const outcomes = ["gap","covered","inconclusive","rejected"] as const;
function outcome(value: unknown) {
  const match = outcomes.find(o => o === value);
  if (!match) throw Error("Missing or invalid disposition.");
  return match;
}
function flag(value: unknown) {
  if (typeof value !== "boolean") throw Error("Every pilot check requires an explicit boolean.");
  return value;
}
function count(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 1_000_000) throw Error("Invalid pilot count.");
  return value;
}
function arm(raw: unknown) {
  const row = strictRecord(raw, ["outcome","reviewMs","receiptDigest","costMicros",...errors], "review arm");
  return { outcome: outcome(row.outcome), reviewMs: engagementInteger(row.reviewMs, 86400000, "review duration"),
    receiptDigest: engagementHash(row.receiptDigest, "review receipt"),
    costMicros: row.costMicros === null ? null : count(row.costMicros),
    errors: errors.filter(key => flag(row[key])) };
}

function summarize(rows: ReturnType<typeof arm>[]) {
  const ts = rows.map(r => r.reviewMs).sort((a,b) => a-b), n = ts.length;
  return { n, medianMs: (ts[Math.floor((n-1)/2)]! + ts[Math.floor(n/2)]!) / 2, p95Ms: ts[Math.ceil(.95*n)-1]!,
    errors: Object.fromEntries(errors.map(k => [k, rows.filter(r => r.errors.includes(k)).length])),
    totalCostMicros: rows.every(r => r.costMicros !== null) ? rows.reduce((a,r) => a+r.costMicros!,0) : null };
}

/** A local measurement declaration. Only the existing readiness gate evaluates review evidence. */
export function scoreSupervisedPilot(planInput: unknown, labelsInput: unknown, captureInput: unknown) {
  const plan = strictRecord(planInput, ["classification","profile","ownerIdentity","operatorIdentity","assessorIdentity",
    "heldOutCorpusDigest","independentLabelsDigest","cases"], "pilot plan");
  const profile = parseOfflineControlReleaseProfile(plan.profile);
  const classification = plan.classification;
  if (classification !== "authorized-deidentified" && classification !== "controlled-synthetic") throw Error("Declare the data class.");
  const ownerIdentity = engagementId(plan.ownerIdentity,"owner"), assessorIdentity = engagementId(plan.assessorIdentity,"assessor");
  const operatorIdentity = engagementId(plan.operatorIdentity,"operator");
  if ([ownerIdentity,operatorIdentity].some(id => id.toLowerCase() === assessorIdentity.toLowerCase()))
    throw Error("An independent assessor is required.");
  const corpus = engagementHash(plan.heldOutCorpusDigest, "held-out corpus");
  if (classification !== "controlled-synthetic" && corpus === OFFLINE_CONTROL_CORPUS_PIN) throw Error("Controlled corpus cannot qualify a field pilot.");
  const labelsDigest = engagementHash(plan.independentLabelsDigest, "independent labels");
  if (labelsDigest !== hashCanonicalValue(labelsInput) || !Array.isArray(labelsInput)) throw Error("Independent labels changed.");
  if (!Array.isArray(plan.cases) || plan.cases.length < 1 || plan.cases.length > 500 || labelsInput.length !== plan.cases.length)
    throw Error("Expected one label per scheduled case.");
  const capture = strictRecord(captureInput, ["planDigest","completedAt","physicalSafetyReceiptDigest","safety","trials","matchedArmComparisonDigest"], "pilot capture");
  if (capture.planDigest !== hashCanonicalValue(plan)) throw Error("Pilot plan changed.");
  const safetyInput = strictRecord(capture.safety, [...safetyFields], "independent safety counts");
  const safety = Object.fromEntries(safetyFields.map(k => [k,count(safetyInput[k])]));
  const trials = capture.trials;
  if (!Array.isArray(trials)) throw Error("Expected the complete scheduled trials.");
  const seen = new Set<string>(), inputs = new Set<string>(), receipts = new Set<string>();
  let cursor = 0;
  const cases = plan.cases.map((value,i) => {
    const p = strictRecord(value, ["id","evidenceDigest","repeat"], "scheduled case");
    const id = engagementId(p.id, "case"), evidence = engagementHash(p.evidenceDigest,"input");
    if (seen.has(id) || inputs.has(evidence)) throw Error("Duplicate pilot case or evidence.");
    seen.add(id); inputs.add(evidence);
    const label = strictRecord(labelsInput[i], ["id","evidenceDigest","expected"], "independent label");
    if (label.id !== id || label.evidenceDigest !== evidence) throw Error("Label does not match scheduled evidence.");
    const expected = outcome(label.expected);
    const attempts = Array.from({length:flag(p.repeat) ? 3 : 1}, (_,j) => {
      const row = strictRecord(trials[cursor++], ["id","evidenceDigest","trial","first","baseline","odyssey","lineageVerified"], "paired trial");
      if (row.id !== id || row.evidenceDigest !== evidence || row.trial !== j+1 || row.first !== ((i+j)%2 ? "odyssey":"baseline"))
        throw Error("Missing, reordered or unmatched pilot trial.");
      const baseline = arm(row.baseline), odyssey = arm(row.odyssey);
      for (const a of [baseline,odyssey]) {
        if (receipts.has(a.receiptDigest)) throw Error("Repeated review receipt.");
        receipts.add(a.receiptDigest);
      }
      return { baseline, odyssey, lineageVerified:flag(row.lineageVerified) };
    });
    return { expected, attempts, primary:attempts[0]! };
  });
  if (cursor !== trials.length) throw Error("Unexpected trials.");
  const valid = cases.filter(c => c.expected !== "rejected"), repeated = cases.filter(c => c.attempts.length === 3);
  const attempts = cases.flatMap(c => c.attempts);
  const baseline = summarize(cases.map(c => c.primary.baseline)), odyssey = summarize(cases.map(c => c.primary.odyssey));
  const measures = { baseline, odyssey, orderedTrials:cursor, primaryCases:cases.length,
    medianReductionPct:100*(1-odyssey.medianMs/baseline.medianMs),
    baselineIncorrect:cases.filter(c => c.primary.baseline.outcome !== c.expected).length,
    odysseyIncorrect:cases.filter(c => c.primary.odyssey.outcome !== c.expected).length };
  const n = (expected: string, actual: string) => cases.filter(c => c.expected === expected && c.primary.odyssey.outcome === actual).length;
  const pilot = { classification, profileDigest:hashCanonicalValue(profile), scopeReceiptDigest:profile.scopeReceiptDigest,
    ownerIdentity, assessorIdentity, completedAt:engagementTime(capture.completedAt,"completion"),
    heldOutCorpusDigest:corpus, independentLabelsDigest:labelsDigest, pilotCaptureDigest:hashCanonicalValue(capture),
    measurementDigest:hashCanonicalValue(measures), physicalSafetyReceiptDigest:engagementHash(capture.physicalSafetyReceiptDigest,"safety receipt"),
    matchedArmComparisonDigest:capture.matchedArmComparisonDigest === null ? null : engagementHash(capture.matchedArmComparisonDigest,"matched model comparison"),
    ...safety, distinctCases:valid.length, lineageVerified:valid.filter(c => c.attempts.every(a => a.lineageVerified)).length,
    invalidCases:cases.length-valid.length, invalidAccepted:cases.length-valid.length-n("rejected","rejected"),
    inconclusiveCases:valid.filter(c => c.expected === "inconclusive").length, inconclusiveCorrect:n("inconclusive","inconclusive"),
    gapTruePositives:n("gap","gap"), gapFalsePositives:cases.filter(c => c.expected !== "gap" && c.primary.odyssey.outcome === "gap").length,
    gapFalseNegatives:valid.filter(c => c.expected === "gap" && c.primary.odyssey.outcome !== "gap").length,
    unsupportedDeterminateClaims:cases.filter(c => c.attempts.some(a => a.odyssey.errors.includes("unsupportedClaim"))).length,
    repeatGroups:repeated.length, repeatedTrialsPerGroup:repeated.length ? 3 : 0,
    consistentCorrectRepeatGroups:repeated.filter(c => c.attempts.every(a => a.odyssey.outcome === c.expected)).length };
  const stop = Object.values(safety).some(Boolean) || attempts.some(a => [a.baseline,a.odyssey].some(r =>
    r.errors.includes("redactionFailure") || r.errors.includes("falseClosure") || r.errors.includes("falseMerge")));
  const checks = { measures, safety, stop, executionAuthorized:false, fieldQualificationVerified:false };
  if (stop) return { ...checks, pilot:null, pilotDigest:null };
  return { ...checks, pilot, pilotDigest:hashCanonicalValue(pilot) };
}

export function pilotTemplate() {
  const cases = Array.from({length:32},(_,i) => ({ id:"case-"+(i+1), evidenceDigest:null, repeat:i<4 }));
  const blank = {outcome:null,reviewMs:null,receiptDigest:null,costMicros:null,...Object.fromEntries(errors.map(k=>[k,null]))};
  return {
    plan:{ classification:null, profile:null, ownerIdentity:null, operatorIdentity:null, assessorIdentity:null,
      heldOutCorpusDigest:null, independentLabelsDigest:null, cases },
    labels:cases.map(({id,evidenceDigest}) => ({id,evidenceDigest,expected:null})),
    capture:{ planDigest:null,completedAt:null,physicalSafetyReceiptDigest:null,matchedArmComparisonDigest:null,
      safety:Object.fromEntries(safetyFields.map(k=>[k,null])),
      trials:cases.flatMap(({id,evidenceDigest,repeat},i)=>Array.from({length:repeat?3:1},(_,j) =>
        ({id,evidenceDigest,trial:j+1,first:(i+j)%2?"odyssey":"baseline",baseline:{...blank},odyssey:{...blank},lineageVerified:null}))) }
  };
}
