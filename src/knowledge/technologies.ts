/**
 * Evidence technology tokens derived from committed artifacts (M3.2B-3): the media type when it
 * names a language, else the file extension of the source path. They feed the deterministic
 * technology term of the section ranking; they are metadata about the artifact, never evidence.
 */
const EVIDENCE_TECHNOLOGY_BY_MEDIA_TYPE: Readonly<Record<string, string>> = {
  "text/x-python": "python",
  "text/python": "python",
  "text/javascript": "javascript",
  "application/javascript": "javascript",
  "text/typescript": "typescript",
  "application/typescript": "typescript",
  "text/x-go": "go",
  "text/x-java": "java",
  "text/x-ruby": "ruby",
  "application/x-httpd-php": "php",
  "text/x-rust": "rust",
  "text/x-shellscript": "shell",
  "application/json": "json",
  "application/yaml": "yaml",
  "text/yaml": "yaml",
  "text/html": "html",
  "text/css": "css",
  "application/sql": "sql",
  "text/markdown": "markdown",
};

const EVIDENCE_TECHNOLOGY_BY_EXTENSION: Readonly<Record<string, string>> = {
  py: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  go: "go",
  java: "java",
  rb: "ruby",
  php: "php",
  rs: "rust",
  sh: "shell",
  bash: "shell",
  json: "json",
  yml: "yaml",
  yaml: "yaml",
  html: "html",
  css: "css",
  sql: "sql",
  md: "markdown",
};

/**
 * Technology context derived from admitted evidence (M3.2B-3): lower-case language or
 * format tokens taken from the media type, falling back to the source path extension.
 * Purely a relevance hint for reference selection; it never becomes a claim about the
 * assessed system.
 */
export function artifactTechnologies(evidence: readonly {mediaType: string; sourcePath: string | null}[]): string[] {
  const found = new Set<string>();
  for (const record of evidence) {
    const fromMediaType = EVIDENCE_TECHNOLOGY_BY_MEDIA_TYPE[record.mediaType.toLowerCase()];
    if (fromMediaType !== undefined) {
      found.add(fromMediaType);
      continue;
    }
    const sourcePath = record.sourcePath;
    if (sourcePath === null) continue;
    const match = /\.([A-Za-z0-9]+)$/.exec(sourcePath);
    const extension = match?.[1] ?? "";
    const fromExtension = EVIDENCE_TECHNOLOGY_BY_EXTENSION[extension.toLowerCase()];
    if (fromExtension !== undefined) found.add(fromExtension);
  }
  return [...found].sort();
}
