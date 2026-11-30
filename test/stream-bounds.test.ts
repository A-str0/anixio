import assert from "node:assert/strict";
import { test } from "node:test";
import type { Stream } from "stremio-addon-sdk";
import { addonInterface } from "../src/addon";
import { STEP_TIMEOUT_MS } from "../src/utils";
import { installFetchStub, mockResponse } from "./helpers";

const RELEASE_ID = 7341;
const DUBBER_COUNT = 12;
const SOURCES_PER_DUBBER = 5;

test("stream handler bounds concurrent lookups and caps results at 50", async () => {
  let activeApiFetches = 0;
  let peakApiFetches = 0;

  const restoreFetch = installFetchStub(async (url) => {
    if (url.hostname === "api-s.anixsekai.com" && url.pathname.startsWith("/episode/")) {
      activeApiFetches++;
      peakApiFetches = Math.max(peakApiFetches, activeApiFetches);

      try {
        // One event-loop turn makes overlapping requests observable without network or timer dependence.
        await new Promise<void>((resolve) => setImmediate(resolve));

        const [, , releaseId, dubberId, sourceId] = url.pathname.split("/");
        if (!dubberId) {
          return mockResponse({
            code: 0,
            types: Array.from({ length: DUBBER_COUNT }, (_, index) => ({
              id: index + 1,
              name: `Dubber ${index + 1}`,
            })),
          });
        }

        if (!sourceId) {
          return mockResponse({
            code: 0,
            sources: Array.from({ length: SOURCES_PER_DUBBER }, (_, index) => ({
              id: Number(dubberId) * 100 + index + 1,
              name: `Source ${index + 1}`,
            })),
          });
        }

        return mockResponse({
          code: 0,
          episodes: [{
            position: 1,
            name: "Episode 1",
            url: `https://sibnet.test/${releaseId}/${dubberId}-${sourceId}`,
          }],
        });
      } finally {
        activeApiFetches--;
      }
    }

    if (url.hostname === "sibnet.test") {
      return mockResponse(`src: "/video${url.pathname}.mp4"`);
    }

    if (url.hostname === "video.sibnet.ru") {
      return mockResponse("", 200, `https://video.sibnet.ru${url.pathname}?direct=1`);
    }

    throw new Error(`Unexpected fetch: ${url.href}`);
  });

  try {
    // Objective: exercise the public addon stream route with 12 × 5 unique source fixtures.
    const result = (await addonInterface.get("stream", "series", `anixart:${RELEASE_ID}`)) as { streams: Stream[] };

    // The bounded resolver must overlap requests, never exceed eight workers, and cap 60 candidates at 50.
    assert.ok(peakApiFetches > 1, `expected overlapping API requests, observed peak ${peakApiFetches}`);
    assert.ok(peakApiFetches <= 8, `expected at most 8 concurrent API requests, observed ${peakApiFetches}`);
    assert.equal(result.streams.length, 50, "60 unique candidate streams should be capped at 50");
    assert.equal(new Set(result.streams.map((stream) => stream.url)).size, 50, "returned streams should be unique");
  } finally {
    restoreFetch();
  }
});

test("timed-out Anixart fetches keep worker slots occupied until they settle", async () => {
  let activeApiFetches = 0;
  let peakApiFetches = 0;
  let heldSourceFetches = 0;
  let queuedSourceFetches = 0;
  let signalInitialWorkers!: () => void;
  let releaseHeldFetches!: () => void;
  const initialWorkersStarted = new Promise<void>((resolve) => { signalInitialWorkers = resolve; });
  const heldFetchesReleased = new Promise<void>((resolve) => { releaseHeldFetches = resolve; });

  const restoreFetch = installFetchStub(async (url) => {
    if (url.hostname === "api-s.anixsekai.com" && url.pathname.startsWith("/episode/")) {
      activeApiFetches++;
      peakApiFetches = Math.max(peakApiFetches, activeApiFetches);

      try {
        const [, , releaseId, dubberId, sourceId] = url.pathname.split("/");
        if (!dubberId) {
          return mockResponse({
            code: 0,
            types: Array.from({ length: DUBBER_COUNT }, (_, index) => ({
              id: index + 1,
              name: `Dubber ${index + 1}`,
            })),
          });
        }

        if (!sourceId) {
          if (Number(dubberId) <= 8) {
            heldSourceFetches++;
            if (heldSourceFetches === 8) signalInitialWorkers();
            await heldFetchesReleased;
          } else {
            queuedSourceFetches++;
          }

          return mockResponse({
            code: 0,
            sources: [{ id: Number(dubberId) * 100 + 1, name: "Source 1" }],
          });
        }

        return mockResponse({
          code: 0,
          episodes: [{
            position: 1,
            name: "Episode 1",
            url: `https://sibnet.test/${releaseId}/${dubberId}-${sourceId}`,
          }],
        });
      } finally {
        activeApiFetches--;
      }
    }

    if (url.hostname === "sibnet.test") {
      return mockResponse(`src: "/video${url.pathname}.mp4"`);
    }

    if (url.hostname === "video.sibnet.ru") {
      return mockResponse("", 200, `https://video.sibnet.ru${url.pathname}?direct=1`);
    }

    throw new Error(`Unexpected fetch: ${url.href}`);
  });

  const request = addonInterface.get("stream", "series", `anixart:${RELEASE_ID}`) as Promise<{ streams: Stream[] }>;
  // Keep a rejection handler attached if the assertion fails before the request is awaited.
  const requestSettled = request.then(() => undefined, () => undefined);

  try {
    await initialWorkersStarted;
    await new Promise<void>((resolve) => setTimeout(resolve, STEP_TIMEOUT_MS + 100));

    assert.equal(heldSourceFetches, 8, "the first eight workers should be blocked with queued dubbers remaining");
    assert.ok(peakApiFetches <= 8, `timed-out requests must retain their worker slots, observed peak ${peakApiFetches}`);
  } finally {
    releaseHeldFetches();
    await requestSettled;
    restoreFetch();
  }

  await request;
  assert.ok(peakApiFetches <= 8, `active Anixart fetches must never exceed 8, observed peak ${peakApiFetches}`);
  assert.equal(queuedSourceFetches, DUBBER_COUNT - 8, "queued dubbers should proceed once timed-out requests settle");
});
