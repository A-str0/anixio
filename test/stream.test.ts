import assert from "node:assert/strict";
import { test } from "node:test";
import type { Stream } from "stremio-addon-sdk";
import { addonInterface } from "../src/addon";
import { anixartRelease, installFetchStub, mockResponse, requestJson } from "./helpers";

const toradora = anixartRelease(631, "Toradora!", "Toradora!", "Торадора!", 2008);
const prismRondo = anixartRelease(20587, "Prism Rondo", "Love Through a Prism", "Любовь сквозь призму", 2025);

function providerMedia(id: number, malId?: number) {
  if (malId === 4224 || id === 1001) {
    return {
      id: 1001,
      idMal: 4224,
      title: { romaji: "Toradora!", english: "Toradora!", native: "とらドラ！" },
      synonyms: ["Tiger x Dragon"],
      startDate: { year: 2008 },
    };
  }

  if (malId === 9901) return undefined;

  return null;
}

function anixartSearch(query: string, isV2: boolean): Response {
  const normalized = query.toLowerCase();
  const releases = normalized.includes("toradora")
    ? [toradora]
    : normalized.includes("prism") || normalized.includes("love through")
      ? [prismRondo]
      : [];
  return mockResponse(isV2 ? { code: 0, releases } : { code: 0, content: releases });
}

test("provider episodes, existing IDs, and safe failures work through the addon interface", async () => {
  const restoreFetch = installFetchStub(async (url, init) => {
    if (url.hostname === "v3-cinemeta.strem.io") {
      return mockResponse({ meta: { name: "Toradora!", year: "2008" } });
    }

    if (url.hostname === "graphql.anilist.co") {
      const body = requestJson(init);
      const variables = body.variables ?? {};
      if ("s" in variables) {
        return mockResponse({ data: { Media: { title: { romaji: "Toradora!" } } } });
      }

      const malId = Number(variables.idMal ?? 0);
      const anilistId = Number(variables.id ?? 0);
      if (malId === 9901) return mockResponse({ errors: [{ message: "provider unavailable" }] }, 503);
      if (malId === 9902 || anilistId === 9902) return mockResponse({ data: { Media: null } });

      return mockResponse({ data: { Media: providerMedia(anilistId, malId) } });
    }

    if (url.hostname === "kitsu.io") {
      const id = url.pathname.split("/").pop();
      if (id === "9903") {
        return mockResponse({
          data: {
            id,
            attributes: { canonicalTitle: "Unmatched Fixture Title", titles: {}, startDate: "2024-01-01" },
          },
        });
      }
      return mockResponse({
        data: {
          id: "2001",
          attributes: {
            canonicalTitle: "Toradora!",
            titles: { en: "Toradora!", en_jp: "Toradora!", ja_jp: "とらドラ！" },
            abbreviatedTitles: [],
            startDate: "2008-10-02",
          },
        },
      });
    }

    if (url.hostname === "api-s.anixsekai.com" && url.pathname.startsWith("/search/releases/")) {
      const isV2 = new Headers(init.headers).get("API-Version") === "v2";
      return anixartSearch(String(requestJson(init).query ?? ""), isV2);
    }

    if (url.hostname === "api-s.anixsekai.com" && url.pathname.startsWith("/episode/")) {
      const [, , releaseId, typeId, sourceId] = url.pathname.split("/");
      if (!typeId) return mockResponse({ code: 0, types: [{ id: 10, name: "Dub" }] });
      if (!sourceId) return mockResponse({ code: 0, sources: [{ id: 20, name: "Sibnet" }] });
      const episodes = Array.from({ length: 25 }, (_, index) => ({
        position: index + 1,
        name: `Episode ${index + 1}`,
        url: `https://sibnet.test/${releaseId}/${index + 1}`,
      }));
      return mockResponse({ code: 0, episodes });
    }

    if (url.hostname === "sibnet.test") {
      const [, releaseId, episode] = url.pathname.split("/");
      return mockResponse(`src: "/video/${releaseId}-${episode}.mp4"`);
    }

    if (url.hostname === "video.sibnet.ru") {
      return mockResponse("", 200, `https://video.sibnet.ru${url.pathname}?direct=1`);
    }

    throw new Error(`Unexpected fetch: ${url.href}`);
  });

  try {
    const providerRequests: Array<[string, string]> = [
      ["mal:4224:1:2", "Episode 2"],
      ["anilist:1001:1:3", "Episode 3"],
      ["kitsu:2001:1:4", "Episode 4"],
      ["anixart:631:1:1", "Episode 1"],
      ["tt1279024:1:1", "Episode 1"],
    ];

    for (const [id, expectedEpisode] of providerRequests) {
      const result = (await addonInterface.get("stream", "series", id)) as { streams: Stream[] };
      assert.equal(result.streams.length, 1, `expected one stream for ${id}`);
      assert.ok(result.streams[0].title?.includes(expectedEpisode), `wrong episode for ${id}`);
    }

    for (const id of ["mal:invalid", "mal:9901", "anilist:9902", "kitsu:9903"]) {
      const result = (await addonInterface.get("stream", "series", id)) as { streams: Stream[] };
      assert.deepEqual(result, { streams: [] }, `expected safe empty result for ${id}`);
    }
  } finally {
    restoreFetch();
  }
});
