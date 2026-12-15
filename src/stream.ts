import { Anixart, KodikParser, AniLibriaParser, SibnetParser } from "anixapi";
import type { ContentType, Stream } from "stremio-addon-sdk";
import { parseAnixartId, parseAnixartEpisodeId, withTimeout, mapLimit, STEP_TIMEOUT_MS } from "./utils";
import { parseKitsuId, resolveToAnixart } from "./resolve";

const client = new Anixart({});

// The dubber walk used to be sequential with no timeouts, so one stalled source held the whole
// response well past Stremio's patience. Dubbers are fanned out, every step is bounded by
// STEP_TIMEOUT_MS, and whatever has resolved by the deadline is returned.
const RESPONSE_DEADLINE_MS = 20_000;
const CONCURRENCY = 4;
const MAX_STREAMS = 50;

// ANIXIO_DEBUG=1 logs where the time goes for each stream request (phase timings, misses).
const DEBUG = process.env.ANIXIO_DEBUG === "1";
const debug = (...parts: unknown[]) => { if (DEBUG) console.log("[stream]", ...parts); };

interface Candidate {
  dubberIndex: number;
  sourceIndex: number;
  position: number;
  dubberId: number;
  label: string;
  url: string;
}

// Anixart's own order: dubbers by popularity, then sources, then episodes.
function byOrder(a: Candidate, b: Candidate): number {
  return a.dubberIndex - b.dubberIndex || a.sourceIndex - b.sourceIndex || a.position - b.position;
}

function toDirectMp4(m3u8Url: string): string | null {
  if (/^(?:https?:)?\/\/[^?#]+\.mp4(?:[?#]|$)/i.test(m3u8Url)) return m3u8Url;
  if (m3u8Url.includes(":hls:manifest.m3u8")) {
    return m3u8Url.replace(/:hls:manifest\.m3u8$/, "");
  }
  if (m3u8Url.endsWith(".m3u8")) {
    return m3u8Url.replace(/\.m3u8$/, ".mp4");
  }
  return null;
}

function fixUrl(url: string): string {
  if (url.startsWith("//")) return `https:${url}`;
  return url;
}

// Anixart occasionally hands back the rest of an iframe tag after the URL, e.g.
// `https://video.sibnet.ru/shell.php?videoid=123" frameborder="0" scrolling="no`.
function cleanUrl(url: string): string {
  return url.trim().split(/["'\s]/)[0];
}

async function resolveStream(sourceUrl: string): Promise<Stream | null> {
  try {
    if (sourceUrl.includes("sibnet")) {
      const directUrl = await SibnetParser.getDirectLink(sourceUrl);
      if (directUrl) return { name: "Anixart", url: fixUrl(directUrl) };
      return null;
    }

    if (sourceUrl.includes("kodik")) {
      const links = await KodikParser.getDirectLinks(sourceUrl);
      if (!links) return null;

      for (const q of ["1080", "720", "480", "360", "240"]) {
        for (const source of links[q] ?? []) {
          if (!source?.src) continue;
          const mp4Url = toDirectMp4(source.src);
          if (mp4Url) {
            return { name: "Anixart", title: ` (${q}p)`, url: fixUrl(mp4Url) };
          }
        }
      }
      return null;
    }

    if (sourceUrl.includes("libria") || sourceUrl.includes("anilibria")) {
      const links = await AniLibriaParser.getDirectLinks(sourceUrl);
      if (!links) return null;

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
  } catch (error) {
    debug("provider error", error instanceof Error ? error.name : "unknown");
    return null;
  }
}

export function matchesTargetEpisode(position: number, targetEpisode: number | null): boolean {
  return targetEpisode === null || position === targetEpisode;
}

// Keep rate limiting local to this lookup. Already running calls may still yield
// useful results, but a 429 stops further episode requests for this walk.
async function walkEpisodes(
  releaseId: number,
  targetEpisode: number | null,
  visit: (candidate: Candidate) => Promise<void>,
  stop: () => boolean,
): Promise<void> {
  let limited = false;
  const stopDiscovery = () => limited || stop();
  async function request<T>(call: () => Promise<T>): Promise<T | null> {
    if (stopDiscovery()) return null;
    try {
      return await call();
    } catch (error) {
      const status = (error as { httpStatus?: number } | null)?.httpStatus;
      if (status === 429) limited = true;
      debug("episode request failed", releaseId, status ?? "unknown");
      return null;
    }
  }

  const typesResult = await withTimeout(
    request(() => client.endpoints.episode.types(releaseId)),
    STEP_TIMEOUT_MS,
    null,
    `anixart types(${releaseId})`,
  );
  const dubbers = typesResult?.types || [];

  await mapLimit(dubbers, CONCURRENCY, async (dubber, dubberIndex) => {
    const sourcesResult = await withTimeout(
      request(() => client.endpoints.episode.sources(releaseId, dubber.id)),
      STEP_TIMEOUT_MS,
      null,
      `anixart sources(${releaseId}, ${dubber.name})`,
    );
    const sources = sourcesResult?.sources || [];

    for (const [sourceIndex, source] of sources.entries()) {
      if (stopDiscovery()) return;

      const episodesResult = await withTimeout(
        request(() => client.endpoints.episode.episodes(releaseId, dubber.id, source.id)),
        STEP_TIMEOUT_MS,
        null,
        `anixart episodes(${releaseId}, ${dubber.name}, ${source.name})`,
      );
      const episodes = episodesResult?.episodes || [];

      for (const ep of episodes) {
        if (!matchesTargetEpisode(ep.position, targetEpisode)) continue;
        const url = ep.url ? cleanUrl(ep.url) : "";
        if (!url) continue;

        const baseLabel = `${dubber.name} | ${source.name}`;
        if (stop()) return;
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

export async function streamHandler(args: { type: ContentType; id: string }): Promise<{ streams: Stream[] }> {
  const started = Date.now();
  const deadline = started + RESPONSE_DEADLINE_MS;
  const timeLeft = () => deadline - Date.now();
  const expired = () => timeLeft() <= 0;
  const elapsed = () => `after ${Date.now() - started} ms`;

  let episodeInfo = parseAnixartEpisodeId(args.id);
  let releaseId = episodeInfo?.releaseId ?? parseAnixartId(args.id);
  const kitsuId = parseKitsuId(args.id);

  if (!releaseId) {
    const resolved = await withTimeout(resolveToAnixart(args.type, args.id), timeLeft(), null, `resolve ${args.id}`);
    if (resolved) {
      releaseId = resolved;
      if (kitsuId?.episode !== undefined) {
        episodeInfo = { releaseId: resolved, season: 1, episode: kitsuId.episode };
      } else {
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
  if (!releaseId || expired()) return { streams: [] };

  const targetEpisode = episodeInfo?.episode ?? null;

  // Resolve each URL as soon as its episode arrives. A slow dubber must not
  // consume the entire deadline before other providers can even start.
  const pending = new Map<string, Promise<Stream | null>>();
  const results = new Map<string, { candidate: Candidate; stream: Stream }>();
  const stop = () => expired() || results.size >= MAX_STREAMS;
  async function visit(candidate: Candidate) {
    const { url } = candidate;
    let task = pending.get(url);
    if (!task) {
      task = withTimeout(resolveStream(url), Math.min(timeLeft(), STEP_TIMEOUT_MS), null, "provider");
      pending.set(url, task);
    }
    const stream = await task;
    if (!stream || expired()) return;
    const previous = results.get(url);
    if (previous && byOrder(previous.candidate, candidate) <= 0) return;
    results.set(url, {
      candidate,
      stream: {
        ...stream,
        title: candidate.label + (stream.title ?? ""),
        behaviorHints: { group: String(candidate.dubberId) },
      },
    });
  }

  await withTimeout(
    walkEpisodes(releaseId, targetEpisode, visit, stop),
    timeLeft(), undefined, `episodes ${args.id}`,
  );
  debug(args.id, "streams", results.size, "of", pending.size, elapsed());
  return {
    streams: [...results.values()]
      .sort((a, b) => byOrder(a.candidate, b.candidate))
      .slice(0, MAX_STREAMS)
      .map((r) => r.stream),
  };
}
