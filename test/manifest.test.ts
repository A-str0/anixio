import assert from "node:assert/strict";
import { test } from "node:test";
import { addonInterface } from "../src/addon";

test("manifest advertises Nuvio anime ID namespaces and keeps existing prefixes", () => {
  const prefixes = addonInterface.manifest.idPrefixes ?? [];
  const stremioAddonsConfig = (addonInterface.manifest as typeof addonInterface.manifest & {
    stremioAddonsConfig?: { issuer?: string; signature?: string };
  }).stremioAddonsConfig;

  for (const prefix of ["mal", "anilist", "kitsu", "anixart", "tt"]) {
    assert.ok(prefixes.includes(prefix), `missing id prefix: ${prefix}`);
  }

  // Objective: preserve the signed configuration required by stremio-addons.net.
  assert.ok(stremioAddonsConfig, "missing stremioAddonsConfig");
  assert.equal(stremioAddonsConfig.issuer, "https://stremio-addons.net");
  assert.ok(
    typeof stremioAddonsConfig.signature === "string" && stremioAddonsConfig.signature.trim().length > 0,
    "manifest signature must be a non-empty string"
  );
});
