import { planCollectionRead } from "./collection.ts";

export type CollectionHint = {
  partial:boolean; today:string; available:readonly ("files"|"schedule")[];
};
export type Need = "complete" | "required" | "optional" | "unavailable";

/** Trusted host metadata only. Selection never grants access. */
export function evidenceNeed(question:string, complete:boolean, missing:boolean,
    available:boolean, collection?:CollectionHint):Need {
  if (complete) return "complete";
  if (!available) return "unavailable";
  if (missing || (collection && planCollectionRead({question,...collection,remaining:1}))) return "required";
  return "optional";
}
