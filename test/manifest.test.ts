import assert from "node:assert/strict";
import { test } from "node:test";
import { addonInterface } from "../src/addon";

test("manifest advertises Nuvio anime ID namespaces and keeps existing prefixes", () => {
  const prefixes = addonInterface.manifest.idPrefixes ?? [];

  for (const prefix of ["mal", "anilist", "kitsu", "anixart", "tt"]) {
    assert.ok(prefixes.includes(prefix), `missing id prefix: ${prefix}`);
  }
});
