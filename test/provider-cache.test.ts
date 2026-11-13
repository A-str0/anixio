import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveToAnixart } from "../src/resolve";
import { anixartRelease, installFetchStub, mockResponse, requestJson } from "./helpers";

test("retries provider metadata after a transient failure", async () => {
  let providerAttempts = 0;
  const toradora = anixartRelease(631, "Toradora!", "Toradora!", "Торадора!", 2008);
  const restoreFetch = installFetchStub(async (url, init) => {
    if (url.hostname === "graphql.anilist.co") {
      providerAttempts++;
      if (providerAttempts === 1) return mockResponse({ errors: ["temporary failure"] }, 503);

      const variables = requestJson(init).variables ?? {};
      assert.equal(variables.idMal, 987654);
      return mockResponse({
        data: {
          Media: {
            title: { romaji: "Toradora!", english: "Toradora!", native: "とらドラ！" },
            synonyms: ["Tiger x Dragon"],
            startDate: { year: 2008 },
          },
        },
      });
    }

    if (url.hostname === "api-s.anixsekai.com" && url.pathname.startsWith("/search/releases/")) {
      const query = String(requestJson(init).query ?? "").toLowerCase();
      const releases = query.includes("toradora") ? [toradora] : [];
      const isV2 = new Headers(init.headers).get("API-Version") === "v2";
      return mockResponse(isV2 ? { code: 0, releases } : { code: 0, content: releases });
    }

    throw new Error(`Unexpected fetch: ${url.href}`);
  });

  try {
    assert.equal(await resolveToAnixart("series", "mal:987654"), null);
    assert.equal(await resolveToAnixart("series", "mal:987654"), 631);
    assert.equal(providerAttempts, 2);
  } finally {
    restoreFetch();
  }
});

test("retries Anixart search after a transient failure", async () => {
  let searchAttempts = 0;
  const toradora = anixartRelease(631, "Toradora!", "Toradora!", "Торадора!", 2008);
  const restoreFetch = installFetchStub(async (url, init) => {
    if (url.hostname === "graphql.anilist.co") {
      return mockResponse({
        data: {
          Media: {
            title: { romaji: "Toradora!", english: "Toradora!", native: "とらドラ！" },
            synonyms: ["Tiger x Dragon"],
            startDate: { year: 2008 },
          },
        },
      });
    }

    if (url.hostname === "api-s.anixsekai.com" && url.pathname.startsWith("/search/releases/")) {
      searchAttempts++;
      const query = String(requestJson(init).query ?? "").toLowerCase();
      if (searchAttempts <= 2) return mockResponse({ code: 1, error: "temporary failure" }, 503);

      const releases = query.includes("toradora") ? [toradora] : [];
      const isV2 = new Headers(init.headers).get("API-Version") === "v2";
      return mockResponse(isV2 ? { code: 0, releases } : { code: 0, content: releases });
    }

    throw new Error(`Unexpected fetch: ${url.href}`);
  });

  try {
    assert.equal(await resolveToAnixart("series", "mal:987655"), null);
    assert.equal(await resolveToAnixart("series", "mal:987655"), 631);
    assert.ok(searchAttempts > 2);
  } finally {
    restoreFetch();
  }
});
