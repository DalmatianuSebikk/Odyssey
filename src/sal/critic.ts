/**
 * SAL critic over a HAL model adapter (M3).
 *
 * Deliberately NO mock critic: a rule-based critic would only repeat HAL's own
 * logic and could not provide an independent view. With no model configured,
 * runs record `unavailable` instead of pretending to have been reviewed.
 *
 * SAL reuses the provider codec (transport, protocols, JSON contract) but with
 * its own request purpose, persona and claim-id prefix. HalRuntime still
 * enforces adapter identity honesty and trust-class checks.
 */

import { canonicalJson } from "../contracts/index.ts";
import { HalRuntime, type HalAdapterIdentity, type HalModelAdapter } from "../hal/index.ts";
import { parseAssessmentCritique, type SalCritic, type SalReviewRequest, type SalReviewResult } from "./types.ts";

export function createAdapterSalCritic(adapter: HalModelAdapter): SalCritic {
  const runtime = new HalRuntime(adapter);
  return {
    identity: runtime.identity,
    diagnostic(request,signal){
      return runtime.execute({...request,diagnosticReviewer:"sal",allowedCapabilities:[]},signal?{signal,onDelta:()=>{}}:undefined);
    },
    async review(request: SalReviewRequest,signal?:AbortSignal): Promise<SalReviewResult> {
      const result = await runtime.execute({
        mode: "domain-reasoning",
        requestPurpose: "sal-review",
        ...(request.assessmentCritique ? { assessmentCritique: true as const } : {}),
        ...(request.assessmentCritiqueAttempt ? { assessmentCritiqueAttempt: request.assessmentCritiqueAttempt } : {}),
        ...(request.assessmentProfileReview ? { assessmentProfileReview: request.assessmentProfileReview } : {}),
        ...(request.assessmentMcpReview ? { assessmentMcpReview: request.assessmentMcpReview } : {}),
        ...(request.postDraft ? { postDraft: request.postDraft } : {}),
        ...(request.generationWindow !== undefined ? {generationWindow: request.generationWindow} : {}),
        ...(request.outputReservation !== undefined ? {outputReservation: request.outputReservation} : {}),
        missionId: request.missionId,
        runId: request.runId,
        domainId: request.domainId,
        domainRevision: request.domainRevision,
        dcsVersion: request.dcsVersion,
        questionId: request.questionId,
        trustedFraming: request.trustedFraming,
        untrustedEvidence: request.untrustedEvidence,
        omissions: request.omissions,
        ...(request.unsupportedRepresentations !== undefined
          ? { unsupportedRepresentations: request.unsupportedRepresentations }
          : {}),
        allowedCapabilities: request.allowedCapabilities,
        ...(request.reasoningResults !== undefined
          ? { reasoningResults: request.reasoningResults }
          : {}),
        ...(request.knowledgeReferences !== undefined
          ? { knowledgeReferences: request.knowledgeReferences }
          : {}),
        ...(request.historicalContext !== undefined ? { historicalContext: request.historicalContext } : {}),
        ...(request.dependencySummary !== undefined ? { dependencySummary: request.dependencySummary } : {}),
      },signal?{signal,onDelta:()=>{}}:undefined);
      const providerUsage = result.providerUsage ?? null;
      const telemetry = result.telemetry ?? null;
      if (result.ok) {
        return {
          ok: true,
          adapterIdentity: result.adapterIdentity,
          output: {
            draftClaim: result.output.draftClaim,
            notes: result.output.notes,
            expansionRequests: result.output.expansionRequests,
            capabilityProposals: result.output.capabilityProposals,
          },
          errorCode: null,
          message: null,
          providerUsage,
          telemetry,
        };
      }
      return {
        ok: false,
        adapterIdentity: result.adapterIdentity,
        output: null,
        errorCode: result.errorCode,
        message: result.message,
        providerUsage,
        telemetry,
      };
    },
  };
}

export type { HalAdapterIdentity };

/** A custom critic is an independent observer. Never let it modify HAL's inputs
 * or stop an assessment by throwing or returning an unusable review envelope. */
export async function collectReview(critic: SalCritic, request: SalReviewRequest,signal?:AbortSignal): Promise<SalReviewResult> {
  const identity = { ...critic.identity };
  const failed = (message: string, result?: SalReviewResult): SalReviewResult => ({
    ok: false, adapterIdentity: identity, output: null, errorCode: "invalid-critic-response",
    message, providerUsage: result?.providerUsage ?? null, telemetry: result?.telemetry ?? null,
  });
  try {
    const result = await critic.review(structuredClone(request),signal);
    const actual = result?.adapterIdentity;
    if (!actual || actual.adapterId !== identity.adapterId || actual.modelIdentity !== identity.modelIdentity ||
        actual.providerKind !== identity.providerKind || actual.syntheticMock !== identity.syntheticMock) {
      return failed("The responding critic did not match the configured identity.");
    }
    if (result.ok === false) return result;
    const output = result.output;
    if (result.ok !== true || !output || !Array.isArray(output.notes) ||
        !output.notes.every(note => typeof note === "string") ||
        !Array.isArray(output.capabilityProposals) || !Array.isArray(output.expansionRequests)) {
      return failed("The critic returned an invalid review envelope.", result);
    }
    if (request.assessmentCritique === true && (output.draftClaim !== null || output.capabilityProposals.length || output.expansionRequests.length ||
        parseAssessmentCritique(output.notes, request.untrustedEvidence, request.assessmentProfileReview) === null)) return failed("The critic did not return a scoped, typed advisory review.", result);
    try {
      canonicalJson(output);
    } catch {
      return failed("The critic returned output that cannot be represented as finite JSON.", result);
    }
    return result;
  } catch {
    return failed("The critic could not complete its review.");
  }
}
