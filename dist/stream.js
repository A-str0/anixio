"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.streamHandler = streamHandler;
const anixapi_1 = require("anixapi");
const utils_1 = require("./utils");
const resolve_1 = require("./resolve");
const client = new anixapi_1.Anixart({});
function toDirectMp4(m3u8Url) {
    if (m3u8Url.includes(":hls:manifest.m3u8")) {
        return m3u8Url.replace(/:hls:manifest\.m3u8$/, "");
    }
    if (m3u8Url.endsWith(".m3u8")) {
        return m3u8Url.replace(/\.m3u8$/, ".mp4");
    }
    return null;
}
function fixUrl(url) {
    if (url.startsWith("//"))
        return `https:${url}`;
    return url;
}
async function resolveStream(label, sourceUrl) {
    try {
        if (sourceUrl.includes("sibnet")) {
            const directUrl = await anixapi_1.SibnetParser.getDirectLink(sourceUrl);
            if (directUrl)
                return { name: "Anixart", title: label, url: fixUrl(directUrl) };
            return null;
        }
        if (sourceUrl.includes("kodik")) {
            const links = await anixapi_1.KodikParser.getDirectLinks(sourceUrl);
            if (!links)
                return null;
            for (const q of ["720", "480", "360", "240"]) {
                const sources = links[q];
                if (sources && sources.length > 0) {
                    const mp4Url = toDirectMp4(sources[0].src);
                    if (mp4Url) {
                        return { name: "Anixart", title: `${label} (${q}p)`, url: fixUrl(mp4Url) };
                    }
                }
            }
            return null;
        }
        if (sourceUrl.includes("libria") || sourceUrl.includes("anilibria")) {
            const links = await anixapi_1.AniLibriaParser.getDirectLinks(sourceUrl);
            if (!links)
                return null;
            for (const q of ["1080", "720", "480"]) {
                const source = links[q];
                if (source && source.src) {
                    const encoded = Buffer.from(JSON.stringify({ url: source.src, type: "libria" })).toString("base64url");
                    return {
                        name: "Anixart",
                        title: `${label} (${q}p) — CONSUMES SIGNIFICANT BANDWIDTH`,
                        url: `/play?m=${encoded}`,
                    };
                }
            }
            return null;
        }
        return null;
    }
    catch {
        return null;
    }
}
/**
 * Выбор серий релиза под запрос Stremio.
 *
 * Нумерация у источников разная: у сериалов position = 1..N, у фильмов и
 * спешлов один элемент с position = 0 («Смотреть онлайн»).
 */
function pickEpisodes(episodes, target) {
    if (target === null)
        return episodes;
    const exact = episodes.filter((ep) => ep.position === target);
    if (exact.length > 0)
        return exact;
    // Релиз без разбивки на серии — фильм или спешел. Для второй серии и дальше
    // он не годится: это другой контент, лучше пустой ответ.
    if (target <= 1 && episodes.length === 1)
        return episodes;
    return [];
}
async function streamHandler(args) {
    let episodeInfo = (0, utils_1.parseAnixartEpisodeId)(args.id);
    let releaseId = episodeInfo?.releaseId ?? (0, utils_1.parseAnixartId)(args.id);
    if (!releaseId) {
        const resolved = await (0, resolve_1.resolveToAnixart)(args.type, args.id);
        if (resolved) {
            releaseId = resolved;
            const parsed = args.id.match(/:(\d+):(\d+)$/);
            if (parsed) {
                episodeInfo = {
                    releaseId: resolved,
                    season: parseInt(parsed[1], 10),
                    episode: parseInt(parsed[2], 10),
                };
            }
        }
    }
    if (!releaseId)
        return { streams: [] };
    try {
        const streams = [];
        const seen = new Set();
        const targetEpisode = episodeInfo?.episode ?? null;
        const typesResult = await client.endpoints.episode.types(releaseId);
        const dubbers = typesResult.types || [];
        for (const dubber of dubbers) {
            if (streams.length >= 50)
                break;
            let sourcesResult;
            try {
                sourcesResult = await client.endpoints.episode.sources(releaseId, dubber.id);
            }
            catch {
                continue;
            }
            const sources = sourcesResult.sources || [];
            for (const source of sources) {
                if (streams.length >= 50)
                    break;
                let episodesResult;
                try {
                    episodesResult = await client.endpoints.episode.episodes(releaseId, dubber.id, source.id);
                }
                catch {
                    continue;
                }
                const episodes = episodesResult.episodes || [];
                for (const ep of pickEpisodes(episodes, targetEpisode)) {
                    if (!ep.url)
                        continue;
                    if (streams.length >= 50)
                        break;
                    const baseLabel = `${dubber.name} | ${source.name}`;
                    const labelWithEp = ep.name ? `${baseLabel} — ${ep.name}` : baseLabel;
                    if (seen.has(ep.url))
                        continue;
                    seen.add(ep.url);
                    const stream = await resolveStream(labelWithEp, ep.url);
                    if (stream) {
                        stream.behaviorHints = { group: String(dubber.id) };
                        streams.push(stream);
                    }
                }
            }
        }
        return { streams };
    }
    catch (err) {
        console.error("Stream error:", err);
        return { streams: [] };
    }
}
