import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const workflowPath = join(process.cwd(), ".github/workflows/ci-deploy.yml");

function readWorkflow() {
  return existsSync(workflowPath) ? readFileSync(workflowPath, "utf8") : "";
}

test("validates pull requests and main pushes with read-only permissions and Node 22", () => {
  const workflow = readWorkflow();
  assert.match(workflow, /^on:\n\s+pull_request:\n\s+push:\n\s+branches:\n\s+- main/m);
  assert.match(workflow, /^permissions:\n\s+contents:\s+read$/m);
  assert.match(workflow, /node-version:\s*22\b/);
});

test("runs the project checks and builds the fixed Anixio image", () => {
  const workflow = readWorkflow();
  assert.match(workflow, /npm ci/);
  assert.match(workflow, /npm exec -- tsx --test test\/\*\.test\.ts/);
  assert.match(workflow, /npm run build/);
  assert.match(workflow, /docker build -t anixio:stremio-config-object \./);
});

test("streams deployment only after validation on main and serializes main runs", () => {
  const workflow = readWorkflow();
  const gate = "if: github.event_name == 'push' && github.ref == 'refs/heads/main' && success()";
  assert.ok(workflow.includes(gate));
  assert.ok(workflow.indexOf(gate) > workflow.indexOf("docker build -t anixio:stremio-config-object ."));
  assert.match(workflow, /^concurrency:\n\s+group:\s+anixio-\$\{\{\s*github\.ref\s*\}\}\n\s+cancel-in-progress:\s+\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}/m);
  assert.match(workflow, /docker save anixio:stremio-config-object\s*\|\s*gzip -c\s*\|\s*ssh/);
});

test("checks the only approved secrets before connecting with pinned strict SSH", () => {
  const workflow = readWorkflow();
  const secretNames = [...workflow.matchAll(/\$\{\{\s*secrets\.([A-Z_]+)\s*\}\}/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(secretNames)].sort(), ["VPS_HOST", "VPS_KNOWN_HOSTS", "VPS_SSH_KEY"]);
  for (const name of ["VPS_HOST", "VPS_SSH_KEY", "VPS_KNOWN_HOSTS"]) {
    assert.ok(workflow.includes(`test -n "$${name}"`));
  }
  assert.ok(workflow.indexOf('test -n "$VPS_KNOWN_HOSTS"') < workflow.indexOf("ssh -F /dev/null"));
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.match(workflow, /HostKeyAlias=anixio-vps/);
  assert.match(workflow, /UserKnownHostsFile=/);
});

test("keeps deployment secrets scoped to the gated deploy step", () => {
  const workflow = readWorkflow();
  const deployIndex = workflow.indexOf("name: Deploy to VPS");
  assert.ok(deployIndex >= 0);
  assert.equal(workflow.slice(0, deployIndex).includes("secrets."), false);
  const deployStep = workflow.slice(deployIndex);
  for (const name of ["VPS_HOST", "VPS_SSH_KEY", "VPS_KNOWN_HOSTS"]) {
    assert.ok(deployStep.includes(`${name}: \${{ secrets.${name} }}`));
  }
});

test("keeps addresses and secret diagnostics out of workflow output", () => {
  const workflow = readWorkflow();
  assert.doesNotMatch(workflow, /\b(?:\d{1,3}\.){3}\d{1,3}\b/);
  assert.doesNotMatch(workflow, /ssh-keyscan|set\s+-x/i);
  assert.doesNotMatch(workflow, /echo\s+[^\n]*\$(?:VPS_HOST|VPS_SSH_KEY|VPS_KNOWN_HOSTS)/);
  assert.match(workflow, /printf '%s\\n' "\$VPS_SSH_KEY" > "\$ssh_dir\/id_ed25519"/);
  assert.match(workflow, /printf '%s\\n' "\$VPS_KNOWN_HOSTS" > "\$ssh_dir\/known_hosts"/);
  assert.match(workflow, /\}\s*>\s*"\$deploy_output"\s+2>&1\s*;\s*then/);
  assert.match(workflow, /scripts\/vps\/deploy-failure-status\.sh" "\$deploy_output"/);
});
