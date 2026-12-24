/** A tool inside the security worker image that a survey's script may call as a subprocess or import.
 * This list is the single source for three things: the image build (`scripts/security-worker/Dockerfile`
 * names the same sources; a test keeps them in step), the qualification probe that records which version is
 * really present, and the lines the model is shown with a field step that offers Python. */
export interface WorkerTool {
  /** Short name the model uses. */
  readonly id: string;
  /** Where the image gets it: `apt:<package>`, `pip:<requirement>` or a checksum-pinned download URL. */
  readonly source: string;
  /** Absolute path the qualification probe runs. */
  readonly executable: string;
  /** Arguments that print the version. */
  readonly versionArguments: readonly string[];
  /** Exactly one capture group around the version, searched in the probe's output. */
  readonly versionPattern: string;
  /** One sentence for the model. */
  readonly purpose: string;
  /** How the tool reaches the survey's targets: through the audited proxy, never directly. */
  readonly viaProxy: string;
  /** One sentence on what it cannot do inside this worker. */
  readonly notUsefulFor: string;
}

const PROXY = "http://odyssey-egress:3128";

export const WORKER_TOOLS: readonly WorkerTool[] = [
  {
    id: "curl",
    source: "apt:curl",
    executable: "/usr/bin/curl",
    versionArguments: ["--disable", "--version"],
    versionPattern: "^curl ([0-9][0-9.]*)",
    purpose: "single HTTP requests with exact control of method, headers and body",
    viaProxy: "uses HTTP_PROXY by default",
    notUsefulFor: "parsing responses or multi-step logic; use Python",
  },
  {
    id: "requests",
    source: "pip:requests",
    executable: "/usr/local/bin/python3",
    versionArguments: ["-I", "-c", "import importlib.metadata as m;print(m.version('requests'))"],
    versionPattern: "^([0-9][0-9.]*)$",
    purpose: "Python library for HTTP sessions, cookies, redirects and JSON",
    viaProxy: "uses HTTP_PROXY by default",
    notUsefulFor: "nothing here; prefer it to urllib",
  },
  {
    id: "beautifulsoup4",
    source: "pip:beautifulsoup4",
    executable: "/usr/local/bin/python3",
    versionArguments: ["-I", "-c", "import importlib.metadata as m;print(m.version('beautifulsoup4'))"],
    versionPattern: "^([0-9][0-9.]*)$",
    purpose: "Python library to search and walk HTML and XML",
    viaProxy: "makes no requests",
    notUsefulFor: "fetching pages; pair it with requests",
  },
  {
    id: "sqlmap",
    source: "pip:sqlmap==1.10.12",
    executable: "/usr/local/bin/sqlmap",
    versionArguments: ["--version"],
    versionPattern: "([0-9][0-9.]*)",
    purpose: "detects and exploits SQL injection in a URL, a form parameter or a saved request",
    viaProxy: `add --proxy ${PROXY} --delay=1`,
    notUsefulFor: "flaws that are not SQL injection; it is slow, so test one parameter with one technique per job",
  },
  {
    id: "ffuf",
    source: "https://github.com/ffuf/ffuf/releases/download/v2.1.0/ffuf_2.1.0_linux_${TARGETARCH}.tar.gz",
    executable: "/usr/local/bin/ffuf",
    versionArguments: ["-V"],
    versionPattern: "version:? ?([0-9][0-9.]*)",
    purpose: "fuzzes paths, parameters and values from a wordlist",
    viaProxy: "ignores HTTP_PROXY; add -x " + PROXY + " -rate 2",
    notUsefulFor: "origins outside the survey; long wordlists exceed the job time, so use short lists and -rate",
  },
  {
    id: "dirb",
    source: "apt:dirb",
    executable: "/usr/bin/dirb",
    versionArguments: [],
    versionPattern: "DIRB v([0-9][0-9.]*)",
    purpose: "finds existing paths with the wordlists in /usr/share/dirb/wordlists",
    viaProxy: `dirb <url> <wordlist> -p ${PROXY}/ -z 500`,
    notUsefulFor: "paths missing from its wordlists; it exploits nothing",
  },
  {
    id: "httpx",
    source: "https://github.com/projectdiscovery/httpx/releases/download/v1.13.1/httpx_1.13.1_linux_${TARGETARCH}.zip",
    executable: "/usr/local/bin/httpx",
    versionArguments: ["-version"],
    versionPattern: "v?([0-9]+\\.[0-9]+\\.[0-9]+)",
    purpose: "fast HTTP/HTTPS prober, status/title/tech fingerprinter and multi-endpoint checker",
    viaProxy: `add -http-proxy ${PROXY}`,
    notUsefulFor: "complex multi-step authenticated logic; use Python requests for stateful flows",
  },
  {
    id: "katana",
    source: "https://github.com/projectdiscovery/katana/releases/download/v1.9.0/katana_1.9.0_linux_${TARGETARCH}.zip",
    executable: "/usr/local/bin/katana",
    versionArguments: ["-version"],
    versionPattern: "v?([0-9]+\\.[0-9]+\\.[0-9]+)",
    purpose: "next-gen web crawler that extracts endpoints, forms and JS routes",
    viaProxy: `add -proxy ${PROXY}`,
    notUsefulFor: "headless browser rendering inside this slim container; run standard HTTP/JS crawl mode",
  },
  {
    id: "subfinder",
    source: "https://github.com/projectdiscovery/subfinder/releases/download/v2.17.0/subfinder_2.17.0_linux_${TARGETARCH}.zip",
    executable: "/usr/local/bin/subfinder",
    versionArguments: ["-version"],
    versionPattern: "v?([0-9]+\\.[0-9]+\\.[0-9]+)",
    purpose: "passive subdomain discovery from public certificate and DNS sources",
    viaProxy: "uses public passive sources (bridge mode only; blocked inside narrow target-egress proxy)",
    notUsefulFor: "loopback or single-host targets without a public domain",
  },
  {
    id: "nuclei",
    source: "https://github.com/projectdiscovery/nuclei/releases/download/v3.11.1/nuclei_3.11.1_linux_${TARGETARCH}.zip",
    executable: "/usr/local/bin/nuclei",
    versionArguments: ["-version"],
    versionPattern: "v?([0-9]+\\.[0-9]+\\.[0-9]+)",
    purpose: "template-based vulnerability, CVE and misconfiguration scanner",
    viaProxy: `add -proxy ${PROXY} -rl 5`,
    notUsefulFor: "novel business-logic bugs without templates; write custom templates in /tmp when needed",
  },
];

/** One prompt line per tool the qualification found in the pinned image. A missing tool is not mentioned. */
export function workerToolLines(versions: Readonly<Record<string, string | null | undefined>>): string[] {
  return WORKER_TOOLS.flatMap(tool => {
    const version = versions[tool.id];
    return typeof version === "string" && version.length > 0 && version.length <= 40 ?
      [`${tool.id} ${version}: ${tool.purpose}. Proxy: ${tool.viaProxy}. Not useful for: ${tool.notUsefulFor}.`] : [];
  });
}

/** Compact report of the same facts for the operator, not the model. */
export function workerToolSummary(versions: Readonly<Record<string, string | null | undefined>>): string {
  const present = WORKER_TOOLS.filter(tool => typeof versions[tool.id] === "string").map(tool => `${tool.id} ${versions[tool.id]}`);
  return present.length > 0 ? present.join(", ") : "no tools verified";
}
