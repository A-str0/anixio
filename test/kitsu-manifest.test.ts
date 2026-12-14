import assert from "node:assert/strict";
import test from "node:test";
import { addonInterface } from "../src/addon";

test("advertises Kitsu IDs only for stream requests", () => {
  const resources = addonInterface.manifest.resources;
  const meta = resources.find((resource) => typeof resource !== "string" && resource.name === "meta");
  const stream = resources.find((resource) => typeof resource !== "string" && resource.name === "stream");

  assert.deepEqual(meta && typeof meta !== "string" ? meta.idPrefixes : undefined, ["anixart", "tt"]);
  assert.deepEqual(stream && typeof stream !== "string" ? stream.idPrefixes : undefined, ["anixart", "tt", "kitsu"]);
  assert.equal(addonInterface.manifest.idPrefixes, undefined);
});
