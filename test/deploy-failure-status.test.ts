import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const classifier = join(process.cwd(), "scripts/vps/deploy-failure-status.sh");

test("maps SSH and remote failures to fixed statuses without echoing diagnostics", () => {
  const cases = [
    ["ssh: Could not resolve hostname secret-host.invalid: Name or service not known", "Deployment failed: host resolution; remote details suppressed."],
    ["Host key verification failed for secret-host.invalid", "Deployment failed: host key verification; remote details suppressed."],
    ["Load key \"/tmp/private-key\": error in libcrypto\nPermission denied (publickey).", "Deployment failed: SSH key or authentication; remote details suppressed."],
    ["ssh: connect to host secret-host.invalid port 22: Connection refused", "Deployment failed: network connection; remote details suppressed."],
    ["deploy-anixio: image load failed", "Deployment failed: remote deployment command; remote details suppressed."],
    ["unexpected error mentioning secret-host.invalid and private diagnostic", "Deployment failed; remote details suppressed."],
  ] as const;
  const directory = mkdtempSync(join(tmpdir(), "anixio-deploy-status-"));
  const outputFile = join(directory, "deploy.output");

  try {
    for (const [input, expected] of cases) {
      writeFileSync(outputFile, input);
      const status = execFileSync("bash", [classifier, outputFile], { encoding: "utf8" });
      assert.equal(status, `${expected}\n`);
      assert.doesNotMatch(status, /secret-host|private diagnostic|Connection refused|Permission denied/);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
