export type FetchHandler = (url: URL, init: RequestInit) => Response | Promise<Response>;

function toUrl(input: Parameters<typeof fetch>[0]): URL {
  if (typeof input === "string") return new URL(input);
  if (input instanceof URL) return input;
  return new URL(input.url);
}

export function installFetchStub(handler: FetchHandler): () => void {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => handler(toUrl(input), init ?? {})) as typeof fetch;
  return () => {
    globalThis.fetch = originalFetch;
  };
}

export function mockResponse(body: unknown, status = 200, url = ""): Response {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    text: async () => payload,
    json: async () => JSON.parse(payload),
  } as Response;
}

export function requestJson(init: RequestInit): Record<string, any> {
  return JSON.parse(String(init.body ?? "{}"));
}

export function anixartRelease(
  id: number,
  titleOriginal: string,
  titleAlt: string,
  titleRu: string,
  year: number,
  episodesTotal = 25
) {
  return {
    id,
    title_original: titleOriginal,
    title_alt: titleAlt,
    title_ru: titleRu,
    year: String(year),
    episodes_total: episodesTotal,
  };
}
