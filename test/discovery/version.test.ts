import { describe, expect, test } from "bun:test";
import {
  CVE_VERSION_SEMANTICS_ID,
  compareSemVerM0,
  evaluateSemVerComparator,
  evaluateSemVerRange,
  parseSemVerM0,
} from "../../src/discovery/cve-applicability/index.ts";

describe("semver-m0-v1 parser and comparator", () => {
  test("parses strict SemVer core and standard prereleases", () => {
    const clean = parseSemVerM0("1.10.0");
    expect(clean.ok).toBe(true);
    if (clean.ok) {
      expect(clean.version).toEqual({
        raw: "1.10.0",
        major: 1,
        minor: 10,
        patch: 0,
        prerelease: [],
      });
    }

    const pre = parseSemVerM0("2.0.0-alpha.1.beta");
    expect(pre.ok).toBe(true);
    if (pre.ok) {
      expect(pre.version).toEqual({
        raw: "2.0.0-alpha.1.beta",
        major: 2,
        minor: 0,
        patch: 0,
        prerelease: ["alpha", 1, "beta"],
      });
    }
  });

  test("rejects build metadata, distro/backport tokens, leading zeros, and non-SemVer syntax", () => {
    const rejected = [
      "1.4.2+deb11u2",
      "1.4.2+build.1",
      "1.4.2-ubuntu1",
      "1.4.2-debian.1",
      "1.4.2-deb11",
      "1.4.2-rhel8",
      "1.4.2-el9",
      "1.4.2-backport.1",
      "1.4.2-patch1",
      "1.4.2-custom",
      "1.4.2-unknown",
      "v1.4.2",
      "1.4",
      "01.4.2",
      "1.4.2-01",
      "1.4.2-",
      "1.4.2-alpha..1",
      "",
    ];
    for (const raw of rejected) {
      const parsed = parseSemVerM0(raw);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.code).toBe("unknown-version-semantics");
    }
  });

  test("rejects numeric prerelease identifiers that cannot be compared exactly", () => {
    expect(parseSemVerM0("1.0.0-9007199254740991").ok).toBe(true);
    expect(parseSemVerM0("1.0.0-9007199254740993").ok).toBe(false);
    expect(evaluateSemVerRange("1.0.0-9007199254740993", "semver-m0-v1", {versionSemantics:"semver-m0-v1",comparators:[{op:"<",version:"1.0.0"}]}).status).toBe("unknown");
  });

  test("orders numerically rather than lexically (1.10.0 > 1.2.0) and follows SemVer 2.0.0 §11", () => {
    const ordered = [
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-alpha.beta",
      "1.0.0-beta",
      "1.0.0-beta.2",
      "1.0.0-beta.11",
      "1.0.0-rc.1",
      "1.0.0",
      "1.2.0",
      "1.10.0",
      "2.0.0",
    ];
    for (let i = 0; i < ordered.length - 1; i++) {
      const a = parseSemVerM0(ordered[i]!);
      const b = parseSemVerM0(ordered[i + 1]!);
      expect(a.ok && b.ok).toBe(true);
      if (a.ok && b.ok) {
        expect(compareSemVerM0(a.version, b.version)).toBe(-1);
        expect(compareSemVerM0(b.version, a.version)).toBe(1);
        expect(compareSemVerM0(a.version, a.version)).toBe(0);
      }
    }
  });

  test("evaluates individual comparators accurately", () => {
    const v = parseSemVerM0("1.10.0");
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(evaluateSemVerComparator(v.version, { op: "<", version: "1.2.0" })).toEqual({
      ok: true,
      satisfied: false,
    });
    expect(evaluateSemVerComparator(v.version, { op: ">", version: "1.2.0" })).toEqual({
      ok: true,
      satisfied: true,
    });
    expect(evaluateSemVerComparator(v.version, { op: "=", version: "1.10.0" })).toEqual({
      ok: true,
      satisfied: true,
    });
    expect(evaluateSemVerComparator(v.version, { op: "<=", version: "1.10.0" })).toEqual({
      ok: true,
      satisfied: true,
    });
    expect(evaluateSemVerComparator(v.version, { op: ">=", version: "1.10.1" })).toEqual({
      ok: true,
      satisfied: false,
    });
  });

  test("evaluates ranges with excluded -> fixed -> comparators precedence and unknown handling", () => {
    const excluded = evaluateSemVerRange("1.4.2", CVE_VERSION_SEMANTICS_ID, {
      versionSemantics: CVE_VERSION_SEMANTICS_ID,
      comparators: [
        { op: ">=", version: "1.0.0" },
        { op: "<", version: "1.5.0" },
      ],
      fixedVersions: ["1.5.0"],
      excludedVersions: ["1.4.2"],
    });
    expect(excluded.status).toBe("unaffected");
    if (excluded.status === "unaffected") {
      expect(excluded.matchKind).toBe("excluded-version");
      expect(excluded.matchedListIndex).toBe(0);
    }

    const fixed = evaluateSemVerRange("1.5.0", CVE_VERSION_SEMANTICS_ID, {
      versionSemantics: CVE_VERSION_SEMANTICS_ID,
      comparators: [{ op: "<=", version: "1.5.0" }],
      fixedVersions: ["1.5.0"],
    });
    expect(fixed.status).toBe("unaffected");
    if (fixed.status === "unaffected") {
      expect(fixed.matchKind).toBe("fixed-version");
      expect(fixed.matchedListIndex).toBe(0);
    }

    const outside = evaluateSemVerRange("1.10.0", CVE_VERSION_SEMANTICS_ID, {
      versionSemantics: CVE_VERSION_SEMANTICS_ID,
      comparators: [{ op: "<", version: "1.2.0" }],
    });
    expect(outside.status).toBe("unaffected");
    if (outside.status === "unaffected") {
      expect(outside.matchKind).toBe("outside-range");
      expect(outside.matchedListIndex).toBeUndefined();
    }

    const affected = evaluateSemVerRange("1.4.2", CVE_VERSION_SEMANTICS_ID, {
      versionSemantics: CVE_VERSION_SEMANTICS_ID,
      comparators: [
        { op: ">=", version: "1.0.0" },
        { op: "<", version: "1.5.0" },
      ],
    });
    expect(affected.status).toBe("affected");

    const badSemantics = evaluateSemVerRange("1.4.2", "debian-dpkg-1.0", {
      versionSemantics: CVE_VERSION_SEMANTICS_ID,
      comparators: [{ op: "<", version: "1.5.0" }],
    });
    expect(badSemantics.status).toBe("unknown");
    if (badSemantics.status === "unknown") {
      expect(badSemantics.code).toBe("unsupported-version-semantics");
    }

    const emptyRange = evaluateSemVerRange("1.4.2", CVE_VERSION_SEMANTICS_ID, {
      versionSemantics: CVE_VERSION_SEMANTICS_ID,
      comparators: [],
    });
    expect(emptyRange.status).toBe("unknown");
    if (emptyRange.status === "unknown") expect(emptyRange.code).toBe("empty-range");
  });
});
