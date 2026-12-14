import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const deployScript = join(process.cwd(), "scripts/vps/deploy-anixio.sh");

const fakeDocker = String.raw`#!/bin/sh
set -eu
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$1" in
  image)
    case "$2" in
      inspect)
        if [ -f "$IMAGE_LOADED" ] && [ ! -f "$WRONG_TAG_PATH" ]; then printf '%s\n' 'sha256:new'; else printf '%s\n' 'sha256:old'; fi
        ;;
      tag|rm) exit 0 ;;
      *) exit 44 ;;
    esac
    ;;
  load)
    cat >/dev/null
    if [ "$FAIL_LOAD" = "1" ]; then exit 41; fi
    if [ "$WRONG_TAG" = "1" ]; then
      touch "$WRONG_TAG_PATH"
      printf '%s\n' 'Loaded image: unrelated:tag'
    else
      touch "$IMAGE_LOADED"
      printf '%s\n' 'Loaded image: anixio:stremio-config-object'
    fi
    ;;
  compose)
    count=0
    [ ! -f "$COMPOSE_COUNT" ] || count=$(cat "$COMPOSE_COUNT")
    count=$((count + 1))
    printf '%s' "$count" > "$COMPOSE_COUNT"
    if [ "$FAIL_COMPOSE_FIRST" = "1" ] && [ "$count" -eq 1 ]; then exit 42; fi
    ;;
  exec)
    if [ "$FAIL_HEALTH" = "1" ]; then exit 43; fi
    ;;
  *) exit 44 ;;
esac
`;

const fakeSleep = "#!/bin/sh\nexit 0\n";

function makeFixture(options: { failLoad?: boolean; failComposeFirst?: boolean; failHealth?: boolean; wrongTag?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "anixio-deploy-test-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  const dockerPath = join(bin, "docker");
  writeFileSync(dockerPath, fakeDocker);
  chmodSync(dockerPath, 0o755);
  const sleepPath = join(bin, "sleep");
  writeFileSync(sleepPath, fakeSleep);
  chmodSync(sleepPath, 0o755);

  const logPath = join(root, "docker.log");
  const loadedPath = join(root, "loaded");
  const wrongTagPath = join(root, "wrong-tag");
  const composeCountPath = join(root, "compose-count");
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    DOCKER_LOG: logPath,
    IMAGE_LOADED: loadedPath,
    WRONG_TAG_PATH: wrongTagPath,
    COMPOSE_COUNT: composeCountPath,
    FAIL_LOAD: options.failLoad ? "1" : "0",
    WRONG_TAG: options.wrongTag ? "1" : "0",
    FAIL_COMPOSE_FIRST: options.failComposeFirst ? "1" : "0",
    FAIL_HEALTH: options.failHealth ? "1" : "0",
  };

  return {
    run(args: string[] = []) {
      return spawnSync("bash", [deployScript, ...args], { cwd: root, env, input: "compressed-docker-image", encoding: "utf8" });
    },
    commands() {
      return existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n") : [];
    },
    composeCount() {
      return existsSync(composeCountPath) ? Number(readFileSync(composeCountPath, "utf8")) : 0;
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("does not update the service when docker image loading fails", () => {
  const fixture = makeFixture({ failLoad: true });
  try {
    const result = fixture.run();
    const commands = fixture.commands();
    assert.notEqual(result.status, 0);
    assert.ok(commands.some((command) => command.startsWith("load")));
    assert.equal(commands.some((command) => command.startsWith("compose ")), false);
  } finally {
    fixture.cleanup();
  }
});

test("does not restart Anixio when a loaded archive lacks the expected image tag", () => {
  const fixture = makeFixture({ wrongTag: true });
  try {
    const result = fixture.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /expected image tag missing/);
    assert.equal(fixture.composeCount(), 0);
  } finally {
    fixture.cleanup();
  }
});

test("loads and health-checks the new image while updating only Anixio", () => {
  const fixture = makeFixture();
  try {
    const result = fixture.run();
    const commands = fixture.commands();
    assert.equal(result.status, 0, result.stderr);
    assert.ok(commands.includes("compose --project-directory /opt/anixio -f /opt/anixio/compose.yaml up -d --no-deps --force-recreate anixio"));
    assert.ok(commands.includes("exec caddy wget -q -O /dev/null http://anixio:7000/manifest.json"));
    assert.equal(commands.some((command) => command.includes("compose") && /\b(caddy|db|web)\b/.test(command)), false);
  } finally {
    fixture.cleanup();
  }
});

test("restores the prior image when Compose fails", () => {
  const fixture = makeFixture({ failComposeFirst: true });
  try {
    const result = fixture.run();
    const commands = fixture.commands();
    assert.notEqual(result.status, 0);
    assert.equal(fixture.composeCount(), 2);
    assert.ok(commands.some((command) => command === "image tag sha256:old anixio:stremio-config-object"));
  } finally {
    fixture.cleanup();
  }
});

test("restores the prior image when the health check fails", () => {
  const fixture = makeFixture({ failHealth: true });
  try {
    const result = fixture.run();
    const commands = fixture.commands();
    assert.notEqual(result.status, 0);
    assert.equal(fixture.composeCount(), 2);
    assert.ok(commands.some((command) => command === "image tag sha256:old anixio:stremio-config-object"));
  } finally {
    fixture.cleanup();
  }
});

test("rejects caller-supplied arguments before touching Docker", () => {
  const fixture = makeFixture();
  try {
    const result = fixture.run(["compose", "up"]);
    assert.equal(result.status, 64);
    assert.deepEqual(fixture.commands(), []);
  } finally {
    fixture.cleanup();
  }
});
