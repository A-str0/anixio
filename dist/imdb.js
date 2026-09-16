"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.titleMatchScore = titleMatchScore;
exports.scoreLink = scoreLink;
exports.findImdbLink = findImdbLink;
exports.toCatalogMetas = toCatalogMetas;
const utils_1 = require("./utils");
const resolve_1 = require("./resolve");
const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
const ANILIST_GRAPHQL = "https://graphql.anilist.co";
const HIT_TTL_MS = 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_SIZE = 4000;
const CONCURRENCY = 6;
/** Нужно реальное совпадение названий: год сам по себе тайтл не находит. */
const MIN_TITLE_SCORE = 70;
const MIN_TOTAL_SCORE = 80;
const STRONG_SCORE = 100;
/**
 * Cinemeta ищет по всему названию, поэтому «Jujutsu Kaisen 2nd Season» и
 * «Wedding Season» кажутся похожими: слово season носитель, а не название.
 */
const GENERIC_TOKENS = new Set([
    "season", "series", "movie", "film", "the", "and", "for", "with", "part",
    "special", "ova", "oad", "arc", "stage", "live", "action", "episode",
]);
const linkCache = new Map();
const anilistCache = new Map();
function normalize(text) {
    return text.toLowerCase().replace(/[^a-zа-яё0-9]/g, "");
}
function tokens(text) {
    return text
        .toLowerCase()
        .split(/[^a-zа-яё0-9]+/)
        .filter((word) => word.length >= 4 && !GENERIC_TOKENS.has(word));
}
function releaseYear(release) {
    const year = parseInt(release.year || "", 10);
    return Number.isNaN(year) ? null : year;
}
function itemYear(item) {
    const year = parseInt(item.releaseInfo || "", 10);
    return Number.isNaN(year) ? null : year;
}
/**
 * Насколько название Cinemeta совпадает с одним из названий релиза (0–100).
 * 0 означает «совпадения нет», и год уже не спасёт.
 */
function titleMatchScore(queryTitle, item) {
    const cmName = item.name || "";
    const cmNorm = normalize(cmName);
    const queryNorm = normalize(queryTitle);
    if (!cmNorm || !queryNorm)
        return 0;
    if (queryNorm === cmNorm)
        return 100;
    const shorter = queryNorm.length <= cmNorm.length ? queryNorm : cmNorm;
    const longer = queryNorm.length <= cmNorm.length ? cmNorm : queryNorm;
    if (longer.includes(shorter) && shorter.length / longer.length >= 0.75)
        return 90;
    if (longer.includes(shorter) && shorter.length >= 8)
        return 78;
    const queryTokens = tokens(queryTitle);
    const itemTokens = tokens(cmName);
    if (queryTokens.length === 0 || itemTokens.length === 0)
        return 0;
    const itemSet = new Set(itemTokens);
    const shared = queryTokens.filter((token) => itemSet.has(token));
    if (shared.length === 0)
        return 0;
    // Jaccard не даёт склеить тайтлы, которые делят только шаблонное хвостовое
    // «... in Another World»: у настоящих совпадений пересекается пол-названия.
    const union = new Set([...queryTokens, ...itemTokens]).size;
    const coverage = shared.length / queryTokens.length;
    const similarity = shared.length / union;
    const longest = Math.max(...shared.map((token) => token.length));
    if (similarity >= 0.5 && coverage >= 0.6)
        return 85;
    if (similarity >= 0.5 && longest >= 6)
        return 74;
    return 40;
}
/**
 * Совпадение по любому из названий релиза, включая английское из AniList:
 * Anixart хранит ромадзи, а Cinemeta — перевод, и без алиаса «A Silent Voice»
 * для «Eiga Koe no Katachi» не нашёлся бы.
 */
function bestTitleScore(aliases, item) {
    let best = 0;
    for (const alias of aliases)
        best = Math.max(best, titleMatchScore(alias, item));
    return best;
}
function scoreLink(release, item, position, aliases, preferred) {
    const titleScore = bestTitleScore(aliases, item);
    if (titleScore < MIN_TITLE_SCORE)
        return -100;
    let score = titleScore;
    const cmYear = itemYear(item);
    const relYear = releaseYear(release);
    const marker = (0, resolve_1.seasonFromTitle)(release.title_original) ?? (0, resolve_1.seasonFromTitle)(item.name);
    if (cmYear !== null && relYear !== null) {
        if (cmYear === relYear)
            score += 15;
        // Следующий сезон выходит позже оригинала — это не противоречие.
        else if (relYear > cmYear && (marker ?? 1) > 1)
            score += 10;
        else if (Math.abs(cmYear - relYear) <= 1)
            score += 5;
        else
            score -= 15;
    }
    if (item.type)
        score += item.type === preferred ? 5 : -15;
    score += position === 0 ? 10 : position === 1 ? 5 : 0;
    return score;
}
async function searchCinemeta(type, query) {
    const url = `${CINEMETA_BASE}/catalog/${type}/top/search=${encodeURIComponent(query)}.json`;
    try {
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!resp.ok)
            return [];
        const data = (await resp.json());
        return (data.metas || []).slice(0, 8);
    }
    catch {
        return [];
    }
}
/**
 * Английские названия из AniList одним пакетом.
 *
 * На страницу каталога (30 релизов) иначе уходило бы 30 запросов, а AniList
 * ограничивает частоту: 429 отвечает пустотой, и тайтл терял связку.
 * GraphQL умеет алиасованные поля, поэтому собираем до 10 поисков в один запрос.
 */
const ANILIST_BATCH = 10;
function anilistQuery(queries) {
    // Page/media вместо Media: Media — non-nullable поле, и один ненайденный
    // запрос обнулял бы весь пакет (HTTP 404). Page на пустой выдаче не ошибается.
    const fields = queries.map((_, i) => `p${i}: Page(perPage:1){ media(search: $s${i}, type: ANIME) { title { english } } }`);
    const variables = {};
    queries.forEach((query, i) => { variables[`s${i}`] = query; });
    return {
        query: `query(${queries.map((_, i) => `$s${i}: String`).join(",")}){${fields.join(" ")}}`,
        variables,
    };
}
/** Пакет не найден полностью (лимит/сеть) — null; пустые поля внутри — норма. */
async function anilistBatch(queries) {
    try {
        const resp = await fetch(ANILIST_GRAPHQL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(anilistQuery(queries)),
            signal: AbortSignal.timeout(10000),
        });
        if (!resp.ok)
            return null;
        const data = (await resp.json()).data;
        if (!data)
            return null;
        return queries.map((_, i) => data[`p${i}`]?.media?.[0]?.title?.english || null);
    }
    catch {
        return null;
    }
}
function rememberEnglish(title, english) {
    if (anilistCache.size >= CACHE_SIZE)
        anilistCache.clear();
    // Найденное держим сутки, пустой ответ — пять минут: возможно, нас просто
    // приложили лимитом, и через пару часов поиск стоит попробовать заново.
    const ttl = english ? HIT_TTL_MS : 5 * 60 * 1000;
    anilistCache.set(normalize(title), { english, expires: Date.now() + ttl });
}
function cachedEnglish(title) {
    if (!title)
        return undefined;
    const entry = anilistCache.get(normalize(title));
    return entry && entry.expires > Date.now() ? entry.english : undefined;
}
/**
 * Английское название из AniList для одного релиза (поиск в каталоге).
 *
 * Anixart хранит ромадзи, Cinemeta — перевод: «Shingeki no Kyojin» там не
 * найти (это «Attack on Titan»), поэтому без AniList связка теряется.
 */
async function fetchEnglishTitle(query) {
    const hit = cachedEnglish(query);
    if (hit !== undefined)
        return hit;
    const results = await anilistBatch([query]);
    const english = results ? results[0] : null;
    rememberEnglish(query, english);
    return english;
}
/**
 * Готовит английские названия для пачки релизов до того, как они понадобятся:
 * один запрос AniList на 10 релизов вместо десяти.
 */
async function prefetchEnglishTitles(releases) {
    const pending = [];
    for (const release of releases) {
        for (const title of [baseQueries(release)[0], stripPrefixes(baseQueries(release)[0] || "")]) {
            if (!title || title.length < 3)
                continue;
            if (cachedEnglish(title) !== undefined)
                continue;
            if (!pending.some((seen) => normalize(seen) === normalize(title)))
                pending.push(title);
        }
    }
    for (let i = 0; i < pending.length; i += ANILIST_BATCH) {
        const chunk = pending.slice(i, i + ANILIST_BATCH);
        const results = await anilistBatch(chunk);
        if (!results)
            return; // AniList недоступен: остальное дотянем поодиночке
        chunk.forEach((title, index) => rememberEnglish(title, results[index]));
    }
}
function baseQueries(release) {
    const raw = [release.title_original, release.title_alt?.split(/[,;]/)[0], release.title_ru];
    const seen = new Set();
    const queries = [];
    for (const value of raw) {
        const query = (value || "").trim();
        if (query.length < 3)
            continue;
        const key = normalize(query);
        if (!key || seen.has(key))
            continue;
        seen.add(key);
        queries.push(query);
    }
    return queries.slice(0, 2);
}
/**
 * «Jujutsu Kaisen 2nd Season» в Cinemeta живёт под «Jujutsu Kaisen»: сезоны
 * часто объединены в одну страницу, поэтому ищем и без пометки сезона.
 */
function stripSeason(text) {
    const stripped = text
        .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+season\b/gi, " ")
        .replace(/\bseason\s*\d{1,2}\b/gi, " ")
        .replace(/\b(?:сезон|series)\s*\d{1,2}\b/gi, " ")
        .replace(/(?:^|[\s:,.(-])(?:[IV]{1,3}|[2-9])(?=$|[\s:,.)-])/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim();
    return stripped.length >= 4 && normalize(stripped) !== normalize(text) ? stripped : "";
}
/**
 * Кинопрефиксы Anixart: «Eiga Koe no Katachi» в AniList ищется как
 * «Koe no Katachi», с префиксом поиск возвращает пусто.
 */
function stripPrefixes(text) {
    const stripped = text
        .replace(/^(?:eiga|gekijouban|geki|movie|film|bungakushou)\b[\s:-]*/i, "")
        .trim();
    return stripped.length >= 4 && normalize(stripped) !== normalize(text) ? stripped : "";
}
function aliasList(release, english) {
    const candidates = [english, ...baseQueries(release)];
    const aliases = [];
    const push = (value) => {
        if (!value || value.length < 3)
            return;
        if (aliases.some((seen) => normalize(seen) === normalize(value)))
            return;
        aliases.push(value);
    };
    for (const value of candidates) {
        if (!value)
            continue;
        push(value);
        push(stripSeason(value));
        push(stripPrefixes(value));
    }
    return aliases;
}
/**
 * Пытаемся найти IMDb ID релиза Anixart.
 *
 * Возвращаем null, если совпадение неуверенное: тогда в каталоге остаётся
 * собственная страница Anixio (id вида `anixart:<id>`), а не чужая карточка.
 */
async function findImdbLink(release) {
    const cached = linkCache.get(release.id);
    if (cached && cached.expires > Date.now()) {
        linkCache.delete(release.id);
        linkCache.set(release.id, cached);
        return cached.link;
    }
    const link = await lookupImdbLink(release);
    if (linkCache.size >= CACHE_SIZE) {
        const oldest = linkCache.keys().next().value;
        if (oldest !== undefined)
            linkCache.delete(oldest);
    }
    linkCache.set(release.id, { link, expires: Date.now() + (link ? HIT_TTL_MS : MISS_TTL_MS) });
    return link;
}
async function lookupImdbLink(release) {
    const preferred = (0, utils_1.releaseTypeToStremio)(release);
    const other = preferred === "movie" ? "series" : "movie";
    const base = baseQueries(release);
    // префиксы вроде «Eiga»/«Gekijouban» AniList не понимает, поэтому при пустом
    // ответе пробуем очищенное название.
    let english = base.length > 0 ? await fetchEnglishTitle(base[0]) : null;
    if (!english && base.length > 0) {
        const cleaned = stripSeason(base[0]) || stripPrefixes(base[0]);
        if (cleaned)
            english = await fetchEnglishTitle(cleaned);
    }
    const aliases = aliasList(release, english);
    const candidates = [];
    // Первые два алиаса (английский и ромадзи) дают почти все находки,
    // остальные — только страховка, чтобы не плодить запросы к Cinemeta.
    for (let i = 0; i < Math.min(aliases.length, 3); i++) {
        const types = i === 0 ? [preferred, other] : [preferred];
        const results = await Promise.all(types.map((type) => searchCinemeta(type, aliases[i])));
        for (const items of results) {
            for (let position = 0; position < items.length; position++) {
                const item = items[position];
                if (!item.id.startsWith("tt"))
                    continue;
                candidates.push({
                    score: scoreLink(release, item, position, aliases, preferred),
                    link: {
                        id: item.id,
                        type: item.type || preferred,
                        name: item.name,
                        poster: item.poster,
                    },
                });
            }
        }
        const topScore = candidates.reduce((max, candidate) => Math.max(max, candidate.score), -Infinity);
        if (topScore >= STRONG_SCORE)
            break;
    }
    const best = candidates.reduce((acc, candidate) => (candidate.score > acc.score ? candidate : acc), { score: -Infinity, link: { id: "", type: preferred } });
    return best.score >= MIN_TOTAL_SCORE ? best.link : null;
}
/** Ограничитель параллельности: каталог отдаёт по 30 релизов за страницу. */
async function mapLimited(items, limit, worker) {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (cursor < items.length) {
            const index = cursor++;
            await worker(items[index], index);
        }
    });
    await Promise.all(runners);
}
/**
 * Собираем превью каталога. Если у релиза есть уверенная связка с IMDb —
 * отдаём идентификатор Cinemeta, и Stremio покажет общую страницу тайтла
 * со стримами всех установленных аддонов.
 */
async function toCatalogMetas(releases) {
    const linked = new Array(releases.length);
    // Сначала одним пакетом тянем английские названия: иначе на страницу
    // каталога уходило бы 30 отдельных запросов к AniList.
    await prefetchEnglishTitles(releases);
    await mapLimited(releases, CONCURRENCY, async (release, index) => {
        const link = await findImdbLink(release);
        linked[index] = link
            ? {
                id: link.id,
                type: link.type,
                name: link.name || release.title_ru || release.title_original || "",
                poster: link.poster || (0, utils_1.posterThumbUrl)(release.poster),
                posterShape: "regular",
            }
            : {
                id: (0, utils_1.anixartId)(release.id),
                type: (0, utils_1.releaseTypeToStremio)(release),
                name: release.title_ru || release.title_original || "",
                poster: (0, utils_1.posterThumbUrl)(release.poster),
                posterShape: "regular",
            };
    });
    // Разные релизы Anixart могут вести на одну страницу (сезоны объединены) —
    // дубликаты в каталоге не нужны.
    const seen = new Set();
    const metas = [];
    for (const meta of linked) {
        if (!meta || seen.has(meta.id))
            continue;
        seen.add(meta.id);
        metas.push(meta);
    }
    return metas;
}
