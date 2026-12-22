/**
 * TEST SAFETY NET (preloaded by bunfig.toml for every `bun test` run).
 *
 * The ODYSSEY test suite must be fully offline. Any code path that falls
 * through to the real `fetch` fails loudly here instead of leaving the machine.
 * Tests inject a fake transport or a fake `fetchImpl`; live provider calls are
 * never part of the suite.
 */
const NETWORK_TRIPWIRE_MESSAGE =
  "NETWORK TRIPWIRE: the test suite attempted a real network call. Inject a fake transport or fetchImpl.";

globalThis.fetch = (async () => {
  throw new Error(NETWORK_TRIPWIRE_MESSAGE);
}) as typeof fetch;

export { NETWORK_TRIPWIRE_MESSAGE };
