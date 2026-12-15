import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { KodikParser } from "anixapi";
import { streamHandler } from "../src/stream";

const args = { type: "series", id: "anixart:19276:1:2" } as const;
const url = "https://kodik.example/player";
const mp4 = "//video.example/clip.mp4?quality=1080";
const links = { "1080": [{ src: "" }, { src: mp4 }] };

function mockEpisodes(t: TestContext, count: number, sources: (id: number) => Promise<Response>) {
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const [, dubber, source] = new URL(input).pathname.split("/episode/19276")[1].split("/");
    if (!dubber) return Response.json({
      code: 0,
      types: Array.from({ length: count }, (_, i) => ({ id: i + 1, name: "Dub " + (i + 1) })),
    });
    if (!source) return sources(Number(dubber));
    return Response.json({ code: 0, episodes: [
      { position: 1, url: url + "/wrong" },
      { position: 2, url: url + source },
    ] });
  });
}
const available = (id = 1) => Response.json({ code: 0, sources: [{ id, name: "Kodik" }] });

test("resolve before discovery finishes, deduplicate URLs and prefer original dubber order", async t => {
  const slow = Promise.withResolvers<Response>();
  mockEpisodes(t, 2, async id => id === 1 ? slow.promise : available());
  const parser = t.mock.method(KodikParser, "getDirectLinks", async () => {
    slow.resolve(available());
    return links;
  });
  const result = await streamHandler(args);
  assert.equal(parser.mock.callCount(), 1);
  assert.equal(parser.mock.calls[0].arguments[0], url + "1");
  assert.deepEqual(result.streams, [{
    name: "Anixart", title: "Dub 1 | Kodik (1080p)", url: "https:" + mp4,
    behaviorHints: { group: "1" },
  }]);
});

test("a 429 stops new discovery only for the current request and retains existing results", async t => {
  let limited = true;
  const requested: number[] = [];
  const firstResult = Promise.withResolvers<void>();
  mockEpisodes(t, 8, async id => {
    requested.push(id);
    if (!limited) return available();
    if (id === 1) return available();
    await firstResult.promise;
    return new Response("Rate limited", { status: 429 });
  });
  t.mock.method(KodikParser, "getDirectLinks", async () => {
    firstResult.resolve();
    return links;
  });
  assert.equal((await streamHandler(args)).streams.length, 1);
  assert.ok(requested.length < 8);
  requested.length = 0;
  limited = false;
  assert.equal((await streamHandler(args)).streams.length, 1);
  assert.equal(requested.length, 8);
});

test("a failed provider does not discard another dubber's stream", async t => {
  mockEpisodes(t, 2, async id => available(id));
  t.mock.method(KodikParser, "getDirectLinks", async (input: string) => {
    if (input === url + "1") throw new Error("provider unavailable");
    return links;
  });
  const { streams } = await streamHandler(args);
  assert.deepEqual(streams.map(s => s.behaviorHints?.group), ["2"]);
});

test("do not invent playable results when every provider returns null", async t => {
  mockEpisodes(t, 2, async id => available(id));
  t.mock.method(KodikParser, "getDirectLinks", async () => null);
  assert.deepEqual(await streamHandler(args), { streams: [] });
});

test("late results cannot displace streams ready before the deadline", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1 });
  mockEpisodes(t, 2, async id => available(id));
  const stalled = Promise.withResolvers<null>();
  t.mock.method(KodikParser, "getDirectLinks", async (input: string) =>
    input === url + "1" ? stalled.promise : links);
  const pending = streamHandler(args);
  await new Promise<void>(resolve => setImmediate(resolve));
  t.mock.timers.tick(20_000);
  const result = await pending;
  stalled.resolve(null);
  assert.deepEqual(result.streams.map(s => s.behaviorHints?.group), ["2"]);
});
