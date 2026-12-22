# Contributing to Odyssey

Start with [the local demo](README.md#quick-start), [current status](docs/STATUS.md) and the [code map](docs/CODEMAP.md). Check [publication readiness](docs/reviews/publication-readiness.md) for open test cases.

## Prepare a change

- Use an isolated workspace with synthetic records. Keep customer data, credentials, signing keys, operator databases, model transcripts and browser session links outside the repository.
- Describe the behavior you expect and add a focused regression for the failure. For changes to review or recall, test both permitted use and withholding after a change of source.
- Show what an operator saw, what reached the model and which component authorized the action. Record limitations separately from measured results.
- Explain the origin, version, license and scope of any new dependency or knowledge source. Keep third-party notices intact.

## Run the offline checks

From the repository root on a POSIX host with Bun 1.4.4 and Python 3.10+ with SQLite, run

```sh
bun --no-env-file check
bun --no-env-file test
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
bun --no-env-file run verify:offline-control
git diff --check
```

For release changes, choose a new output directory outside the checkout and run `python3 -B scripts/verify-release.py --out "$NEW_RELEASE"`. The [review record](docs/BENCHMARKS.md#publication-review) lists additional CLI and browser checks.

## Release updates

Use the [post-MVP roadmap](docs/ROADMAP.md#after-v01) and [changelog](CHANGELOG.md) to identify the intended update. Update the product version in `package.json` and `src/extensions/verify.ts` together. The CLI test and release verifier require package, runtime and compiled release manifest versions to agree. Keep the extension interface, domain and SQLite migration versions independent. Preserve the existing release archive and backup the operator runtime before qualifying an upgrade.

Prepare a clean reviewed source revision. Run the required offline suite, the affected capability and token/quality comparisons, and `scripts/verify-release.py` from the exact candidate. Inspect the resulting manifest and verify the installed version, upgrade and restore into a disposable runtime. Record the limitations and confirmed results before assigning the next local release tag. Publisher signatures, distribution serials and deployment approvals follow [installation and recovery](docs/INSTALL.md).

## Share a review

Include a short change summary, affected workflows, exact checks run, unresolved risks and any migration or recovery steps. Inspect the complete staged file list, including newly added source files. Keep private reports out of public issues. Follow [the security reporting policy](SECURITY.md) before sharing sensitive details.
