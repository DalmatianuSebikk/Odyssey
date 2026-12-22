/** Explicit local demo. Both listeners share a lifetime. Reads still require per-run opt-in. */
import { runCli } from "../src/cli/main.ts";
import { startFixtureMcpServer } from "../src/mcp/fixture.ts";

const fixture = startFixtureMcpServer({ port: 48123 });
try {
  const result = await runCli(["serve", ...process.argv.slice(2)]);
  process.exitCode = result.exitCode;
  if (result.exitCode !== 0) fixture.stop();
} catch (error) {
  fixture.stop();
  throw error;
}
