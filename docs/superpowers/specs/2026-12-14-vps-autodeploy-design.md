# Anixio VPS Auto-Deploy and Audit Design

**Status:** Approved by the user; implementation plan is awaiting review.

## Intent

Run CI for Anixio and automatically deploy successful `main` updates to the already-running VPS application. Keep the VPS address out of tracked files and workflow logs, preserve the existing Caddy setup and other applications, and provide a sanitized VPS audit report.

## Current state

- Repository: public GitHub repo `A-str0/anixio`; Node.js 22 and Dockerfile-based image build. There is no existing GitHub Actions workflow or `npm test` script. The focused test command is `npm exec -- tsx --test test/*.test.ts`.
- VPS application: Docker Compose consumes the prebuilt image tag `anixio:stremio-config-object`; its deployment directory is not a Git checkout. Caddy shares the Compose stack, serves ports 80/443, and proxies to the app on internal port 7000 (plus another existing service on 8000). `/manifest.json` currently returns HTTP 200 from the app network. The app runs non-root with a read-only root filesystem, dropped capabilities, `no-new-privileges`, and resource limits.
- The host runs other Docker applications. Global Caddy, firewall, and SSH policy changes are not part of this deployment.
- A fresh read-only VPS audit has already been performed. Its findings are private operational information; report them in the conversation, not in this public repository. Never store the VPS address, raw login events, or secret values in tracked files.
- `main` currently has no branch-protection/ruleset policy. This design preserves the current workflow: every push to `main` runs validation and then deploys if validation succeeds. It does not configure PR-only merging or review requirements.

## Goals

1. On pull requests and pushes to `main`, install with `npm ci`, run the full test command, compile with `npm run build`, and build the Docker image.
2. Deploy only after a successful `push` to `main`; pull requests must never receive deployment secrets.
3. Transfer the built image directly over SSH to the VPS; do not require a container registry.
4. Keep the host address, private deploy key, and pinned host key in GitHub Secrets. Do not hard-code or print them; do not use shell tracing or `ssh-keyscan` in the workflow. Require strict host-key checking.
5. Use a dedicated deploy identity restricted to one root-owned deployment script, not the existing root SSH key.
6. Back up the current image ID, load the new image, recreate only the `anixio` Compose service with dependencies disabled, check `/manifest.json`, and roll back to the prior image if the check fails. Do not restart or edit Caddy.
7. Report the VPS audit with IPs and other identifying network details redacted. Make no global firewall/SSH hardening changes without separate approval.

## Non-goals and anti-goals

- No GHCR or other image registry.
- No Caddyfile edits, Caddy restart, or changes to the other Compose projects.
- No automatic firewall, root-password, fail2ban, or SSH-daemon changes.
- No IP literal in workflow YAML, repository docs, build output, or logs.
- No promise of zero downtime: replacing the single app container may briefly interrupt requests.

## Approaches considered

1. **CI only, manual deployment:** least server access, but not the requested automatic deployment.
2. **Push to a registry and pull on the VPS:** conventional, but introduces registry permissions/credentials and a new dependency.
3. **Build in GitHub Actions and stream the image over restricted SSH:** selected. It fits the existing local-image Compose deployment, avoids a registry, and keeps the endpoint only in encrypted secrets.

## Proposed implementation

- Add a GitHub Actions workflow for Node 22 tests/build and Docker build. Run validation on pull requests and `main`; run the deployment step only for `push` events on `main`, after validation succeeds. Serialize production deploys to avoid concurrent container replacements.
- Create an `anixio-deploy` account with password authentication locked. Install a root-owned deploy script and allow that account to invoke only that script through `sudo`; constrain its SSH key to the forced command with PTY, forwarding, and agent forwarding disabled.
- The workflow streams a compressed Docker image to the forced command. The server script saves the current image ID, loads the new image, runs `docker compose up -d --no-deps --force-recreate anixio` in the existing deployment directory, checks the app from the Caddy network, and restores the old image if the health check fails.
- Add only secret names/references to workflow configuration (`VPS_HOST`, `VPS_SSH_KEY`, `VPS_KNOWN_HOSTS`). Store secret values through the repository's secret API; never echo them. Do not put the audit report or resolved address in the repository.

## Audit boundary and security decisions

The fresh audit is read-only and covers: effective SSH policy plus aggregate recent authentication counts with addresses suppressed; host firewall state and listening-port scopes; package-update timer/cache freshness; disk and memory; running-container users, privileges, resource limits, health status, and usage; Caddy config validation; and an internal `/manifest.json` health request. Evidence comes from systemd/sshd/journal aggregates, iptables policy summaries, Docker metadata/stats, Caddy validation, and the internal HTTP status. Do not persist raw logs, addresses, credentials, or detailed findings in this public repository. This is not a penetration test, malware/rootkit forensics, or a source-code audit of the other applications.

The deployment key adds a constrained path for releases but does not itself fix host-wide SSH/firewall exposure. Any global hardening must be a separately approved, staged change with an SSH recovery path, because the VPS hosts multiple applications and a firewall mistake can lock out administration.
