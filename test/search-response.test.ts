import assert from "node:assert/strict";
import test from "node:test";
import { catalogHandler } from "../src/catalog";
import { resolveToAnixart } from "../src/resolve";

const title = "Kusuriya no Hitorigoto";
const release = { id: 19276, title_original: title, year: "2023" };

for (const field of ["releases", "content"]) {
  test(`catalog and resolver accept Anixart ${field} without mixing in related titles`, async t => {
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path.includes("/meta/")) return Response.json({ meta: { name: title, year: "2023" } });
      if (path.includes("/search/releases/")) {
        return Response.json({
          code: 0,
          [field]: path.endsWith("/0") ? [release] : [],
          related: [{ ...release, id: 42 }],
        });
      }
      return Response.json({});
    });

    const args = { type: "series", id: "anixart_popular", extra: { search: title } };
    const result = await catalogHandler(args as Parameters<typeof catalogHandler>[0]);
    assert.deepEqual(result.metas.map(item => item.id), ["anixart:19276"]);
    assert.equal(await resolveToAnixart("series", "tt26743760:1:2"), 19276);
  });
}

test("resolver keeps page zero when page one is unavailable", async t => {
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const path = new URL(input).pathname;
    if (path.includes("/meta/")) return Response.json({ meta: { name: title, year: "2023" } });
    if (path.endsWith("/search/releases/0")) return Response.json({ code: 0, releases: [release] });
    if (path.endsWith("/search/releases/1")) return new Response("Unavailable", { status: 503 });
    return Response.json({});
  });
  assert.equal(await resolveToAnixart("series", "tt26743760:1:2"), 19276);
});
