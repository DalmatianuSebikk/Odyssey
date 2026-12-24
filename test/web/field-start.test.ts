import { expect, test } from "bun:test";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createWebHandler, type WebDeps, type WebRequest } from "../../src/web/api.ts";

const HOST = "127.0.0.1:4318";
const TOKEN = "session-token";

function setup(startField?: (input: unknown) => Promise<unknown>, busy = false) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const deps: WebDeps = {
    store, registry: createDefaultDomainRegistry(), allowedFixtureRoots: [], sessionToken: TOKEN, port: 4318,
    openMission: () => { throw new Error("No mission runtime is used by the start route"); },
    planFixtureDir: () => ({ ok: false, error: "Not used" }),
    settingsStore: { load: () => ({ limits: null, defaultSal: false }), save: () => {} }, staticFiles: {},
    ...(startField ? { engagementDesk: { startField } as unknown as NonNullable<WebDeps["engagementDesk"]> } : {}),
    ...(busy ? { workflowDesk: { busy: true } as unknown as NonNullable<WebDeps["workflowDesk"]> } : {}),
  };
  const handle = createWebHandler(deps);
  const post = (body: string, overrides: Partial<WebRequest> = {}) => handle({ method: "POST", path: "/api/field/start", query: {}, body,
    headers: { host: HOST, "x-odyssey-session": TOKEN, origin: `http://${HOST}`, "content-type": "application/json" }, ...overrides });
  const send = (value: unknown, overrides: Partial<WebRequest> = {}) => post(JSON.stringify(value), overrides);
  return { store, post, send };
}

test("one request starts the survey from the origin alone", async () => {
  const inputs: unknown[] = [];
  const { send, store } = setup(async input => { inputs.push(input); return { missionId: "field-1", engagementId: "field" }; });
  try {
    // A single pasted origin, a comma separated line and a list all name the scope; the widest depth is the default.
    let response = await send({ origins: "http://127.0.0.1:3000" });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, result: { missionId: "field-1", engagementId: "field" } });
    response = await send({ origins: ["https://a.example", "https://b.example"], depth: "read-only" });
    expect(response.status).toBe(200);
    response = await send({ origins: "https://a.example, https://b.example", depth: "active" });
    expect(response.status).toBe(200);
    expect(inputs).toEqual([
      { origins: ["http://127.0.0.1:3000"], depth: "full" },
      { origins: ["https://a.example", "https://b.example"], depth: "read-only" },
      { origins: ["https://a.example, https://b.example"], depth: "active" },
    ]);
  } finally { store.close(); }
});

test("the start route accepts the origin and the depth and nothing else", async () => {
  const inputs: unknown[] = [];
  const { post, send, store } = setup(async input => { inputs.push(input); return {}; });
  try {
    const cases: readonly [Promise<{ status: number; body: string }>, number, string][] = [
      [post("{}", { headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/json" } }), 403, "session"],
      [send({ origins: "http://127.0.0.1:3000" }, { headers: { host: HOST, "x-odyssey-session": TOKEN, origin: "http://evil.example", "content-type": "application/json" } }), 403, "cross-origin-denied"],
      [post(JSON.stringify({ origins: "http://127.0.0.1:3000" }), { method: "GET" }), 405, "method-not-allowed"],
      [post(JSON.stringify({ origins: "http://127.0.0.1:3000" }), { query: { depth: "full" } }), 400, "Send the origins and depth in the request body"],
      [post("origins=http://127.0.0.1:3000", { headers: { host: HOST, "x-odyssey-session": TOKEN, origin: `http://${HOST}`, "content-type": "text/plain" } }), 403, "json-required"],
      [post("not json"), 400, "Invalid field survey request"],
      // No authorization text, confirmation or scope flag exists on this route: the origin is the authorization.
      [send({ origins: "http://127.0.0.1:3000", authorization: "Written authorization" }), 400, "Send the origins to survey and an optional depth"],
      [send({ origins: "http://127.0.0.1:3000", confirmLive: true }), 400, "Send the origins to survey and an optional depth"],
      [send({ origins: "http://127.0.0.1:3000", allowPrivateAddresses: true }), 400, "Send the origins to survey and an optional depth"],
      [send({}), 400, "Name one to four origins to survey"],
      [send({ origins: [] }), 400, "Name one to four origins to survey"],
      [send({ origins: ["https://a.example", "https://b.example", "https://c.example", "https://d.example", "https://e.example"] }), 400, "Name one to four origins to survey"],
      [send({ origins: [1] }), 400, "Name one to four origins to survey"],
      [send({ origins: "http://127.0.0.1:3000", depth: "wider" }), 400, "Choose a read-only, active or full survey depth"],
    ];
    for (const [pending, status, code] of cases) {
      const response = await pending;
      expect(response.status).toBe(status);
      expect(JSON.parse(response.body).ok).toBe(false);
      expect(response.body).toContain(code);
    }
    expect(inputs).toEqual([]);
  } finally { store.close(); }
});

test("a survey that cannot start reports why, and nothing starts while the workstation is busy", async () => {
  const inputs: unknown[] = [];
  const failing = setup(async () => { throw new Error("The configured HAL provider is unavailable for this field mission."); });
  let response = await failing.send({ origins: "http://127.0.0.1:3000" });
  expect(response.status).toBe(409);
  expect(JSON.parse(response.body)).toMatchObject({ ok: false, code: "field-start-failed", error: "The configured HAL provider is unavailable for this field mission." });
  failing.store.close();

  const busy = setup(async input => { inputs.push(input); return {}; }, true);
  response = await busy.send({ origins: "http://127.0.0.1:3000" });
  expect(response.status).toBe(409);
  expect(JSON.parse(response.body).code).toBe("generating");
  expect(inputs).toEqual([]);
  busy.store.close();

  const absent = setup();
  response = await absent.send({ origins: "http://127.0.0.1:3000" });
  expect(response.status).toBe(503);
  expect(JSON.parse(response.body).code).toBe("field-unavailable");
  absent.store.close();
});
