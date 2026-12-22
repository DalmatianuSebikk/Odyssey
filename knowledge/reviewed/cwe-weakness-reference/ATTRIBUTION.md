# Attribution: CWE weakness reference (bounded extract)

- Source: Common Weakness Enumeration (CWE™), The MITRE Corporation — https://cwe.mitre.org/
- Dataset: CWE List version 5.0, Research Concepts view (CWE-1000), archive `https://cwe.mitre.org/data/csv/1000.csv.zip` (file `1000.csv`, 956 weaknesses)
- Archive SHA-256 (content pin; the URL serves the current list and is not version-pinned): `b3b8fc1bb6e2398ce4f1a7b0f5f74949f6cd568a26190d203e1103c3aafa6ff5`
- Licence: MITRE CWE Terms of Use, reproduced verbatim in `NOTICE.md` (recorded as `LicenseRef-MITRE-CWE-Terms-Of-Use`: the terms are not an SPDX-listed licence)
- Retrieved and rendered: 2026-12-15 with `bun run scripts/import-cwe-reference.ts --csv <699.csv> --archive-sha256 b3b8fc1bb6e2398ce4f1a7b0f5f74949f6cd568a26190d203e1103c3aafa6ff5 --list-version 5.0`
- Scope: 42 entries — 22 cited by the reviewed Odyssey knowledge (CWE-22, CWE-78, CWE-79, CWE-89, CWE-94, CWE-287, CWE-327, CWE-329, CWE-330, CWE-352, CWE-362, CWE-367, CWE-502, CWE-532, CWE-601, CWE-611, CWE-674, CWE-798, CWE-835, CWE-863, CWE-918, CWE-1336) and 20 direct parents (CWE-74, CWE-77, CWE-200, CWE-284, CWE-285, CWE-344, CWE-345, CWE-441, CWE-538, CWE-573, CWE-610, CWE-662, CWE-671, CWE-693, CWE-706, CWE-834, CWE-913, CWE-943, CWE-1204, CWE-1391).
- Changes to the source material: fields rendered as Markdown list items per entry; whitespace collapsed; the recurring SOAR detection boilerplate prefix dropped; mitigation descriptions longer than 700 characters and detection descriptions longer than 600 characters shortened at a sentence boundary and marked; the fields listed as omitted in the document preamble are not reproduced. No other wording was changed.
- Review (2026-12-15, odyssey-maintainer): the extract contains weakness definitions and defensive guidance (detection and mitigation) only; it carries no exploitation procedure. Imported as an optional weakness reference.
