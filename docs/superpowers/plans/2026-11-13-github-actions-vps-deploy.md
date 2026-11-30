---
artifact: plan
status: approved
spec: ../specs/2026-11-13-github-actions-vps-deploy-design.md
spec_sha256: 666c64f0602fb3c3c28bf8039000a255eb3110cf2882109bea42416159169818
repository_baseline: 76e5cdbd574a4c7d238803b826ef29e26bc977c8
origin_main_snapshot: 70e1608
intent_sha256: not applicable
approval_evidence: User approved the plan and selected subagent-driven execution on 2026-11-13.
---

# GitHub Actions CI/CD for Anixio Implementation Plan

> **For agentic workers:** Use `superpowers:executing-plans` for native execution, or `superpowers:subagent-driven-development` for subagent execution. Use checkbox syntax to track each step.

**Goal:** Validate pull requests, deploy successful `main` updates to the existing VPS service, and remove active Vercel integration.

**Architecture:** First integrate the local application state with remote `main`. Then add CI, a restricted VPS deployment helper, and a serialized deployment job. Remove the Vercel adapter without changing the normal server, Compose file, or Caddy.

**Tech Stack:** GitHub Actions, Node.js 22, TypeScript, `node:test`, `tsx`, Docker, Docker Compose, Bash, and OpenSSH.

**Spec:** `docs/superpowers/specs/2026-11-13-github-actions-vps-deploy-design.md`

## Global Constraints

- Preserve local commits `bd3d789` and `2cb725e`, the Nuvio source changes and tests, and the remote bounded stream changes.
- Keep IMDb-linked catalog previews and the corrected `stremioAddonsConfig` object shape.
- Use Node.js 22. Add no runtime dependency.
- Keep deployment private key material out of Git and out of pull-request jobs.
- Use `anixio-deploy` and secret `DEPLOY_SSH_KEY`. Do not use the root key in GitHub Actions.
- Allow the deploy account to invoke only the root-owned deployment helper through narrow `sudo`. Do not grant general Docker access.
- Verify the VPS SSH host key. Do not disable SSH host-key checks.
- Keep `/opt/anixio/compose.yaml` and Caddy unchanged. Recreate only service `anixio`.
- Preserve the previous image and restore it after a deployment or manifest-check failure.
- Edit source files, then run `npm run build`. Keep generated `dist/` current.
- Do not modify historical planning records or unrelated untracked files.

## Review Focus

- Stream lookup must keep the 8-worker limit, 8-second step timeout, 20-second response deadline, and 50-stream cap. Task 1 tests concurrency and the cap through the addon interface.
- Provider IDs, IMDb IDs, Anixart IDs, and episode suffixes must survive source integration. Task 1 runs the existing stream and resolver tests.
- Catalog previews must retain IMDb links and the manifest must retain the signed configuration object. Task 1 tests both public outputs.
- A failed image load or service recreation must restore the prior image and only recreate `anixio`. Task 3 tests the helper with fake Docker commands.
- An invalid manifest must trigger rollback, while pull requests must not access deployment secrets. Task 4 tests rollback; Tasks 2 and 4 verify workflow triggers.

## Repository Findings

- Baseline commit: `76e5cdbd574a4c7d238803b826ef29e26bc977c8` on local `main`.
- At planning time, `origin/main` was `70e1608`; local `main` was eight commits ahead and three commits behind.
- The working tree has modified `src/addon.ts`, `src/resolve.ts`, `dist/addon.js`, `dist/resolve.js`, and the approved specification.
- Untracked paths include `.cortexkit/`, `AGENTS.md`, `docs/superpowers/specs/plan.md`, and `test/`. Preserve unrelated paths. Stage only named implementation files.
- The target plan path did not exist. No GitHub Actions workflow exists.
- Existing tests run with `node --import tsx --test test/*.test.ts`. `npm run build` runs `tsc`. `docker build` is available. No test, lint, or typecheck script exists.
- Prior tests and a build passed before remote stream integration. Planning did not rerun them. No baseline failure is known.
- A previous Docker build reported nine dependency audit findings, including one critical finding. Do not update dependencies in this scope.
- `/usr/bin/gh` is absent. A repository administrator may need to add `DEPLOY_SSH_KEY` in GitHub Settings and create or merge the pull request through GitHub's web interface.
- The local `AGENTS.md` is untracked. Update its stale Vercel notes, but do not add the whole file to Git without approval.

## Task 1: Integrate and Verify Application Histories

**Entry point:** `src/stream.ts:streamHandler`

**Files:**
- Modify: `src/addon.ts`, `src/catalog.ts`, `src/imdb.ts`, `src/meta.ts`, `src/resolve.ts`, `src/stream.ts`, and `src/utils.ts` as required by the merge.
- Modify: matching generated files under `dist/` through `npm run build`.
- Create: `test/stream-bounds.test.ts` and `test/catalog.test.ts`.
- Modify: `test/manifest.test.ts`.
- Preserve: existing tests under `test/`.

**Interfaces:**
- Consumes: `addonInterface.get("stream", "series", id)` and `toCatalogMetas(releases)`.
- Produces: no new public TypeScript interface. Preserve current addon contracts.

**Requirements:** FR-1, NFR-3; spec sections “Approved design”, “Acceptance criteria”.

**Depends on:** none.

- [ ] Create branch `ci-cd/vps-deploy`. Stage only approved Nuvio source, generated output, and existing `test/` files. Commit these changes.
- [ ] Add `test/stream-bounds.test.ts` with delayed fetch fixtures for 12 dubbers and 60 unique streams. Assert peak concurrency is 2–8 and the result has at most 50 streams.
- [ ] Run `node --import tsx --test test/stream-bounds.test.ts` before merging remote code. Expected: FAIL because local source lookups run sequentially.
- [ ] Extend `test/manifest.test.ts` to check `stremioAddonsConfig.issuer` and a non-empty signature.
- [ ] Add `test/catalog.test.ts` for `toCatalogMetas(releases: AnixartRelease[]): Promise<MetaPreview[]>`. Assert Toradora uses `tt1279024`; uncertain matches retain `anixart:<id>`.
- [ ] Fetch `origin`, then merge the fetched `origin/main`. Resolve conflicts without losing either named local commit or approved application behavior.
- [ ] Run `node --import tsx --test test/stream-bounds.test.ts test/catalog.test.ts test/manifest.test.ts`. Expected: PASS for concurrency, catalog links, fallback IDs, and manifest shape.
- [ ] Run `node --import tsx --test test/*.test.ts`. Expected: all resolver and stream tests pass.
- [ ] Run `npm run build`. If the build updates `dist/`, include those generated files in the integration commit.
- [ ] Run `docker build -t anixio:ci .`. Expected: the production Docker image builds successfully.
- [ ] Verify fetched `origin/main`, `bd3d789`, and `2cb725e` are ancestors of the branch.
- [ ] Inspect `src/stream.ts` and `src/utils.ts`. Confirm the 8-second step timeout, 20-second response deadline, concurrency eight, and 50-stream cap remain.
- [ ] Commit integrated source, tests, and generated output with a focused message. Then run `npm run build` and `git diff --exit-code -- dist`; expect success.

**TDD note:** The new concurrency test must fail against the sequential local implementation. Existing catalog and manifest behavior already exists locally; their tests guard it during conflict resolution.

## Task 2: Add Pull Request Validation

**Entry point:** `.github/workflows/ci.yml`

**Files:**
- Create: `.github/workflows/ci.yml`.

**Interfaces:**
- Consumes: repository source, lockfile, tests, Dockerfile, and generated `dist/`.
- Produces: a validation job for pull requests and `main` pushes.

**Requirements:** FR-2, NFR-1, NFR-3, NFR-4; spec sections “Approved design” and “Acceptance criteria”.

**Depends on:** Task 1.

- [ ] Add workflow triggers for pull requests targeting `main` and pushes to `main`. Grant only read access to repository contents.
- [ ] Run Node.js 22, `npm ci`, `node --import tsx --test test/*.test.ts`, and `npm run build`.
- [ ] After the build, run `git diff --exit-code -- dist` to fail when generated output is stale.
- [ ] Run `docker build -t anixio:ci .` in the validation job.
- [ ] Keep deployment secrets and deployment commands out of the validation job.
- [ ] Run `git diff --check`. Push the branch and inspect a pull request run. Expected: each required check is visible and passes; the validation job has no deployment secret access.
- [ ] Commit the workflow with a focused message.

**TDD note:** GitHub workflow YAML has no local runner or configured workflow linter in this repository. Verify it with a real pull request run. Do not claim this check passed before GitHub runs it.

## Task 3: Build and Provision the Restricted VPS Helper

**Entry point:** `.github/deploy-vps.sh`

**Files:**
- Create: `.github/deploy-vps.sh`.
- Create: `test/deploy-helper.test.ts`.
- Modify: `docs/superpowers/specs/2026-11-13-github-actions-vps-deploy-design.md` to commit its approved security clarification.

**Interfaces:**
- Consumes: `deploy` with a Docker image archive on standard input, or `rollback` with no archive.
- Produces: a root-owned helper installed as `/usr/local/sbin/anixio-deploy` on the VPS.

**Requirements:** FR-3, FR-4, FR-6, NFR-1, NFR-2, NFR-3, NFR-4; spec sections “Approved design” and “Non-functional requirements”.

**Depends on:** Task 1.

- [ ] Add helper tests that run the script with a fake `docker` executable. Assert `deploy` loads the image, preserves the previous active image, and runs `docker compose -f /opt/anixio/compose.yaml up -d --no-deps anixio`.
- [ ] Add failure tests. Simulate a failed image load and failed service recreation. Assert the old image remains or is restored, and the helper reports failure.
- [ ] Add a rollback test. Assert it restores the previous image and recreates only `anixio`.
- [ ] Run `node --import tsx --test test/deploy-helper.test.ts`. Expected before implementation: FAIL because the helper does not exist.
- [ ] Accept only `deploy` and `rollback`. Read an image archive only for `deploy`; reject every other argument before calling Docker.
- [ ] Keep the current service running while the archive transfers and loads. Restore the old image if Compose cannot recreate the service.
- [ ] Run the helper tests again. Expected: PASS. Run the full test suite and `npm run build`.
- [ ] Use existing root SSH access for one-time provisioning and read-only production checks only. Install the helper as root-owned. Do not add the account to the Docker group.
- [ ] Restrict the key to the helper. Deny shell, PTY, and forwarding access for this key.
- [ ] Generate a separate deployment key. Ask a repository administrator to add its private half as the `DEPLOY_SSH_KEY` Actions secret. Never place it in the repository.
- [ ] Verify the account is not in the Docker group and `sudo -l -U anixio-deploy` grants only the helper operations. Test an invalid SSH operation; expected: rejection without Docker or Compose changes.
- [ ] Commit the helper, tests, and approved security clarification with a focused message. Do not commit private keys or server credentials.

**TDD:** RED covers image loading, service recreation, and rollback through observable Docker calls. GREEN adds the minimum helper behavior. REFACTOR may improve shell clarity without widening permissions.

## Task 4: Add the Serialized Main-Branch Deployment

**Entry point:** `.github/deploy-production.sh`

**Files:**
- Create: `.github/deploy-production.sh`.
- Create: `test/deploy-production.test.ts`.
- Modify: `.github/workflows/ci.yml`.

**Interfaces:**
- Consumes: a built image tagged `anixio:stremio-config-object`, the SSH identity, and the restricted remote helper.
- Produces: a successful deployment or a non-zero result after rollback.

**Requirements:** FR-3, FR-4, FR-6, NFR-1, NFR-2, NFR-3, NFR-4; spec sections “Approved design”, “Non-functional requirements”, and “Acceptance criteria”.

**Depends on:** Tasks 2 and 3.

- [ ] Add a test for a valid manifest. Stub Docker, SSH, and HTTP commands. Assert the script sends the image, checks the production manifest, and does not request rollback.
- [ ] Add a test for an HTTP failure, invalid JSON, or a missing required prefix. Assert the script invokes remote rollback and exits non-zero.
- [ ] Inspect the workflow in `test/deploy-production.test.ts`. Assert deployment needs validation and runs only on `main` pushes.
- [ ] Assert the workflow serializes deployment, sets `cancel-in-progress: false`, and uses `DEPLOY_SSH_KEY` only in that job.
- [ ] Run `node --import tsx --test test/deploy-production.test.ts`. Expected before implementation: FAIL because the deployment script does not exist.
- [ ] Implement `.github/deploy-production.sh`. Build on the runner, stream the image archive to the helper, and check the production manifest.
- [ ] Require HTTP success and prefixes `anixart`, `tt`, `mal`, `anilist`, and `kitsu`. Invoke remote rollback if the post-deployment check fails.
- [ ] Add a deploy job that needs validation and runs only for pushes to `main`. Use Node.js 22 and secret `DEPLOY_SSH_KEY` only in this job.
- [ ] Pin and verify the VPS host key. Do not disable SSH host-key checks.
- [ ] Serialize production deploys with a fixed concurrency group and `cancel-in-progress: false`.
- [ ] Run `node --import tsx --test test/deploy-production.test.ts` and the full test suite. Expected: both success and rollback cases pass.
- [ ] Push a pull request. Expected: deployment is skipped and no deployment secret is exposed. After merge, verify the `main` deployment job runs and reports its manifest result.
- [ ] Commit the deployment script, tests, and workflow update with a focused message.

**TDD:** The tests use fake commands and assert observable call order, rollback, and exit status. Do not test private shell functions.

## Task 5: Remove Active Vercel Integration

**Entry point:** `vercel.json`

**Files:**
- Delete: `vercel.json` and `serverless.js`.
- Modify: `README.md`, `.gitignore`, and local untracked `AGENTS.md`.

**Interfaces:**
- Consumes: the existing Docker deployment instructions and `src/server.ts` routes.
- Produces: no active Vercel adapter, configuration, ignore rule, or deployment instructions.

**Requirements:** FR-5, FR-6; spec sections “Approved design”, “Acceptance criteria”, and “Constraints and known repository facts”.

**Depends on:** Task 2.

- [ ] Delete `vercel.json` and `serverless.js`.
- [ ] Remove the Vercel section from `README.md` and the `.vercel` entry from `.gitignore`.
- [ ] Remove stale `serverless.js` and Vercel deployment references from local `AGENTS.md`. Keep the file untracked; do not stage its other local instructions.
- [ ] Confirm `src/server.ts` still owns the `/play` and `/seg` routes. Do not change the server or proxy configuration.
- [ ] Run `npm run build`, `git diff --check`, `test ! -e vercel.json`, and `test ! -e serverless.js`. Search active setup files for Vercel references. Expected: no active references remain; historical planning files stay unchanged.
- [ ] Commit only tracked repository changes. Leave `AGENTS.md` untracked.

**TDD note:** This task removes an adapter and its setup text. No test framework exercises Vercel configuration. Verify file absence, active documentation, and the normal TypeScript build.

## Task 6: Open the Pull Request and Verify Production

**Entry point:** `.github/workflows/ci.yml` deploy job

**Files:**
- Verify: `.github/workflows/ci.yml`, `.github/deploy-production.sh`, and `.github/deploy-vps.sh`.
- Verify: `/opt/anixio/compose.yaml`, the `anixio` service, and the Caddy container without changing them.

**Interfaces:**
- Consumes: the integration branch, passing CI, the configured `DEPLOY_SSH_KEY` secret, and the restricted VPS account.
- Produces: a merged `main` update and a verified production manifest.

**Requirements:** FR-1 through FR-6, NFR-1 through NFR-4; spec acceptance criteria 1–6.

**Depends on:** Tasks 1, 2, 3, 4, and 5.

- [ ] Confirm the GitHub secret and VPS account are ready before merging to `main`.
- [ ] Before merge, record the Compose file SHA-256 and the container IDs for `anixio` and `caddy`. Use read-only SSH with strict host-key checking.
- [ ] Push the integration branch and open a pull request through GitHub. The `gh` CLI is not installed, so use GitHub's web interface if needed.
- [ ] Review all CI results. Do not merge when tests, build, generated-output check, or Docker build fails.
- [ ] Merge the pull request only after the review gate. Expected: the successful `main` push starts one serialized deployment.
- [ ] Check `https://anixio.barigadogram.ru/manifest.json`. Expected: HTTP success and all five required ID prefixes.
- [ ] After deployment, compare the Compose file SHA-256 and container IDs with the recorded values. Expected: the Compose file and Caddy container are unchanged; `anixio` is running with a new container ID.
- [ ] If the live check fails, confirm the workflow reports rollback and the previous image serves the manifest. Do not cause an intentional production failure to test rollback; Task 4 covers that case with fakes.

**TDD note:** This is an external release check. It depends on GitHub, the VPS, and the configured secret. No release check has run during planning.

## Requirement Coverage

| Requirement | Tasks | Observable verification |
|---|---|---|
| FR-1 | 1, 6 | Required commits are ancestors; merged resolver and stream tests pass before main deployment. |
| FR-2 | 2, 6 | Pull-request run reports tests, build, generated-output, and Docker checks without deployment secrets. |
| FR-3 | 3, 4, 6 | Main deployment loads the runner-built image and the production service serves the manifest. |
| FR-4 | 3, 4 | Helper tests verify service-failure rollback; deployment tests verify health-check rollback. |
| FR-5 | 5 | Vercel adapter and configuration are absent; active setup files have no Vercel instructions. |
| FR-6 | 3, 4, 5, 6 | Compose calls target only `anixio`; Caddy and Compose configuration remain unchanged. |
| NFR-1 | 2, 3, 4, 6 | Secret is limited to the push-only deploy job; the account has no general Docker access. |
| NFR-2 | 3, 4 | Tests verify serialized deployments and image recovery after failures. |
| NFR-3 | 1–5 | CI builds with Node.js 22; no runtime dependency changes are made. |
| NFR-4 | 2, 4, 6 | GitHub logs show every validation, deploy, and manifest result. |

## Source and Correction Rules

- The specification hash is `666c64f0602fb3c3c28bf8039000a255eb3110cf2882109bea42416159169818`. Recompute it before implementation.
- Fetch `origin` before source integration. If remote `main` changed, review new commits and conflicts before continuing.
- Preserve the recorded working-tree changes and unrelated untracked paths. Stage only files named in each task.
- Do not change requirements, interfaces, permissions, deployment targets, Compose, or Caddy without specification review and user approval.
- Planning checks were not executed. Run every command above during implementation and report its actual result.

## Approval

- Design and the restricted-helper security rule are approved by the user.
- The user approved this plan and selected subagent-driven execution on 2026-11-13.
