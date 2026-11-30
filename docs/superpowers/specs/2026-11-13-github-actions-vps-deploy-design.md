---
artifact: spec
status: approved
intent: "Set up CI/CD for https://github.com/A-str0/anixio and anixio.barigadogram.ru, then remove the Vercel integration."
intent_sha256: not applicable
---

# GitHub Actions CI/CD for Anixio

**Date:** 2026-11-13

**Design status:** Approved in conversation. The source-synchronization clarification was approved on 2026-11-13.

## Problem

The repository has no GitHub Actions workflows. Production runs in Docker Compose on the VPS at `138.16.225.145`; Caddy serves `anixio.barigadogram.ru` and must remain unchanged.

At the start of this work, local `main` was at `7fbba8d`; fetched `origin/main` was at `70e1608`. The branches had diverged. Local `main` contained application commits `bd3d789` and `2cb725e`, plus uncommitted Nuvio resolver changes and tests. Remote `main` included newer bounded stream-resolution changes, but lacked these local application changes and the Nuvio ID prefixes. Production already ran a build from the local application state. Deploying remote `main` without these changes would regress catalog links, manifest configuration, and Nuvio support.

The repository contains `vercel.json` and `serverless.js`. The README also documents Vercel. The normal `src/server.ts` already implements the `/play` and `/seg` routes from `serverless.js`.

## Goal

Integrate the current local application behavior, including commits `bd3d789` and `2cb725e` and the Nuvio resolver, with the latest GitHub `main`. Validate changes in GitHub Actions, deploy successful `main` updates to the existing Docker service, and remove active Vercel integration.

## Approved design

1. Preserve the working tree and its uncommitted Nuvio changes. Integrate application commits `bd3d789` and `2cb725e`, plus the Nuvio changes, with the latest remote `main` and its bounded stream-resolution changes. Preserve IMDb-linked catalog previews and the corrected `stremioAddonsConfig` object shape. Do not reset, discard, or overwrite unrelated untracked files.
2. Add a GitHub Actions workflow for pull requests to `main` and pushes to `main`. Run Node.js 22, `npm ci`, `node --import tsx --test test/*.test.ts`, `npm run build`, a check that generated `dist/` is current, and a Docker image build.
3. On a successful push to `main`, build the Docker image on the GitHub runner and send it to the VPS over SSH. Use a dedicated `anixio-deploy` account and a separate Actions secret named `DEPLOY_SSH_KEY`; do not use the existing root private key. Allow this account to invoke only a root-owned deployment helper through narrowly scoped `sudo`; do not grant general Docker access.
4. On the VPS, preserve the current image as a rollback image, load the new image, and recreate only the `anixio` Compose service. Do not change the Compose file or Caddy configuration.
5. Check `https://anixio.barigadogram.ru/manifest.json` after deployment. Require HTTP success and the `anixart`, `tt`, `mal`, `anilist`, and `kitsu` prefixes. Restore the previous image and service if deployment or this check fails.
6. Remove `vercel.json` and `serverless.js`. Remove the Vercel section from `README.md`, the `.vercel` ignore entry, and stale active Vercel deployment instructions from `AGENTS.md`. Keep historical planning records unchanged.

## Functional requirements

- **FR-1 — Safe source synchronization:** The latest remote stream-resolution changes, local application commits `bd3d789` and `2cb725e`, and the approved local Nuvio resolver changes are present before automatic production deployment is enabled.
- **FR-2 — Pull request validation:** Pull requests to `main` run the test suite, TypeScript build, generated-output check, and Docker build. The workflow does not expose deployment credentials to pull-request jobs.
- **FR-3 — Main branch deployment:** A successful push to `main` deploys the built image to the existing `anixio` service on the production VPS.
- **FR-4 — Deployment recovery:** The deployment preserves the previous image and restores it if service recreation or the post-deployment manifest check fails.
- **FR-5 — Vercel removal:** The repository no longer contains an active Vercel adapter or configuration, and its active setup documentation describes the supported deployment path.
- **FR-6 — Existing hosting preservation:** Deployment does not modify Caddy or `/opt/anixio/compose.yaml`, and it recreates no service other than `anixio`.

## Non-functional requirements

- **NFR-1 — Credential safety:** Never commit the private deployment key. Use a dedicated SSH account and key. Allow the account to invoke only a root-owned deployment helper through narrowly scoped `sudo`; do not grant general Docker access. Do not expose the secret to pull-request code.
- **NFR-2 — Safe deployments:** Serialize production deployments. Keep the current service available until the new image is ready, and keep a rollback path.
- **NFR-3 — Runtime stability:** Add no runtime dependencies. Build with the repository's Node.js 22 Docker base image.
- **NFR-4 — Observable verification:** CI reports test, build, generated-output, and Docker-build results. CD reports the remote service result and manifest check.

## Acceptance criteria

1. A pull request to `main` runs all required CI checks without accessing deployment secrets.
2. The resolver tests pass for Nuvio provider IDs and existing Anixart and IMDb IDs after integration with the newer remote stream code. IMDb-linked catalog previews and the corrected `stremioAddonsConfig` object shape remain present.
3. A successful `main` deployment updates only the `anixio` container and serves a valid manifest with all five required ID prefixes.
4. A failed post-deployment check restores the previous image and service.
5. `vercel.json` and `serverless.js` are absent. Active documentation no longer instructs users to deploy through Vercel.
6. The existing Docker Compose and Caddy configuration remain unchanged.

## Constraints and known repository facts

- `Dockerfile` uses Node.js 22. The production image tag is `anixio:stremio-config-object`.
- Production Compose is `/opt/anixio/compose.yaml`; the service and container are named `anixio` on network `anixio-web`.
- `npm ci`, `node --import tsx --test test/*.test.ts`, `npm run build`, and `docker build` are the available validation commands. `package.json` has no test, lint, or typecheck script.
- Local application commits `bd3d789` and `2cb725e` are not on `origin/main`; preserve their behavior during synchronization. The working tree also contains uncommitted Nuvio source/build changes and `test/`, plus untracked `.cortexkit/`, `AGENTS.md`, and `docs/superpowers/specs/plan.md`. Preserve all unrelated changes.
- The `gh` CLI is not installed. A repository administrator may need to add `DEPLOY_SSH_KEY` in GitHub Settings before the first production deployment.
- GHCR publishing, Caddy changes, Compose changes, dependency updates, and unrelated refactoring are out of scope.

## Approval record

- **User request:** “настрой ci/cd для https://github.com/A-str0/anixio и anixio.barigadogram.ru” and “и убери интеграцию с vercel”.
- **Source synchronization approval:** User approved integrating the local Nuvio changes with the newer remote `main` before enabling automatic deployment.
- **Design approval:** User approved the recommended CI, SSH-based Docker deployment, rollback, domain health check, and Vercel removal design on 2026-11-13.
- **Scope clarification:** User approved preserving local application commits `bd3d789` and `2cb725e` with the Nuvio changes before synchronization on 2026-11-13.
- **Deployment access clarification:** User approved restricting `anixio-deploy` to a root-owned deployment helper through narrowly scoped `sudo`, with no general Docker access, on 2026-11-13.
