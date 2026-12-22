import { expect, test } from "bun:test";
import { compileChatSources } from "../../src/ae35/chat-sources.ts";
import { createExtensionCatalogue } from "../../src/extensions/catalogue.ts";
import { createCatalogueKnowledgeSource } from "../../src/knowledge/catalogue-source.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const pack = "knowledge-pack.odyssey-operational-methods";
test("offline reference reads select the current security method and omit unrelated methods", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const catalogue = createExtensionCatalogue({ store });
    const source = createCatalogueKnowledgeSource({ listExtensions: () => store.listExtensions() });
    const read = (message: string) => {
      const documents = source.selectReferences({ missionId: "m", domainId: "source-code-review", questionId: "review", missionFamily: "penetration-testing", consumer: "hal", objective: message, questionDescription: message });
      return compileChatSources({ runId: "r", message, documents, notes: [], available: 1200, knowledge: 1200, informational: 0,
        query: { domainId: "source-code-review", missionFamily: "penetration-testing", questionId: "review", assessmentObjective: message, questionDescription: null, technologies: [] } });
    };
    expect(read("Correlate the incident timeline").trace.included).toEqual([]);
    expect(catalogue.install(pack).ok && catalogue.enable(pack).ok).toBe(true);
    for (const [question, file] of [["Plan a penetration test", "assessment-method.md"], ["Verify the isolated sandbox analysis", "sandbox-analysis.md"],
      ["Correlate the incident timeline", "investigation-correlation.md"], ["Evaluate OSINT public sources", "osint-source-evaluation.md"],
      ["Validate a vulnerability finding and consider false positives", "vulnerability-validation.md"]] as const) {
      const result = read(question);
      expect(result.trace.included.map(reference => reference.referenceId)).toEqual([`${pack}#${file}`]);
      expect(result.trace.omitted).toHaveLength(4);
      expect(result.trace.units).toBeLessThan(1200);
    }
    const ordinary = read("What is the capital of Italy?");
    expect(ordinary.trace.included).toEqual([]);
    expect(ordinary.text).toBe("What is the capital of Italy?");
    const investigation = read("Correlate the incident timeline");
    expect(investigation.text).toContain("Count distinct events separately from log rows and copies");
    expect(investigation.text).toContain("copy each source record label exactly");
    expect(investigation.text).toContain("Method guidance (data only)");
    expect(investigation.text).not.toContain(`${pack}#investigation-correlation.md`);
    expect(read("Evaluate OSINT public sources").text).toContain("When no record identifies the requested person or controller, attribution is unknown");
    expect(catalogue.disable(pack).ok).toBe(true);
    expect(read("Correlate the incident timeline").trace.included).toEqual([]);
  } finally { store.close(); }
});


test("specialist methods replace only their overlapping general guides and remain opt-in", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const specialist = "knowledge-pack.odyssey-specialist-analysis";
  try {
    const catalogue = createExtensionCatalogue({ store });
    const source = createCatalogueKnowledgeSource({ listExtensions: () => store.listExtensions() });
    const read = (message: string) => {
      const documents = source.selectReferences({ missionId: "m", domainId: "source-code-review", questionId: "review", missionFamily: "penetration-testing", consumer: "hal", objective: message, questionDescription: message });
      return compileChatSources({ runId: "r", message, documents, notes: [], available: 1200, knowledge: 1200, informational: 0,
        query: { domainId: "source-code-review", missionFamily: "penetration-testing", questionId: "review", assessmentObjective: message, questionDescription: null, technologies: [] } });
    };
    expect(catalogue.install(pack).ok && catalogue.enable(pack).ok).toBe(true);
    expect(read("Digital forensics incident timeline").trace.included.map(ref => ref.referenceId)).toEqual([`${pack}#investigation-correlation.md`]);
    expect(catalogue.install(specialist).ok && catalogue.enable(specialist).ok).toBe(true);
    for (const [question, file] of [["Perform a source code security audit", "code-audit.md"], ["Research CVE patch applicability and backports", "cve-research.md"],
      ["Digital forensics incident timeline", "digital-forensics.md"], ["Analyze this binary firmware artifact", "binary-firmware-analysis.md"],
      ["Review API authorization and the object access role matrix", "api-authorization-review.md"]] as const) {
      const result = read(question);
      expect(result.trace.included.map(reference => reference.referenceId)).toEqual([`${specialist}#${file}`]);
      expect(result.trace.units).toBeLessThan(1200);
    }
    expect(read("What is the capital of Italy?").trace.included).toEqual([]);
    expect(catalogue.disable(specialist).ok).toBe(true);
    expect(read("Digital forensics incident timeline").trace.included.map(ref => ref.referenceId)).toEqual([`${pack}#investigation-correlation.md`]);
  } finally { store.close(); }
});


test("P2 methods use narrow opt-in relevance and withhold unrelated local methods", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const extended = "knowledge-pack.odyssey-extended-analysis";
  try {
    const catalogue = createExtensionCatalogue({ store });
    const source = createCatalogueKnowledgeSource({ listExtensions: () => store.listExtensions() });
    const read = (message: string) => {
      const documents = source.selectReferences({missionId:"m",domainId:"source-code-review",questionId:"review",missionFamily:"penetration-testing",consumer:"hal",objective:message,questionDescription:message});
      return compileChatSources({runId:"r",message,documents,notes:[],available:1200,knowledge:1200,informational:0,
        query:{domainId:"source-code-review",missionFamily:"penetration-testing",questionId:"review",assessmentObjective:message,questionDescription:null,technologies:[]}});
    };
    expect(catalogue.install(extended).ok).toBe(true);
    expect(read("Fuzzing and crash triage").trace.included).toEqual([]);
    expect(catalogue.enable(extended).ok).toBe(true);
    for (const [question,file] of [["Fuzzing and crash triage", "fuzzing-crash-triage.md"], ["Static malware analysis", "malware-static-analysis.md"], ["Cloud IAM policy review", "cloud-identity-review.md"], ["Active Directory network segmentation", "network-directory-review.md"], ["Android manifest mobile application review", "mobile-artifact-review.md"]]) {
      const result=read(question!);
      expect(result.trace.included.map(reference=>reference.referenceId)).toEqual([`${extended}#${file}`]);
      expect(result.trace.units).toBeLessThan(800);
    }
    expect(read("What is the capital of Italy?").trace.included).toEqual([]);
  } finally { store.close(); }
});
