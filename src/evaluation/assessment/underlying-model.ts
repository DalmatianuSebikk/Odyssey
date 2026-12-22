import type { HalModelAdapter } from "../../hal/types.ts";

/** Evaluation-only representation control. The outer HAL invocation keeps its
 * original typed request and validation boundaries. The same local adapter
 * receives the full proposal schema with the compact choice menu omitted. */
export function underlyingProposalAdapter(adapter: HalModelAdapter, onDelegation: () => void): HalModelAdapter {
  return { identity:adapter.identity, async invoke(request,signal){
    const assessmentStep=request.mode==="domain-reasoning"?request.assessmentStep:undefined;
    if(request.mode==="domain-reasoning"&&assessmentStep?.menu){
      const {menu:_,...step}=assessmentStep;
      onDelegation();
      return adapter.invoke({...request,assessmentStep:step},signal);
    }
    return adapter.invoke(request,signal);
  } };
}
