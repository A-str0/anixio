import assert from "node:assert/strict";
import test from "node:test";
import { fetchKitsuMeta, parseKitsuId, scoreRelease } from "../src/resolve";

test("parses a Kitsu series ID", () => {
  assert.deepEqual(parseKitsuId("kitsu:419"), { animeId: "419" });
});

test("parses a Kitsu episode ID without treating the anime ID as a season", () => {
  assert.deepEqual(parseKitsuId("kitsu:419:7"), { animeId: "419", episode: 7 });
});

test("rejects malformed Kitsu IDs", () => {
  for (const id of ["kitsu:0", "kitsu:abc", "kitsu:419:0", "kitsu:419:7:2"]) {
    assert.equal(parseKitsuId(id), null, id);
  }
});

test("fetches canonical title and year from Kitsu JSON:API", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  let gotSignal = false;

  globalThis.fetch = async (input, init) => {
    requestedUrl = String(input);
    gotSignal = init?.signal instanceof AbortSignal;
    return new Response(JSON.stringify({
      data: {
        id: "419",
        type: "anime",
        attributes: {
          canonicalTitle: "Mushishi",
          titles: { en: "Mushishi" },
          startDate: "2005-10-23",
        },
      },
    }), { status: 200, headers: { "Content-Type": "application/vnd.api+json" } });
  };

  try {
    assert.deepEqual(await fetchKitsuMeta("419"), { name: "Mushishi", year: 2005 });
    assert.equal(requestedUrl, "https://kitsu.io/api/edge/anime/419");
    assert.equal(gotSignal, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("uses an available English title and permits a missing year", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    data: { attributes: { titles: { en: "Mushishi" }, startDate: null } },
  }), { status: 200 });

  try {
    assert.deepEqual(await fetchKitsuMeta("419"), { name: "Mushishi", year: null });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("returns null for unsuccessful or unusable Kitsu metadata", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("{}", { status: 503 });
    assert.equal(await fetchKitsuMeta("419"), null);

    globalThis.fetch = async () => new Response(JSON.stringify({
      data: { attributes: { startDate: "2005-10-23" } },
    }), { status: 200 });
    assert.equal(await fetchKitsuMeta("419"), null);

    globalThis.fetch = async () => { throw new Error("network unavailable"); };
    assert.equal(await fetchKitsuMeta("419"), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects malformed non-null Kitsu start dates", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const startDate of ["2005junk", "2005-02-30"]) {
      globalThis.fetch = async () => new Response(JSON.stringify({
        data: { attributes: { canonicalTitle: "Mushishi", startDate } },
      }), { status: 200 });
      assert.equal(await fetchKitsuMeta("419"), null, startDate);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("scores a Japanese exact title above its sequel", () => {
  const exact = { title_ru: "蟲師" };
  const sequel = { title_ru: "蟲師 続章" };
  assert.ok(scoreRelease("蟲師", exact, undefined, null) > scoreRelease("蟲師", sequel, undefined, null));
});

test("does not match an unrelated Japanese title", () => {
  assert.equal(scoreRelease("進撃の巨人", { title_ru: "蟲師" }, undefined, null), 0);
});

test("does not treat empty-normalized titles as exact matches", () => {
  assert.equal(scoreRelease("!!!", { title_ru: "!!!" }, undefined, null), 0);
});
