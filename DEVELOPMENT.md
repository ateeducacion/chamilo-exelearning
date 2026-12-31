# Development

## Requirements

- Docker (Docker Desktop: give it at least 4 GB of RAM)
- PHP 8.3+ and Composer, for the unit tests and linters
- Node 22.18+ and npm, for Vitest, ESLint, Playwright and architecture checks
- [Bun](https://bun.sh), only to build the embedded editor

## Local environment

```bash
make up           # builds the image, installs Chamilo 3.0.2, enables the plugin, seeds demo data
```

The first run pulls the Chamilo image and takes about a minute after that. Then open
<http://localhost:8080>:

| User | Password | Role |
|---|---|---|
| `admin` | `admin-exelearning` | platform administrator |
| `teacher` | `teacher` | teacher of the *eXeLearning demo* course |
| `student` | `student` | student of that course |
| `outsider` | `outsider` | student, not enrolled (for denied-access checks) |

The course tool is at `/plugin/ExeLearning/start.php?cid=3`. These credentials are for local use only.

How it works:

- **Image:** `docker/Dockerfile` extends [`erseco/alpine-chamilo`](https://erseco.github.io/alpine-chamilo/) (Alpine, nginx,
  PHP 8.3, Chamilo from the stable release). Set `CHAMILO_VERSION` in `.env` to another published tag.
- **Unattended install:** done by the base image (`CHAMILO_AUTO_INSTALL=true`). Data lives in the `chamilo_state`,
  `chamilo_config`, `chamilo_var` and `db_data` volumes, so `make down && make up` keeps everything.
- **Every boot:** `docker/30-plugin-autoload.sh` runs `composer dump-autoload`, because plugin classes are in Chamilo's
  classmap. That is the only thing this image adds to the base, besides Composer itself.
- **Seed:** `make seed` (`scripts/seed.php`) installs and enables the plugin for the default access URL, creates the users and
  the course, adds the tool, and uploads `tests/fixtures/sample.elpx`.
- **Mount:** the repository is mounted at `public/plugin/ExeLearning`. `vendor/`, `node_modules/` and `exelearning/` are masked
  inside the container, so Chamilo's classmap never scans them.

Other targets: `make down`, `make logs`, `make shell`, `make clean` (drops the data volumes), `make destroy` (everything).
`make help` lists them all.

## Embedded editor

```bash
make build-editor      # use the same compatible editor revision as CI for this branch
```

`dist/static/` and the `exelearning/` checkout are gitignored and never edited by hand. Without `dist/static/` the plugin works in
player-only mode. Override the source with `EXELEARNING_EDITOR_REPO_URL`, `EXELEARNING_EDITOR_REF` and
`EXELEARNING_EDITOR_REF_TYPE` (`auto|branch|tag`) in `.env`.

## Checks

```bash
make install-deps        # composer + npm
make lint                # ECS with Chamilo's own ruleset (read-only) + ESLint; `make fix` applies fixes
make phpmd               # PHPMD 3; on a PHP 8.5 host it can exit 0 without reporting: trust CI (PHP 8.3)
make test                # PHPUnit unit suite (no Chamilo needed); FILTER=Name to narrow
make test-coverage       # with the MIN_COVERAGE ratchet (never lower it)
make test-js             # Vitest: editor, editor bridge and viewer
make test-js-coverage    # Vitest with a 90% line coverage gate
make architecture-check  # shared eXeLearning architecture record validator
make test-integration    # inside the container: install, course/session/user deletion; ARGS=--uninstall
make test-e2e            # Playwright against make up
make check-untranslated  # lang/*.php against lang/en_US.php
make package VERSION=4.0.6 && make check-package VERSION=4.0.6
```

The PHP unit coverage gate is 91% for `src/Service/`; Chamilo-dependent entry points,
entities and subscribers are exercised separately by integration/E2E tests and are not
included in that percentage. JavaScript line coverage covers all `resources/js/` files.
Both unit jobs publish coverage and JUnit results to Codecov. The Codecov patch target
is 90% for covered source. Upload failures do not replace the local coverage gates.

To enforce merge protection, require the CI jobs and Codecov coverage statuses in the
GitHub ruleset for `main`. Repository settings are not managed by the workflow.

## Releases

The isolated editor needs the capabilities checked by `resources/vendor/verify.mjs`. The old v4.0.6 release pin lacks them. Before publishing, select a release with a matching client and run `make package` and `make check-package`.

Plugin releases follow the bundled editor version, as in the other eXeLearning integrations: `v4.0.6` ships editor
`v4.0.6`. The source keeps `ExeLearningPlugin::VERSION = '0.0.0'`; `make package VERSION=X.Y.Z` stamps the version into
the packaged copy only, and `make check-package` verifies it.

- **New editor release:** `check-editor-releases.yml` runs daily. When `exelearning/exelearning` publishes a new tag, it
  builds the plugin with it, commits the new `.editor-version` and publishes the GitHub release `vX.Y.Z` with the ZIP and
  its SHA-256.
- **Plugin-only release:** push a tag (`git tag v4.0.6 && git push origin v4.0.6`), or run `release.yml` by hand with
  `release_tag`. Use `X.Y.Z-rc.N` for a pre-release. The editor comes from `.editor-version` unless the dispatch inputs
  override it.

## Layout

| Path | What |
|---|---|
| `plugin.php`, `install.php`, `uninstall.php` | Chamilo plugin entry points |
| `start.php` | Course tool: list, upload, rename, show/hide, delete |
| `view.php`, `content.php` | Viewer page and the token-gated content endpoint (`content.php/<id>/<hash>/<token>/<path>`) |
| `edit.php`, `editor.php`, `save.php` | Editor host page, editor iframe bootstrap, save endpoint |
| `download.php` | Original `.elpx` (editors; also what the editor opens) |
| `src/ExeLearningPlugin.php` | Plugin class: Chamilo glue only |
| `src/Service/` | Validation, storage, headers, tokens, permissions, editor bootstrap (unit-tested) |
| `src/Entity/`, `src/EventSubscriber/` | Doctrine entity; course/session cleanup subscriber (global namespace on purpose) |
| `resources/` | CSS and JS (viewer, editor bridge on both sides) |
| `lang/` | `en_US.php` (source), `es.php` |
| `tests/` | `Unit/`, `Integration/run.php`, `js/`, `e2e/`, `fixtures/` |
