import type { FixturePin } from "../contracts/engagement.ts";
import { ENGAGEMENT_LAB_FIXTURES } from "../discovery/engagement-laboratory.ts";

/** Only explicitly registered immutable fixture content is available. */
export function resolveLabFixture(pin: FixturePin) {
  const fixture = ENGAGEMENT_LAB_FIXTURES.find(item => item.fixtureId === pin.fixtureId && item.contentHash === pin.contentHash);
  if (!fixture) throw new Error("Unknown or changed laboratory fixture.");
  return fixture;
}
