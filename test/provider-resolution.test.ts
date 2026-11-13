import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveToAnixart } from "../src/resolve";
import { anixartRelease, installFetchStub, mockResponse, requestJson } from "./helpers";

const toradora = anixartRelease(631, "Toradora!", "Toradora!", "Торадора!", 2008);
const prismRondo = anixartRelease(20587, "Prism Rondo", "Love Through a Prism", "Любовь сквозь призму", 2025);
const nativeTitleOnly = anixartRelease(30001, "乙女の肖像", "乙女の肖像", "乙女の肖像", 2026);

function anilistMetadata(id: number, malId?: number) {
  if (malId === 4224 || id === 1001) {
    return {
      id: 1001,
      idMal: 4224,
      title: { romaji: "Toradora!", english: "Toradora!", native: "とらドラ！" },
      synonyms: ["Tiger x Dragon"],
      startDate: { year: 2008 },
    };
  }

  if (malId === 63019) {
    return {
      id: 2002,
      idMal: 63019,
      title: { romaji: "Prism Rondo", english: "Love Through a Prism", native: "プリズム輪舞曲" },
      synonyms: ["Prism Rondo"],
      startDate: { year: 2025 },
    };
  }

  if (id === 1002) {
    return {
      id: 1002,
      title: { romaji: null, english: null, native: "乙女の肖像" },
      synonyms: [],
      startDate: { year: 2026 },
    };
  }

  return null;
}

function searchResponse(query: string, isV2: boolean) {
  const normalized = query.toLowerCase();
  const releases = normalized.includes("toradora")
    ? [toradora]
    : normalized.includes("prism") || normalized.includes("love through")
      ? [prismRondo]
      : normalized.includes("乙女の肖像")
        ? [nativeTitleOnly]
      : [];

  return mockResponse(isV2 ? { code: 0, releases } : { code: 0, content: releases });
}

test("resolves MAL, AniList, and Kitsu IDs to matching Anixart releases", async () => {
  const restoreFetch = installFetchStub(async (url, init) => {
    if (url.hostname === "graphql.anilist.co") {
      const body = requestJson(init);
      const variables = body.variables ?? {};
      if ("s" in variables) {
        return mockResponse({ data: { Media: { title: { romaji: "Toradora!" } } } });
      }

      const malId = Number(variables.idMal ?? 0);
      const anilistId = Number(variables.id ?? 0);
      return mockResponse({ data: { Media: anilistMetadata(anilistId, malId) } });
    }

    if (url.hostname === "kitsu.io") {
      return mockResponse({
        data: {
          id: "2001",
          attributes: {
            canonicalTitle: "Prism Rondo",
            titles: { en: "Love Through a Prism", en_jp: "Prism Rondo", ja_jp: "プリズム輪舞曲" },
            abbreviatedTitles: ["Prism Rondo"],
            startDate: "2025-05-01",
          },
        },
      });
    }

    if (url.hostname === "api-s.anixsekai.com" && url.pathname.startsWith("/search/releases/")) {
      const isV2 = new Headers(init.headers).get("API-Version") === "v2";
      return searchResponse(String(requestJson(init).query ?? ""), isV2);
    }

    throw new Error(`Unexpected fetch: ${url.href}`);
  });

  try {
    assert.equal(await resolveToAnixart("series", "mal:4224"), 631);
    assert.equal(await resolveToAnixart("series", "mal:63019"), 20587);
    assert.equal(await resolveToAnixart("series", "anilist:1001"), 631);
    assert.equal(await resolveToAnixart("series", "anilist:1002"), 30001);
    assert.equal(await resolveToAnixart("series", "kitsu:2001"), 20587);
  } finally {
    restoreFetch();
  }
});
