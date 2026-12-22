import { hashCanonicalValue } from "../contracts/canonical.ts";
import { engagementHash, engagementId, engagementInteger, engagementTime, strictRecord } from "../contracts/engagement.ts";
import type { AssessmentQualificationStatus } from "../monolith/assessment-qualification.ts";
import type { OfflineAdmission } from "./offline-assessment.ts";

export const OFFLINE_MODEL_INVENTORY_ENDPOINT = "http://127.0.0.1:11434/api/tags";
export const OFFLINE_MODEL_INFERENCE_ENDPOINT = "http://127.0.0.1:11434/v1/chat/completions";
export const OFFLINE_MODEL_PROJECTION = "offline-control-counts-v1";
export const OFFLINE_MODEL_RUNTIME = "ollama-local-loopback-v1";

export function prepareOfflineModelReview(input: unknown, documentDigest: unknown, qualification: AssessmentQualificationStatus, admission: OfflineAdmission, reviewer: unknown, confirmed: boolean, now: string, protocolDigest: string) {
  const r = strictRecord(input, ["schemaVersion", "qualificationId", "admissionDigest", "reviewer", "model", "modelDigest", "runtime", "projection", "environmentReviewDigest", "validUntil", "maxPhysicalRequests", "protocolDigest"], "offline model route review");
  const validUntil = engagementTime(r.validUntil, "model review expiry"), reviewedAt = engagementTime(now, "model route review time");
  if (!confirmed || qualification.status !== "recorded" || qualification.scope.environment !== "authorized-lab" || admission.providerDelivery !== "minimized-local-reviewed" ||
      r.schemaVersion !== "offline-local-model-review-v1" || r.qualificationId !== admission.qualificationId || r.admissionDigest !== admission.digest ||
      engagementId(reviewer, "model route reviewer") !== admission.reviewer || r.reviewer !== admission.reviewer || admission.operator === admission.reviewer ||
      reviewedAt < admission.reviewedAt || validUntil <= reviewedAt || validUntil > qualification.scope.authorization.validUntil || validUntil > qualification.scope.dataHandling.retainUntil ||
      r.runtime !== OFFLINE_MODEL_RUNTIME || r.projection !== OFFLINE_MODEL_PROJECTION || r.protocolDigest !== protocolDigest) throw new Error("Current lab scope and exact independently reviewed local model route are required.");
  if (typeof r.model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{1,127}$/.test(r.model) || r.model.includes("..") || r.model.includes("//") || /(?:^|[-:])cloud$/i.test(r.model)) throw new Error("Only a pinned installed local model is allowed.");
  const maxPhysicalRequests = engagementInteger(r.maxPhysicalRequests, 24, "model physical request limit");
  if (maxPhysicalRequests < 4) throw new Error("Model route requires a bounded nonempty inventory and interpretation budget.");
  const body = { schemaVersion: "offline-local-model-route-receipt-v1" as const, qualificationId: admission.qualificationId, admissionDigest: admission.digest,
    scopeDigest: admission.scopeDigest, reviewer: admission.reviewer, model: r.model, modelDigest: engagementHash(r.modelDigest, "installed model digest"),
    runtime: OFFLINE_MODEL_RUNTIME, projection: OFFLINE_MODEL_PROJECTION, protocolDigest: engagementHash(protocolDigest, "model interpretation protocol digest"), environmentReviewDigest: engagementHash(r.environmentReviewDigest, "local model environment review digest"),
    validUntil, reviewedAt, maxPhysicalRequests, documentDigest: engagementHash(documentDigest, "model route review document digest"),
    inventoryEndpoint: OFFLINE_MODEL_INVENTORY_ENDPOINT, inferenceEndpoint: OFFLINE_MODEL_INFERENCE_ENDPOINT, authorizationVerification: "named-reviewer-attestation-and-exact-document-pin" as const };
  return { ...body, digest: hashCanonicalValue(body) };
}

export type OfflineModelRouteReceipt = ReturnType<typeof prepareOfflineModelReview>;

export function offlineModelRouteCurrent(route: OfflineModelRouteReceipt, admission: OfflineAdmission, now: string): boolean {
  return route.qualificationId === admission.qualificationId && route.admissionDigest === admission.digest && route.scopeDigest === admission.scopeDigest &&
    route.reviewer === admission.reviewer && admission.providerDelivery === "minimized-local-reviewed" && route.reviewedAt <= now && now < route.validUntil &&
    route.runtime === OFFLINE_MODEL_RUNTIME && route.projection === OFFLINE_MODEL_PROJECTION && route.inventoryEndpoint === OFFLINE_MODEL_INVENTORY_ENDPOINT && route.inferenceEndpoint === OFFLINE_MODEL_INFERENCE_ENDPOINT;
}

/** This dedicated CHANDRA gate is the only egress path for the closed numeric
 * projection. The generic provider supervisor always denies this data class. */
export function authorizeOfflineModelWire(input: {
  route: OfflineModelRouteReceipt; kind: "inventory" | "inference"; role: "hal" | "sal"; sessionId: string; expectedBody: string | null;
  request: import("../hal/provider/transport.ts").HalHttpRequest; authorized: () => boolean;
}): import("../hal/provider/transport.ts").EgressGateDecision {
  const { route, kind, role, sessionId, expectedBody, request } = input;
  const endpoint = kind === "inventory" ? OFFLINE_MODEL_INVENTORY_ENDPOINT : OFFLINE_MODEL_INFERENCE_ENDPOINT;
  const headers = Object.entries(request.headers);
  const allowed = route.inventoryEndpoint === OFFLINE_MODEL_INVENTORY_ENDPOINT && route.inferenceEndpoint === OFFLINE_MODEL_INFERENCE_ENDPOINT &&
    request.url === endpoint && request.method === (kind === "inventory" ? "GET" : "POST") && request.body === expectedBody &&
    (kind === "inventory" ? expectedBody === null && headers.length === 0 : expectedBody !== null && headers.length === 1 && headers[0]![0].toLowerCase() === "content-type" && headers[0]![1] === "application/json") &&
    request.metadata.missionId === route.qualificationId && request.metadata.runId === sessionId && request.metadata.conversationId === null && request.metadata.dataClass === "minimized-control-aggregate" &&
    request.metadata.model === route.model && request.metadata.operation === (kind === "inventory" ? "offline-control-inventory" : `offline-control-${role}`) &&
    Number.isSafeInteger(request.timeoutMs) && request.timeoutMs > 0 && request.timeoutMs <= 120000 && !request.signal?.aborted && input.authorized();
  return { allowed, canonicalEndpoint: allowed ? endpoint : null, reasonCode: allowed ? "reviewed-offline-local-model" : "offline-local-model-denied", reason: allowed ? "Exact reviewed numeric projection and active physical request." : "Offline model route, projection or reservation mismatch." };
}
