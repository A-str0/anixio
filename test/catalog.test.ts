import assert from "node:assert/strict";
import { test } from "node:test";
import { toCatalogMetas } from "../src/imdb";
import { anixartRelease, installFetchStub, mockResponse, requestJson } from "./helpers";

test("catalog links a confident Toradora match and retains Anixart ID for an uncertain match", async () => {
  const toradora = anixartRelease(631, "Toradora!", "Toradora!", "Торадора!", 2008);
  const uncertain = anixartRelease(98765, "Naruto Shippuden", "Naruto Shippuden", "Наруто: Ураганные хроники", 2007);

  const restoreFetch = installFetchStub(async (url, init) => {
    if (url.hostname === "graphql.anilist.co") {
      const variables = requestJson(init).variables ?? {};
      const data = Object.fromEntries(
        Object.entries(variables).map(([key, title]) => {
          const index = key.slice(1);
          return title === "Toradora!"
            ? [`p${index}`, { media: [{ title: { english: "Toradora!" } }] }]
            : [`p${index}`, { media: [] }];
        })
      );
      return mockResponse({ data });
    }

    if (url.hostname === "v3-cinemeta.strem.io") {
      const path = url.pathname.toLowerCase();
      if (path.includes("toradora")) {
        return mockResponse({
          metas: [{ id: "tt1279024", type: "series", name: "Toradora!", releaseInfo: "2008" }],
        });
      }

      if (path.includes("naruto")) {
        // A shared title token is deliberately too weak to establish an IMDb identity.
        return mockResponse({
          metas: [{ id: "tt9876500", type: "series", name: "Naruto Academy Days", releaseInfo: "2007" }],
        });
      }

      return mockResponse({ metas: [] });
    }

    throw new Error(`Unexpected fetch: ${url.href}`);
  });

  try {
    // Objective: preserve confident IMDb links while falling back when title evidence is uncertain.
    const metas = await toCatalogMetas([toradora, uncertain]);

    const toradoraMeta = metas.find((meta) => meta.id === "tt1279024");
    assert.ok(toradoraMeta, "Toradora should use its IMDb ID");
    assert.equal(toradoraMeta.name, "Toradora!");

    const fallbackMeta = metas.find((meta) => meta.id === `anixart:${uncertain.id}`);
    assert.ok(fallbackMeta, "uncertain title matches should retain the direct Anixart ID");
    assert.equal(metas.some((meta) => meta.id === "tt9876500"), false, "weak title evidence must not link the candidate IMDb page");
  } finally {
    restoreFetch();
  }
});
