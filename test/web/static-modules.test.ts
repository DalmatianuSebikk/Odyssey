/**
 * M3.2B-3: every ES module imported by the shipped workstation assets must be
 * served by the static asset allow-list. A module that the server does not ship
 * fails the whole module graph in the browser and leaves the shell at
 * "Connecting…"; static syntax checks cannot see that, so this test does.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadStaticAssets } from "../../src/web/server.ts";

const STATIC_DIR = resolve("src/web/static");

function staticModuleFiles(): string[] {
  return readdirSync(STATIC_DIR).filter((file) => file.endsWith(".js"));
}

function importedPaths(source: string): string[] {
  const paths = new Set<string>();
  for (const match of source.matchAll(/\bfrom\s+["'](\.\/[^"']+|\/[^"']+)["']/g)) paths.add(match[1] ?? "");
  for (const match of source.matchAll(/\bimport\(\s*["'](\.\/[^"']+|\/[^"']+|["'][^"']+\.js)["']/g)) paths.add(match[1] ?? "");
  return [...paths].filter((path) => path !== "");
}

describe("workstation static modules (M3.2B-3)", () => {
  test("every module imported by a shipped asset is itself served", () => {
    const assets = loadStaticAssets(STATIC_DIR);
    const missing: string[] = [];
    for (const file of staticModuleFiles()) {
      const source = readFileSync(resolve(STATIC_DIR, file), "utf8");
      for (const specifier of importedPaths(source)) {
        const assetPath = specifier.startsWith("./") ? `/${specifier.slice(2)}` : specifier;
        if (!assetPath.endsWith(".js")) continue;
        if (assets[assetPath] === undefined) missing.push(`${file} -> ${specifier}`);
      }
    }
    expect(missing).toEqual([]);
    expect(Object.keys(assets).filter((path) => path.endsWith(".js")).sort()).toContain("/evaluation.js");
  });

  test("the Evaluation workspace module ships behind the same boundary", async () => {
    const assets = loadStaticAssets(STATIC_DIR);
    const module = assets["/evaluation.js"];
    expect(module).toBeDefined();
    expect(module?.contentType).toContain("text/javascript");
    expect(module?.body).toContain("renderEvaluation");
    const cognition = readFileSync(resolve(STATIC_DIR, "cognition.js"), "utf8");
    expect(cognition).toContain('"/evaluation.js"');
    // The view builds DOM nodes only: no HTML injection, no browser storage, no remote origins.
    expect(/innerHTML|outerHTML|document\.write|\beval\(|localStorage|sessionStorage/.test(module?.body ?? "innerHTML")).toBe(false);
    expect(/https?:\/\//.test(module?.body ?? "http://")).toBe(false);
    // A metric with a zero denominator is spelled out; the word `undefined` alone would be
    // indistinguishable from a leaked JavaScript value.
    expect(/undefined \(/.test(module?.body ?? "undefined (missing module)")).toBe(false);
    expect(module?.body).toContain("not defined (");
  });
});
