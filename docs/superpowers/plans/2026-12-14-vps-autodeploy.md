# Anixio VPS Auto-Deploy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run CI for Anixio and automatically deploy successful pushes to `main` to the existing VPS without putting its address or credentials in the public repository or CI logs.

**Architecture:** GitHub Actions runs tests, TypeScript build, and Docker build. On `push` to `main` only, it streams the image to a dedicated SSH identity that can invoke one fixed root-owned deploy script. The script updates only the `anixio` Compose service, checks `/manifest.json`, and restores the previous image on failure; Caddy remains untouched.

**Tech Stack:** GitHub Actions, Node.js 22, Docker/Compose, Bash, OpenSSH, existing `gh` CLI.

**Spec:** `docs/superpowers/specs/2026-12-14-vps-autodeploy-design.md`

## Global Constraints

- Never add a VPS IP/address, private key, host-key line, or raw login event to tracked files or workflow output.
- Keep the repository public; store `VPS_HOST`, `VPS_SSH_KEY`, and `VPS_KNOWN_HOSTS` as GitHub Actions secrets only.
- Do not expose deployment secrets to `pull_request` runs; deploy only after validation on `push` to `main`.
- Use strict SSH host-key checking; do not use `ssh-keyscan` in the workflow, shell tracing, verbose SSH, or secret echoing.
- Use a dedicated forced-command deploy key and fixed script; never put the existing root private key in GitHub.
- Do not edit/restart Caddy or change global firewall/SSH policy or other Compose projects.
- No registry or new npm dependencies. Keep the image tag `anixio:stremio-config-object` and the existing Node 22 Dockerfile.
- A single-container replacement can briefly interrupt requests; zero downtime is not promised.

## Review Focus

1. `pull_request`, forked PR, or workflow-dispatch events must not receive secrets or run the deploy command.
2. A failed test, TypeScript build, or Docker build must prevent deployment.
3. No literal IPv4 address, host-key entry, or credential may appear in the workflow or its logs.
4. Missing/invalid secrets or an untrusted host key must fail closed; SSH must require strict host-key checking.
5. Image-load, Compose, or health-check failure must leave/restore the previous working image; the deploy command must not restart Caddy or other services.

---

### Task 1: Add a rollback-safe VPS deploy command

**Files:**
- Create: `scripts/vps/deploy-anixio.sh`
- Test: `test/deploy-anixio.test.ts`

**Interfaces:**
- Consumes: a gzip-compressed `docker save anixio:stremio-config-object` archive on stdin; runs as root only through the restricted sudo/SSH entrypoint.
- Produces: exit 0 only after the app health check succeeds; nonzero on load, update, or health failure. It must use fixed paths/service/image values and accept no user-supplied command or Compose target.

- [x] **Step 1: Write failure-path tests**

Add Node built-in tests with a fake `docker` executable and a temporary `PATH`. Cover: failed image load and a loaded archive missing the exact image tag do not run Compose; successful load invokes `docker compose --project-directory /opt/anixio -f /opt/anixio/compose.yaml up -d --no-deps --force-recreate anixio` and checks `http://anixio:7000/manifest.json`; failed Compose or health check restores the old image and returns nonzero.

- [x] **Step 2: Run tests to verify RED**

Run: `npm exec -- tsx --test test/deploy-anixio.test.ts`
Expected: FAIL because `scripts/vps/deploy-anixio.sh` does not exist.

- [x] **Step 3: Implement the fixed deploy script**

Read the gzip-compressed image archive from stdin, preserve the currently tagged image ID as the rollback image, load the new image, verify the expected image tag, and update only the `anixio` service from `/opt/anixio` with dependencies disabled. Retry the internal manifest check for a bounded period; on Compose or health failure restore the prior tag and recreate only `anixio` again. Emit only fixed status messages; never print an address, secret, or raw command error.

- [x] **Step 4: Verify script tests and shell syntax**

Run: `npm exec -- tsx --test test/deploy-anixio.test.ts && bash -n scripts/vps/deploy-anixio.sh`
Expected: all deploy-script tests pass and `bash -n` exits 0.

- [x] **Step 5: Commit**

```bash
git add -f scripts/vps/deploy-anixio.sh
git add test/deploy-anixio.test.ts docs/superpowers/specs/2026-12-14-vps-autodeploy-design.md docs/superpowers/plans/2026-12-14-vps-autodeploy.md
git commit -m "feat: add rollback-safe VPS deploy command"
```

### Task 2: Add CI and secret-safe automatic deployment

**Files:**
- Create: `.github/workflows/ci-deploy.yml`
- Test: `test/ci-deploy-workflow.test.ts`

**Interfaces:**
- Consumes: Task 1 deploy command; GitHub secrets `VPS_HOST`, `VPS_SSH_KEY`, and `VPS_KNOWN_HOSTS`.
- Produces: pull-request/main validation and a deploy step gated to successful `push` events on `main` only.

- [x] **Step 1: Write workflow contract tests**

Test that the workflow has `pull_request` and `main` validation, gates deployment on `push` to `main`, checks required secrets are non-empty before connecting, references only the required secret names, enables strict host-key checking, and contains no IPv4 literal, `ssh-keyscan`, `set -x`, or secret echo.

- [x] **Step 2: Run tests to verify RED**

Run: `npm exec -- tsx --test test/ci-deploy-workflow.test.ts`
Expected: FAIL because `.github/workflows/ci-deploy.yml` does not exist.

- [x] **Step 3: Implement CI/CD workflow**

Use `ubuntu-latest`, set workflow permissions to `contents: read`, and use Node 22 with `npm ci`, `npm exec -- tsx --test test/*.test.ts`, `npm run build`, and `docker build -t anixio:stremio-config-object .`. Deploy only on `push` to `main`, after validation, by streaming `docker save` through gzip and SSH. Check that all required secrets are non-empty; pin the known host from the existing verified SSH trust entry using a non-address `HostKeyAlias`; use strict checking and no debug output. Capture SSH stdout/stderr and emit only a fixed success/failure status so resolved addresses cannot enter Actions logs. Serialize production deployments; do not invoke deploy steps for PRs.

- [x] **Step 4: Verify workflow contract and project tests**

Run: `npm exec -- tsx --test test/*.test.ts && npm run build && git diff --check`
Expected: all tests pass, TypeScript build exits 0, and diff check is clean. Check workflow syntax with an available Actions linter; otherwise rely on the first GitHub Actions run for parser validation.

- [x] **Step 5: Commit**

```bash
git add .github/workflows/ci-deploy.yml test/ci-deploy-workflow.test.ts docs/superpowers/plans/2026-12-14-vps-autodeploy.md
git commit -m "ci: build and deploy Anixio to VPS"
```

### Task 3: Provision the restricted deploy identity and GitHub secrets

**External targets:** VPS account `anixio-deploy`, `/usr/local/sbin/deploy-anixio`, `/etc/sudoers.d/anixio-deploy`, its `authorized_keys`, and GitHub Actions repository secrets.

- [x] **Step 1: Generate a dedicated Ed25519 deploy key**

Use a mode-0700 temporary directory and `umask 077`; do not reuse or read the root key. Keep the private key only long enough to transfer it to GitHub Secrets, then remove the local temporary files.

- [x] **Step 2: Install the reviewed deploy script**

Copy `scripts/vps/deploy-anixio.sh` to `/usr/local/sbin/deploy-anixio` as root-owned mode 0755 over the existing root SSH session. Verify owner and mode without printing host addresses.

- [x] **Step 3: Provision the forced-command account**

Create a password-locked `anixio-deploy` account, a sudoers rule permitting only `/usr/local/sbin/deploy-anixio` with no arguments, and an `authorized_keys` entry owned by the deploy user (0700 directory, 0600 file) with that forced command plus PTY, port-forwarding, agent-forwarding, and X11 disabled. Validate with `visudo -cf`, `sudo -l -U anixio-deploy`, and an SSH test using the new key. Do not add the user to the `docker` group or change global SSH settings.

- [x] **Step 4: Set GitHub secrets without printing values**

Set `VPS_HOST`, `VPS_SSH_KEY`, and `VPS_KNOWN_HOSTS` via `gh secret set` over stdin. Use a non-address `HostKeyAlias=anixio-vps` and re-key the existing verified host-key entry to that alias in the secret. Verify only secret names with `gh secret list`; never read secret values back.

- [x] **Step 5: Verify the restricted SSH path**

Confirm the deploy user can invoke the forced command using the new key, cannot request an interactive shell or port forwarding, and cannot run an arbitrary command. Use no address-bearing output.

### Task 4: Trigger and verify the first automatic deployment

**Targets:** `main`, the deployed `anixio` container, and GitHub Actions run for the `main` push.

- [x] **Step 1: Run full local validation before publishing**

Run: `npm exec -- tsx --test test/*.test.ts && npm run build && git diff --check`
Expected: all tests pass, build exits 0, and no whitespace errors.

- [ ] **Step 2: Merge the feature branch to local `main`**

Merge only after the deploy user and all three secrets are verified. Do not push yet.

- [ ] **Step 3: Verify the merged result locally**

Run: `npm exec -- tsx --test test/*.test.ts && npm run build && git diff --check`
Expected: all tests pass, build exits 0, and no whitespace errors.

- [ ] **Step 4: Push `main` to trigger the production workflow**

Push after the local merged-result verification. The push is expected to trigger validation and then deployment.

- [ ] **Step 5: Verify the Actions run and production health**

Confirm the run conclusion via GitHub metadata (do not print logs containing host values). Check that the Anixio container is running the new image, the internal manifest returns HTTP 200, and Caddy's container ID and status did not change. If health fails, verify the script restored the prior image and stop for investigation.

- [ ] **Step 6: Report the sanitized VPS audit**

Summarize host exposure, SSH, patch freshness, container/Caddy health, and resource findings in the conversation only. Include recommendations separately; do not apply global SSH/firewall changes in this task.
