"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.seasonFromTitle = seasonFromTitle;
exports.scoreRelease = scoreRelease;
exports.resolveToAnixart = resolveToAnixart;
const anixapi_1 = require("anixapi");
const client = new anixapi_1.Anixart({});
const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
function parseImdbId(id) {
    const match = id.match(/^(tt\d+)(?::(\d+):(\d+))?$/);
    if (!match)
        return null;
    return {
        baseId: match[1],
        season: match[2] ? parseInt(match[2], 10) : undefined,
        episode: match[3] ? parseInt(match[3], 10) : undefined,
    };
}
async function fetchCinemetaMeta(type, imdbId) {
    try {
        const url = `${CINEMETA_BASE}/meta/${type}/${imdbId}.json`;
        const resp = await fetch(url);
        if (!resp.ok)
            return null;
        const data = (await resp.json());
        const name = data.meta?.name;
        if (!name)
            return null;
        const year = data.meta?.year || data.meta?.releaseInfo || null;
        return { name, year: year ? parseInt(year, 10) || null : null };
    }
    catch {
        return null;
    }
}
function normalize(t) {
    return t.toLowerCase().replace(/[^a-zа-яё0-9]/g, "");
}
/**
 * Номер сезона, выраженный в названии релиза.
 *
 * У Anixart есть поле `season`, но это квартал показа (1–4), а не сезон тайтла:
 * у Death Note (2006) там 4, у TV-фильма Death Note: Rewrite — 1.
 * Полагаться на него нельзя, сезон берём только из названия.
 */
function seasonFromTitle(title) {
    if (!title)
        return null;
    const word = title.match(/(?:season|сезон)\s*(\d{1,2})/i);
    if (word)
        return parseInt(word[1], 10);
    const ordinal = title.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+(?:season|part)\b/i);
    if (ordinal)
        return parseInt(ordinal[1], 10);
    const kub = title.match(/\b(\d{1,2})\s*(?:куб|го\s+сезон)/i);
    if (kub)
        return parseInt(kub[1], 10);
    const trailing = title.trim().match(/\b(\d{1,2})$/);
    if (trailing) {
        const value = parseInt(trailing[1], 10);
        if (value >= 2 && value <= 9)
            return value;
    }
    const roman = romanSeason(title);
    if (roman !== null)
        return roman;
    return null;
}
/** Римские номера сезонов: «Mushoku Tensei II», «... Season III». */
const ROMAN_SEASONS = { II: 2, III: 3, IV: 4, V: 5, VI: 6 };
function romanSeason(title) {
    const match = title.match(/(?:^|[\s:,.(-])([IV]+)(?=$|[\s:,.)-])/);
    return match ? ROMAN_SEASONS[match[1].toUpperCase()] ?? null : null;
}
/**
 * Релизы-выжимки и спецвыпуски не являются сезоном: у «Jujutsu Kaisen 2nd Season
 * Recap» 2 серии вместо 23, но по названию он неотличим от настоящего сезона 2.
 */
function isSideContent(release) {
    const titles = [release.title_original, release.title_alt, release.title_ru].filter(Boolean);
    return titles.some((title) => /(?:^|[\s:.(-])(?:recap|рекап|special|спецвыпуск|ova|oad|pv|preview|превью)(?:$|[\s:.):])/i.test(title));
}
function releaseSeasonOf(release) {
    const titles = [release.title_original, release.title_alt, release.title_ru].filter(Boolean);
    for (const title of titles) {
        const season = seasonFromTitle(title);
        if (season !== null)
            return season;
    }
    return null;
}
function seasonPattern(season) {
    if (!season || season <= 1)
        return null;
    return new RegExp(`(?:^|[^a-zа-яё0-9])${season}(?:$|[^a-zа-яё0-9])|` +
        `season\\s*${season}|` +
        `[RSrs]${season}(?:$|[^a-zа-яё0-9])|` +
        `${season}(?:nd|rd|th|й|я|е)`, "i");
}
function scoreRelease(searchTitle, release, season, year) {
    let nameScore = 0;
    const sp = seasonPattern(season);
    const names = [release.title_ru, release.title_original, release.title_alt].filter(Boolean);
    for (const name of names) {
        const nt = normalize(searchTitle);
        const nr = normalize(name);
        if (nt === nr) {
            nameScore = Math.max(nameScore, 100);
        }
        else if (nr.length >= nt.length && nr.includes(nt)) {
            nameScore = Math.max(nameScore, 85);
        }
        else if (nt.length >= nr.length && nt.includes(nr)) {
            nameScore = Math.max(nameScore, 70);
        }
        else {
            const searchWords = searchTitle.toLowerCase().split(/[^a-zа-яё0-9]+/).filter((w) => w.length > 3);
            const matched = searchWords.filter((w) => nr.includes(w));
            if (matched.length >= searchWords.length * 0.7) {
                nameScore = Math.max(nameScore, 50 + matched.length * 10);
            }
        }
    }
    if (nameScore === 0)
        return 0;
    let score = nameScore;
    // Сезон ищем только в названии: release.season — это квартал показа.
    const releaseSeason = releaseSeasonOf(release);
    if (season && season > 1) {
        if (releaseSeason === season || names.some((name) => sp && sp.test(name))) {
            score += 45;
        }
    }
    else if (releaseSeason !== null && releaseSeason > 1) {
        // Просят первый сезон, а релиз помечен как продолжение — это другой сезон.
        score -= 40;
    }
    if (season && isSideContent(release))
        score -= 60;
    const releaseYear = parseInt(release.year, 10);
    if (year && !Number.isNaN(releaseYear)) {
        if (releaseYear === year) {
            score += 10;
        }
        else if (season && season > 1 && releaseYear > year) {
            // Продолжение вышло позже оригинала — это ожидаемо.
            score += 15;
        }
        else {
            // Релиз другого года — почти всегда другой тайтл: фильм 2020 против
            // TV-сериала 2019 с тем же названием.
            score -= 20;
        }
    }
    return score;
}
async function searchCandidates(query, year) {
    const seen = new Set();
    const results = [];
    const addResults = (content) => {
        for (const r of content) {
            if (!seen.has(r.id)) {
                seen.add(r.id);
                results.push(r);
            }
        }
    };
    const trySearch = async (q) => {
        const [v2, v1] = await Promise.allSettled([
            (async () => {
                const items = [];
                for (let page = 0; page < 2; page++) {
                    const r = await client.endpoints.search.releaseSearch(page, {
                        page,
                        query: q,
                        searchBy: 0,
                    });
                    if (!r.content || r.content.length === 0)
                        break;
                    items.push(...r.content);
                }
                return items;
            })(),
            (async () => {
                const items = [];
                for (let page = 0; page < 2; page++) {
                    const r = await client.call({
                        path: `/search/releases/${page}`,
                        method: "POST",
                        json: { page, query: q, searchBy: 0 },
                    });
                    if (!r.content || r.content.length === 0)
                        break;
                    items.push(...r.content);
                }
                return items;
            })(),
        ]);
        if (v2.status === "fulfilled")
            addResults(v2.value);
        if (v1.status === "fulfilled")
            addResults(v1.value);
        return results.length > 0;
    };
    if (await trySearch(query)) {
        // Romans могут быть с подзаголовком спин-оффа («Sousou no Frieren: ●● no
        // Mahou») — ищем и короткую форму, иначе основной релиз останется без
        // точного совпадения и победит спин-офф.
        const colonIdx = query.indexOf(":");
        if (colonIdx > 2) {
            const shortQuery = query.substring(0, colonIdx).trim();
            if (shortQuery.length >= 3)
                await trySearch(shortQuery);
        }
        return results;
    }
    const dashIdx = query.indexOf(" - ");
    if (dashIdx > 0) {
        const shortQuery = query.substring(0, dashIdx).trim();
        if (await trySearch(shortQuery))
            return results;
    }
    return results;
}
function titleVariations(title) {
    if (!title)
        return [];
    const variations = new Set([title]);
    const colonIdx = title.indexOf(":");
    if (colonIdx > 0) {
        variations.add(title.substring(0, colonIdx).trim());
    }
    if (title.toLowerCase().startsWith("the ")) {
        variations.add(title.substring(4));
    }
    return [...variations];
}
async function fetchAnilistRomaji(title) {
    try {
        const resp = await fetch("https://graphql.anilist.co", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                query: `query($s: String){Media(search:$s,type:ANIME){title{romaji}}}`,
                variables: { s: title },
            }),
        });
        if (!resp.ok)
            return null;
        const data = (await resp.json());
        return data?.data?.Media?.title?.romaji || null;
    }
    catch {
        return null;
    }
}
/**
 * Кэш соответствий IMDb → Anixart: резолвинг дорогое (Cinemeta + AniList +
 * до четырёх запросов к поиску Anixart), а серию просят за один просмотр много раз.
 */
const RESOLVE_TTL_MS = 6 * 60 * 60 * 1000;
const RESOLVE_CACHE_SIZE = 3000;
const resolveCache = new Map();
async function resolveToAnixart(type, id) {
    const cacheKey = `${type}:${id}`;
    const cached = resolveCache.get(cacheKey);
    if (cached && cached.expires > Date.now())
        return cached.id;
    const resolved = await lookupAnixart(type, id);
    if (resolveCache.size >= RESOLVE_CACHE_SIZE) {
        const oldest = resolveCache.keys().next().value;
        if (oldest !== undefined)
            resolveCache.delete(oldest);
    }
    resolveCache.set(cacheKey, { id: resolved, expires: Date.now() + RESOLVE_TTL_MS });
    return resolved;
}
async function lookupAnixart(type, id) {
    const parsed = parseImdbId(id);
    if (!parsed)
        return null;
    const meta = await fetchCinemetaMeta(type, parsed.baseId);
    if (!meta)
        return null;
    // Если страница Cinemeta сама по себе один сезон ("... 2nd Season"), то Stremio
    // просит сезон 1 внутри неё, а в Anixart этот релиз помечен вторым сезоном.
    const absoluteSeason = seasonFromTitle(meta.name) ?? parsed.season;
    const romaji = await fetchAnilistRomaji(meta.name);
    const searchQuery = romaji || meta.name;
    const candidates = await searchCandidates(searchQuery, meta.year);
    if (candidates.length === 0)
        return null;
    let bestId = null;
    let bestScore = 0;
    let bestEpisodes = -1;
    const queries = [...new Set([romaji, ...titleVariations(meta.name), ...titleVariations(romaji)].filter(Boolean))];
    for (const q of queries) {
        for (const r of candidates) {
            const score = scoreRelease(q, r, absoluteSeason, meta.year);
            if (score <= 0)
                continue;
            // При равных оценках берём релиз с бо́льшим числом серий: настоящих серий
            // в сезоне всегда больше, чем в рекапе или спецвыпуске.
            const episodes = Number(r.episodes_total) || 0;
            if (score > bestScore || (score === bestScore && episodes > bestEpisodes)) {
                bestScore = score;
                bestId = r.id;
                bestEpisodes = episodes;
            }
        }
    }
    // Совпадения нет — лучше отдать пустой ответ, чем присвоить чужому тайтлу
    // серии из аниме, найденного «первым попавшимся».
    return bestScore >= 60 ? bestId : null;
}
