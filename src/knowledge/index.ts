export {
  KNOWLEDGE_SELECTION_METHOD,
  isKnowledgeApplicable,
  selectApplicableKnowledgeReferences,
  type KnowledgeReferenceCandidate,
  type KnowledgeSelectionContext,
} from "./select.ts";
export {
  createCatalogueKnowledgeSource,
  type CatalogueKnowledgeSource,
  type CatalogueKnowledgeSourceOptions,
  type SkippedKnowledgeReference,
} from "./catalogue-source.ts";
export {
  createMcpInformationalSource,
  type InformationalRequest,
  type InformationalResponseOutcome,
  type InformationalResponseSource,
  type McpInformationalSourceOptions,
} from "./informational-source.ts";
export {
  indexMarkdownSections,
  renderSectionUnit,
  sectionHasBody,
  subdivideSection,
  type MarkdownDocumentIndex,
  type MarkdownSection,
  type SectionPart,
} from "./markdown-sections.ts";
export {
  KNOWLEDGE_SECTION_SCORING,
  KNOWLEDGE_SECTION_SELECTION_METHOD,
  extractQueryTerms,
  selectKnowledgeUnits,
  type KnowledgeQuery,
  type KnowledgeUnit,
  type KnowledgeUnitBudget,
  type KnowledgeUnitSelection,
  type SectionScore,
} from "./section-relevance.ts";
export {
  KNOWN_KNOWLEDGE_GAPS,
  KNOWLEDGE_COVERAGE_LIMITATIONS,
  KNOWLEDGE_COVERAGE_METHOD,
  KNOWLEDGE_COVERAGE_NOTE,
  buildKnowledgeCoverage,
  type KnowledgeCoverageOptions,
  type KnowledgeCoverageReport,
  type KnowledgeDuplicateSection,
  type KnowledgeGapCandidate,
  type KnowledgeReferenceCoverage,
  type KnowledgeTopicOverlap,
} from "./coverage.ts";
export {
  HISTORICAL_CONTEXT_LIMITATIONS,
  HISTORICAL_CONTEXT_METHOD,
  MAX_HISTORICAL_RECORDS,
  MAX_HISTORICAL_TEXT_CHARS,
  attributionLabel,
  buildHistoricalContext,
  type HistoricalContextSources,
} from "./historical-context.ts";
