import assert from "node:assert/strict";
import test from "node:test";
import { parseKitsuId } from "../src/resolve";
import { matchesTargetEpisode } from "../src/stream";

test("a Kitsu series ID admits every source position", () => {
  const targetEpisode = parseKitsuId("kitsu:419")?.episode ?? null;
  assert.deepEqual([1, 7].filter((position) => matchesTargetEpisode(position, targetEpisode)), [1, 7]);
});

test("a Kitsu episode ID admits only its source position", () => {
  const targetEpisode = parseKitsuId("kitsu:419:7")?.episode;
  assert.deepEqual([1, 7].filter((position) => matchesTargetEpisode(position, targetEpisode)), [7]);
});
