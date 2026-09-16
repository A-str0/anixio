import { Anixart, FilterSortType } from "anixapi";
import type { Args, ContentType } from "stremio-addon-sdk";
import { toCatalogMetas, type AnixartRelease } from "./imdb";

const client = new Anixart({});
const CINEMETA_BASE = "https://v3-cinemeta.strem.io";

export async function catalogHandler(args: Args) {
  const { type, id, extra } = args;

  if (type !== "series" && type !== "movie") {
    return { metas: [] };
  }

  const skip = extra.skip || 0;
  const page = Math.floor(skip / 30);
  const search = extra.search as string | undefined;

  try {
    const releases: AnixartRelease[] = search
      ? await searchAnixartReleases(search)
      : await fetchAnixartCatalog(id, page);

    const metas = await toCatalogMetas(releases);

    // Поиск по каталогу может совпасть только с Cinemeta: добавляем и эти тайтлы,
    // иначе пользователь увидит пустую выдачу для аниме, которого нет в Anixart.
    if (search && metas.length === 0) {
      return { metas: await searchCinemeta(type as ContentType, search) };
    }

    return { metas, cacheMaxAge: 86400 };
  } catch (err) {
    console.error("Catalog error:", err);
    return { metas: [] };
  }
}

async function fetchAnixartCatalog(id: string, page: number): Promise<AnixartRelease[]> {
  switch (id) {
    case "anixart_popular":
      return (await client.endpoints.filter.filter(page, { sort: FilterSortType.SortPopular })).content || [];
    case "anixart_ongoing":
      return (await client.endpoints.filter.filter(page, { status_id: 2, sort: FilterSortType.SortPopular })).content || [];
    case "anixart_latest":
      return (await client.endpoints.filter.filter(page, { sort: FilterSortType.SortDateUpdate })).content || [];
    case "anixart_announce":
      return (await client.endpoints.filter.filter(page, { status_id: 3, sort: FilterSortType.SortPopular })).content || [];
    default:
      if (id.startsWith("anixart_genre_")) {
        const genreId = id.replace("anixart_genre_", "");
        return (await client.endpoints.filter.filter(page, { genres: [genreId], sort: FilterSortType.SortPopular })).content || [];
      }
      return [];
  }
}

async function searchAnixartReleases(query: string): Promise<AnixartRelease[]> {
  const seen = new Set<number>();
  const releases: AnixartRelease[] = [];

  const addResults = (content: AnixartRelease[]) => {
    for (const release of content) {
      if (!seen.has(release.id)) {
        seen.add(release.id);
        releases.push(release);
      }
    }
  };

  const searches = await Promise.allSettled([
    (async () => {
      for (let page = 0; page < 2; page++) {
        const result = await client.endpoints.search.releaseSearch(page, { page, query, searchBy: 0 });
        if (!result.content || result.content.length === 0) break;
        addResults(result.content);
      }
    })(),
    (async () => {
      for (let page = 0; page < 2; page++) {
        const result = await client.call<any, any>({
          path: `/search/releases/${page}`,
          method: "POST",
          json: { page, query, searchBy: 0 },
        });
        if (!result.content || result.content.length === 0) break;
        addResults(result.content);
      }
    })(),
  ]);

  for (const search of searches) {
    if (search.status === "rejected") {
      console.error("Anixart search failed:", search.reason);
    }
  }

  return releases;
}

async function searchCinemeta(type: ContentType, query: string) {
  try {
    const url = `${CINEMETA_BASE}/catalog/${type}/top/search=${encodeURIComponent(query)}.json`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!resp.ok) return [];
    const data = (await resp.json()) as { metas?: Array<{ id: string; type?: ContentType; name: string; poster?: string }> };

    return (data.metas || [])
      .filter((item) => item.id.startsWith("tt"))
      .slice(0, 30)
      .map((item) => ({
        id: item.id,
        type: item.type || type,
        name: item.name,
        poster: item.poster,
        posterShape: "regular" as const,
      }));
  } catch (err) {
    console.error("Cinemeta search failed:", err);
    return [];
  }
}
