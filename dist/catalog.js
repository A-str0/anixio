"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.catalogHandler = catalogHandler;
const anixapi_1 = require("anixapi");
const imdb_1 = require("./imdb");
const client = new anixapi_1.Anixart({});
const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
async function catalogHandler(args) {
    const { type, id, extra } = args;
    if (type !== "series" && type !== "movie") {
        return { metas: [] };
    }
    const skip = extra.skip || 0;
    const page = Math.floor(skip / 30);
    const search = extra.search;
    try {
        const releases = search
            ? await searchAnixartReleases(search)
            : await fetchAnixartCatalog(id, page);
        const metas = await (0, imdb_1.toCatalogMetas)(releases);
        // Поиск по каталогу может совпасть только с Cinemeta: добавляем и эти тайтлы,
        // иначе пользователь увидит пустую выдачу для аниме, которого нет в Anixart.
        if (search && metas.length === 0) {
            return { metas: await searchCinemeta(type, search) };
        }
        return { metas, cacheMaxAge: 86400 };
    }
    catch (err) {
        console.error("Catalog error:", err);
        return { metas: [] };
    }
}
async function fetchAnixartCatalog(id, page) {
    switch (id) {
        case "anixart_popular":
            return (await client.endpoints.filter.filter(page, { sort: anixapi_1.FilterSortType.SortPopular })).content || [];
        case "anixart_ongoing":
            return (await client.endpoints.filter.filter(page, { status_id: 2, sort: anixapi_1.FilterSortType.SortPopular })).content || [];
        case "anixart_latest":
            return (await client.endpoints.filter.filter(page, { sort: anixapi_1.FilterSortType.SortDateUpdate })).content || [];
        case "anixart_announce":
            return (await client.endpoints.filter.filter(page, { status_id: 3, sort: anixapi_1.FilterSortType.SortPopular })).content || [];
        default:
            if (id.startsWith("anixart_genre_")) {
                const genreId = id.replace("anixart_genre_", "");
                return (await client.endpoints.filter.filter(page, { genres: [genreId], sort: anixapi_1.FilterSortType.SortPopular })).content || [];
            }
            return [];
    }
}
async function searchAnixartReleases(query) {
    const seen = new Set();
    const releases = [];
    const addResults = (content) => {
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
                if (!result.content || result.content.length === 0)
                    break;
                addResults(result.content);
            }
        })(),
        (async () => {
            for (let page = 0; page < 2; page++) {
                const result = await client.call({
                    path: `/search/releases/${page}`,
                    method: "POST",
                    json: { page, query, searchBy: 0 },
                });
                if (!result.content || result.content.length === 0)
                    break;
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
async function searchCinemeta(type, query) {
    try {
        const url = `${CINEMETA_BASE}/catalog/${type}/top/search=${encodeURIComponent(query)}.json`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!resp.ok)
            return [];
        const data = (await resp.json());
        return (data.metas || [])
            .filter((item) => item.id.startsWith("tt"))
            .slice(0, 30)
            .map((item) => ({
            id: item.id,
            type: item.type || type,
            name: item.name,
            poster: item.poster,
            posterShape: "regular",
        }));
    }
    catch (err) {
        console.error("Cinemeta search failed:", err);
        return [];
    }
}
