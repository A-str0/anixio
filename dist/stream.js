"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.matchesTargetEpisode = matchesTargetEpisode;
exports.streamHandler = streamHandler;
const anixapi_1 = require("anixapi");
const utils_1 = require("./utils");
const resolve_1 = require("./resolve");
const client = new anixapi_1.Anixart({});
// The dubber walk used to be sequential with no timeouts, so one stalled source held the whole
// response well past Stremio's patience. Dubbers are fanned out, every step is bounded by
// STEP_TIMEOUT_MS, and whatever has resolved by the deadline is returned.
const RESPONSE_DEADLINE_MS = 20_000;
const CONCURRENCY = 4;
const MAX_STREAMS = 50;
// ANIXIO_DEBUG=1 logs where the time goes for each stream request (phase timings, misses).
const DEBUG = process.env.ANIXIO_DEBUG === "1";
const debug = (...parts) => { if (DEBUG)
    console.log("[stream]", ...parts); };
// Anixart's own order: dubbers by popularity, then sources, then episodes.
function byOrder(a, b) {
    return a.dubberIndex - b.dubberIndex || a.sourceIndex - b.sourceIndex || a.position - b.position;
}
function toDirectMp4(m3u8Url) {
    if (/^(?:https?:)?\/\/[^?#]+\.mp4(?:[?#]|$)/i.test(m3u8Url))
        return m3u8Url;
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
// Anixart occasionally hands back the rest of an iframe tag after the URL, e.g.
// `https://video.sibnet.ru/shell.php?videoid=123" frameborder="0" scrolling="no`.
function cleanUrl(url) {
    return url.trim().split(/["'\s]/)[0];
}
async function resolveStream(sourceUrl) {
    try {
        if (sourceUrl.includes("sibnet")) {
            const directUrl = await anixapi_1.SibnetParser.getDirectLink(sourceUrl);
            if (directUrl)
                return { name: "Anixart", url: fixUrl(directUrl) };
            return null;
        }
        if (sourceUrl.includes("kodik")) {
            const links = await anixapi_1.KodikParser.getDirectLinks(sourceUrl);
            if (!links)
                return null;
            for (const q of ["1080", "720", "480", "360", "240"]) {
                for (const source of links[q] ?? []) {
                    if (!source?.src)
                        continue;
                    const mp4Url = toDirectMp4(source.src);
                    if (mp4Url) {
                        return { name: "Anixart", title: ` (${q}p)`, url: fixUrl(mp4Url) };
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
                        title: ` (${q}p) — CONSUMES SIGNIFICANT BANDWIDTH`,
                        url: `/play?m=${encoded}`,
                    };
                }
            }
            return null;
        }
        return null;
    }
    catch (error) {
        debug("provider error", error instanceof Error ? error.name : "unknown");
        return null;
    }
}
function matchesTargetEpisode(position, targetEpisode) {
    return targetEpisode === null || position === targetEpisode;
}
// Keep rate limiting local to this lookup. Already running calls may still yield
// useful results, but a 429 stops further episode requests for this walk.
async function walkEpisodes(releaseId, targetEpisode, visit, stop) {
    let limited = false;
    const stopDiscovery = () => limited || stop();
    async function request(call) {
        if (stopDiscovery())
            return null;
        try {
            return await call();
        }
        catch (error) {
            const status = error?.httpStatus;
            if (status === 429)
                limited = true;
            debug("episode request failed", releaseId, status ?? "unknown");
            return null;
        }
    }
    const typesResult = await (0, utils_1.withTimeout)(request(() => client.endpoints.episode.types(releaseId)), utils_1.STEP_TIMEOUT_MS, null, `anixart types(${releaseId})`);
    const dubbers = typesResult?.types || [];
    await (0, utils_1.mapLimit)(dubbers, CONCURRENCY, async (dubber, dubberIndex) => {
        const sourcesResult = await (0, utils_1.withTimeout)(request(() => client.endpoints.episode.sources(releaseId, dubber.id)), utils_1.STEP_TIMEOUT_MS, null, `anixart sources(${releaseId}, ${dubber.name})`);
        const sources = sourcesResult?.sources || [];
        for (const [sourceIndex, source] of sources.entries()) {
            if (stopDiscovery())
                return;
            const episodesResult = await (0, utils_1.withTimeout)(request(() => client.endpoints.episode.episodes(releaseId, dubber.id, source.id)), utils_1.STEP_TIMEOUT_MS, null, `anixart episodes(${releaseId}, ${dubber.name}, ${source.name})`);
            const episodes = episodesResult?.episodes || [];
            for (const ep of episodes) {
                if (!matchesTargetEpisode(ep.position, targetEpisode))
                    continue;
                const url = ep.url ? cleanUrl(ep.url) : "";
                if (!url)
                    continue;
                const baseLabel = `${dubber.name} | ${source.name}`;
                if (stop())
                    return;
                await visit({
                    dubberIndex,
                    sourceIndex,
                    position: Number(ep.position) || 0,
                    dubberId: dubber.id,
                    label: ep.name ? `${baseLabel} — ${ep.name}` : baseLabel,
                    url,
                });
            }
        }
    }, stopDiscovery);
}
async function streamHandler(args) {
    const started = Date.now();
    const deadline = started + RESPONSE_DEADLINE_MS;
    const timeLeft = () => deadline - Date.now();
    const expired = () => timeLeft() <= 0;
    const elapsed = () => `after ${Date.now() - started} ms`;
    let episodeInfo = (0, utils_1.parseAnixartEpisodeId)(args.id);
    let releaseId = episodeInfo?.releaseId ?? (0, utils_1.parseAnixartId)(args.id);
    const kitsuId = (0, resolve_1.parseKitsuId)(args.id);
    if (!releaseId) {
        const resolved = await (0, utils_1.withTimeout)((0, resolve_1.resolveToAnixart)(args.type, args.id), timeLeft(), null, `resolve ${args.id}`);
        if (resolved) {
            releaseId = resolved;
            if (kitsuId?.episode !== undefined) {
                episodeInfo = { releaseId: resolved, season: 1, episode: kitsuId.episode };
            }
            else {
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
    }
    debug(args.id, "release", releaseId, elapsed());
    if (!releaseId || expired())
        return { streams: [] };
    const targetEpisode = episodeInfo?.episode ?? null;
    // Resolve each URL as soon as its episode arrives. A slow dubber must not
    // consume the entire deadline before other providers can even start.
    const pending = new Map();
    const results = new Map();
    const stop = () => expired() || results.size >= MAX_STREAMS;
    async function visit(candidate) {
        const { url } = candidate;
        let task = pending.get(url);
        if (!task) {
            task = (0, utils_1.withTimeout)(resolveStream(url), Math.min(timeLeft(), utils_1.STEP_TIMEOUT_MS), null, "provider");
            pending.set(url, task);
        }
        const stream = await task;
        if (!stream || expired())
            return;
        const previous = results.get(url);
        if (previous && byOrder(previous.candidate, candidate) <= 0)
            return;
        results.set(url, {
            candidate,
            stream: {
                ...stream,
                title: candidate.label + (stream.title ?? ""),
                behaviorHints: { group: String(candidate.dubberId) },
            },
        });
    }
    await (0, utils_1.withTimeout)(walkEpisodes(releaseId, targetEpisode, visit, stop), timeLeft(), undefined, `episodes ${args.id}`);
    debug(args.id, "streams", results.size, "of", pending.size, elapsed());
    return {
        streams: [...results.values()]
            .sort((a, b) => byOrder(a.candidate, b.candidate))
            .slice(0, MAX_STREAMS)
            .map((r) => r.stream),
    };
}
