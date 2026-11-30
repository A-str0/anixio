"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.seasonFromTitle = seasonFromTitle;
exports.scoreRelease = scoreRelease;
exports.resolveToAnixart = resolveToAnixart;
const anixapi_1 = require("anixapi");
const utils_1 = require("./utils");
const client = new anixapi_1.Anixart({});
const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
// The romaji lookup only refines the search query (meta.name is the fallback), so a stalled
// AniList must not eat the budget of the Anixart search that actually matters.
const ANILIST_TIMEOUT_MS = 3_000;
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
function isTransientProviderStatus(status) {
    return status === 408 || status === 429 || status >= 500;
}
function parseAnimeProviderId(id) {
    const match = id.match(/^(mal|anilist|kitsu):(\d+)(?::(\d+):(\d+))?$/);
    if (!match || Number(match[2]) <= 0)
        return null;
    return {
        provider: match[1],
        baseId: match[2],
        season: match[3] ? Number(match[3]) : undefined,
        episode: match[4] ? Number(match[4]) : undefined,
    };
}
function uniqueTitles(values) {
    const titles = [];
    const seen = new Set();
    for (const value of values) {
        if (typeof value !== "string")
            continue;
        const title = value.trim();
        const key = normalize(title);
        if (!title || !key || seen.has(key))
            continue;
        seen.add(key);
        titles.push(title);
    }
    return titles;
}
function parseYear(value) {
    if (typeof value === "number" && Number.isInteger(value) && value > 0)
        return value;
    const match = String(value ?? "").match(/\b\d{4}\b/);
    return match ? Number(match[0]) : null;
}
async function fetchAnilistMetadata(provider, id) {
    const isMal = provider === "mal";
    const selector = isMal ? "idMal: $idMal" : "id: $id";
    const variable = isMal ? "idMal" : "id";
    const query = `query($${variable}: Int!){Media(${selector},type:ANIME){title{romaji english native} synonyms startDate{year}}}`;
    const resp = await fetch("https://graphql.anilist.co", {
        method: "POST",
        signal: AbortSignal.timeout(utils_1.STEP_TIMEOUT_MS),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables: { [variable]: Number(id) } }),
    });
    if (!resp.ok) {
        if (isTransientProviderStatus(resp.status))
            throw new Error(`AniList request failed: ${resp.status}`);
        return null;
    }
    const data = (await resp.json());
    if (data?.errors?.length)
        throw new Error("AniList GraphQL request failed");
    const media = data?.data?.Media;
    if (!media)
        return null;
    const titles = uniqueTitles([
        media.title?.romaji,
        media.title?.english,
        media.title?.native,
        ...(Array.isArray(media.synonyms) ? media.synonyms : []),
    ]);
    return titles.length > 0 ? { titles, year: parseYear(media.startDate?.year) } : null;
}
async function fetchKitsuMetadata(id) {
    const resp = await fetch(`https://kitsu.io/api/edge/anime/${id}`, {
        signal: AbortSignal.timeout(utils_1.STEP_TIMEOUT_MS),
    });
    if (!resp.ok) {
        if (isTransientProviderStatus(resp.status))
            throw new Error(`Kitsu request failed: ${resp.status}`);
        return null;
    }
    const data = (await resp.json());
    const attributes = data?.data?.attributes;
    if (!attributes)
        return null;
    const alternateTitles = attributes.titles && typeof attributes.titles === "object"
        ? Object.values(attributes.titles)
        : [];
    const titles = uniqueTitles([
        attributes.canonicalTitle,
        ...alternateTitles,
        ...(Array.isArray(attributes.abbreviatedTitles) ? attributes.abbreviatedTitles : []),
    ]);
    return titles.length > 0 ? { titles, year: parseYear(attributes.startDate) } : null;
}
async function fetchCinemetaMeta(type, imdbId) {
    const url = `${CINEMETA_BASE}/meta/${type}/${imdbId}.json`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(utils_1.STEP_TIMEOUT_MS) });
    if (!resp.ok) {
        if (isTransientProviderStatus(resp.status))
            throw new Error(`Cinemeta request failed: ${resp.status}`);
        return null;
    }
    const data = (await resp.json());
    const name = data.meta?.name;
    if (!name)
        return null;
    const year = data.meta?.year || data.meta?.releaseInfo || null;
    return { name, year: year ? parseInt(year, 10) || null : null };
}
function normalize(t) {
    return t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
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
    let hadSearchFailure = false;
    const addResults = (content) => {
        for (const r of content) {
            if (!seen.has(r.id)) {
                seen.add(r.id);
                results.push(r);
            }
        }
    };
    // anixapi does not forward AbortSignal, so each search leg is bounded by withTimeout and a
    // failed or stalled leg simply contributes no results.
    const trySearch = async (q) => {
        const [v2, v1] = await Promise.all([
            (0, utils_1.withTimeout)((async () => {
                const items = [];
                for (let page = 0; page < 2; page++) {
                    const r = await client.endpoints.search.releaseSearch(page, {
                        page,
                        query: q,
                        searchBy: 0,
                    }, { throwOnApiError: true });
                    if (!r.content || r.content.length === 0)
                        break;
                    items.push(...r.content);
                }
                return items;
            })(), utils_1.STEP_TIMEOUT_MS, null, `anixart search v2 "${q}"`),
            (0, utils_1.withTimeout)((async () => {
                const items = [];
                for (let page = 0; page < 2; page++) {
                    const r = await client.call({
                        path: `/search/releases/${page}`,
                        method: "POST",
                        json: { page, query: q, searchBy: 0 },
                        throwOnApiError: true,
                    });
                    if (!r.content || r.content.length === 0)
                        break;
                    items.push(...r.content);
                }
                return items;
            })(), utils_1.STEP_TIMEOUT_MS, null, `anixart search v1 "${q}"`),
        ]);
        if (v2 === null || v1 === null)
            hadSearchFailure = true;
        if (v2)
            addResults(v2);
        if (v1)
            addResults(v1);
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
        return { candidates: results, hadSearchFailure };
    }
    const dashIdx = query.indexOf(" - ");
    if (dashIdx > 0) {
        const shortQuery = query.substring(0, dashIdx).trim();
        if (await trySearch(shortQuery))
            return { candidates: results, hadSearchFailure };
    }
    return { candidates: results, hadSearchFailure };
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
    const resp = await fetch("https://graphql.anilist.co", {
        method: "POST",
        signal: AbortSignal.timeout(ANILIST_TIMEOUT_MS),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            query: `query($s: String){Media(search:$s,type:ANIME){title{romaji}}}`,
            variables: { s: title },
        }),
    });
    if (!resp.ok) {
        if (isTransientProviderStatus(resp.status))
            throw new Error(`AniList request failed: ${resp.status}`);
        return null;
    }
    const data = (await resp.json());
    if (data?.errors?.length)
        throw new Error("AniList GraphQL request failed");
    return data?.data?.Media?.title?.romaji || null;
}
/**
 * Кэш соответствий внешних ID → Anixart: резолвинг требует запросов к
 * провайдеру метаданных и поиска Anixart, а эпизоды сериала просят много раз.
 */
const RESOLVE_TTL_MS = 6 * 60 * 60 * 1000;
const RESOLVE_CACHE_SIZE = 3000;
const resolveCache = new Map();
async function resolveToAnixart(type, id) {
    const cacheKey = `${type}:${id}`;
    const cached = resolveCache.get(cacheKey);
    if (cached && cached.expires > Date.now())
        return cached.id;
    let resolved;
    try {
        resolved = await lookupAnixart(type, id);
    }
    catch {
        // Do not cache provider or network failures as long-lived negative results.
        return null;
    }
    if (resolveCache.size >= RESOLVE_CACHE_SIZE) {
        const oldest = resolveCache.keys().next().value;
        if (oldest !== undefined)
            resolveCache.delete(oldest);
    }
    resolveCache.set(cacheKey, { id: resolved, expires: Date.now() + RESOLVE_TTL_MS });
    return resolved;
}
async function lookupAnixart(type, id) {
    const imdbId = parseImdbId(id);
    const providerId = imdbId ? null : parseAnimeProviderId(id);
    let metadata;
    let absoluteSeason;
    let hadSearchFailure = false;
    if (imdbId) {
        const meta = await fetchCinemetaMeta(type, imdbId.baseId);
        if (!meta)
            return null;
        // Cinemeta can represent one absolute season as season 1.
        absoluteSeason = seasonFromTitle(meta.name) ?? imdbId.season;
        const romaji = await fetchAnilistRomaji(meta.name);
        metadata = { titles: uniqueTitles([romaji, meta.name]), year: meta.year };
    }
    else {
        if (!providerId)
            return null;
        metadata = providerId.provider === "kitsu"
            ? await fetchKitsuMetadata(providerId.baseId)
            : await fetchAnilistMetadata(providerId.provider, providerId.baseId);
        if (!metadata)
            return null;
        absoluteSeason = seasonFromTitle(metadata.titles[0]) ?? providerId.season;
    }
    if (metadata.titles.length === 0)
        return null;
    const candidateById = new Map();
    for (const title of metadata.titles.slice(0, 6)) {
        const search = await searchCandidates(title, metadata.year);
        hadSearchFailure ||= search.hadSearchFailure;
        for (const candidate of search.candidates)
            candidateById.set(candidate.id, candidate);
        if (search.candidates.some((candidate) => scoreRelease(title, candidate, absoluteSeason, metadata.year) >= 60)) {
            break;
        }
    }
    const candidates = [...candidateById.values()];
    if (candidates.length === 0) {
        if (hadSearchFailure)
            throw new Error("Anixart search failed");
        return null;
    }
    let bestId = null;
    let bestScore = 0;
    let bestEpisodes = -1;
    const queries = uniqueTitles(metadata.titles.flatMap(titleVariations));
    for (const q of queries) {
        for (const r of candidates) {
            const score = scoreRelease(q, r, absoluteSeason, metadata.year);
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
    if (bestScore < 60 && hadSearchFailure)
        throw new Error("Anixart search failed");
    return bestScore >= 60 ? bestId : null;
}
