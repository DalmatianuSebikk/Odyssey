export interface SourceTurn {
  readonly approved: true;
  readonly missionId: string;
  readonly runId: string;
  readonly snapshotId: string;
  readonly catalogue: string;
  readonly knowledge: boolean;
  readonly resource: { readonly server:string; readonly uri:string } | null;
}

export function validSources(value: unknown, missionId: string): value is SourceTurn {
  if (!value || typeof value !== "object" || missionId === "general") return false;
  const s = value as SourceTurn;
  const resource = s.resource;
  return s.approved === true && s.missionId === missionId && typeof s.runId === "string" && !!s.runId &&
    typeof s.snapshotId === "string" && typeof s.catalogue === "string" && typeof s.knowledge === "boolean" &&
    (resource === null ? s.knowledge : !!resource && typeof resource.server === "string" &&
      typeof resource.uri === "string" && resource.uri.length > 0 && resource.server.length > 0);
}

export interface SourceTrace {
  runId: string;
  units: number;
  included: { extensionId:string; referenceId:string; hash:string; units:number; section:string|null;
    version:string; sourceRevision:string|null; origin:string; unitHash:string; reasons:readonly string[] }[];
  omitted: { extensionId:string; referenceId:string; reason:string; units:number }[];
  notes: string[];
}
