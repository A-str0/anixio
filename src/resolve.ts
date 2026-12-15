import { Anixart } from "anixapi";
import type { ContentType } from "stremio-addon-sdk";
import { withTimeout, STEP_TIMEOUT_MS, searchReleases } from "./utils";

const client = new Anixart({});

const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
// The romaji lookup only refines the search query (meta.name is the fallback), so a stalled
// AniList must not eat the budget of the Anixart search that actually matters.
const ANILIST_TIMEOUT_MS = 3_000;

interface CinemetaMeta {
  meta: {
    name: string;
    year?: string;
    type?: string;
    releaseInfo?: string;
  };
}

function parseImdbId(id: string): { baseId: string; episode?: number; season?: number } | null {
  const match = id.match(/^(tt\d+)(?::(\d+):(\d+))?$/);
  if (!match) return null;
  return {
    baseId: match[1],
    season: match[2] ? parseInt(match[2], 10) : undefined,
    episode: match[3] ? parseInt(match[3], 10) : undefined,
  };
}

export function parseKitsuId(id: string): { animeId: string; episode?: number } | null {
  const match = id.match(/^kitsu:([1-9]\d*)(?::([1-9]\d*))?$/);
  if (!match) return null;
  return match[2]
    ? { animeId: match[1], episode: Number(match[2]) }
    : { animeId: match[1] };
}

interface KitsuAnimeResponse {
  data?: {
    attributes?: {
      canonicalTitle?: string | null;
      titles?: { en?: string | null; en_jp?: string | null; ja_jp?: string | null };
      startDate?: string | null;
    };
  };
}

export async function fetchKitsuMeta(animeId: string): Promise<{ name: string; year: number | null } | null> {
  try {
    const url = `https://kitsu.io/api/edge/anime/${encodeURIComponent(animeId)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(STEP_TIMEOUT_MS) });
    if (!resp.ok) return null;
    const data = await resp.json() as KitsuAnimeResponse;
    const attributes = data.data?.attributes;
    const name = [attributes?.canonicalTitle, attributes?.titles?.en, attributes?.titles?.en_jp, attributes?.titles?.ja_jp]
      .find((title) => typeof title === "string" && title.trim().length > 0);
    if (!name) return null;
    let year: number | null = null;
    if (attributes?.startDate != null) {
      const match = /^(\d{4})-\d{2}-\d{2}$/.exec(attributes.startDate);
      const date = new Date(`${attributes.startDate}T00:00:00.000Z`);
      if (!match || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== attributes.startDate) return null;
      year = Number(match[1]);
    }
    return { name, year };
  } catch {
    return null;
  }
}

async function fetchCinemetaMeta(type: ContentType, imdbId: string): Promise<{ name: string; year: number | null } | null> {
  try {
    const url = `${CINEMETA_BASE}/meta/${type}/${imdbId}.json`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(STEP_TIMEOUT_MS) });
    if (!resp.ok) return null;
    const data = (await resp.json()) as CinemetaMeta;
    const name = data.meta?.name;
    if (!name) return null;
    const year = data.meta?.year || data.meta?.releaseInfo || null;
    return { name, year: year ? parseInt(year, 10) || null : null };
  } catch {
    return null;
  }
}

function normalize(t: string): string {
  return t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function seasonPattern(season: number | undefined): RegExp | null {
  if (!season || season <= 1) return null;
  return new RegExp(
    `(?:^|[^a-zа-яё0-9])${season}(?:$|[^a-zа-яё0-9])|` +
    `season\\s*${season}|` +
    `[RSrs]${season}(?:$|[^a-zа-яё0-9])|` +
    `${season}(?:nd|rd|th|й|я|е)`,
    "i"
  );
}

export function scoreRelease(
  searchTitle: string,
  release: any,
  season: number | undefined,
  year: number | null
): number {
  let nameScore = 0;
  const sp = seasonPattern(season);
  const names: string[] = [release.title_ru, release.title_original, release.title_alt].filter(Boolean);
  const nt = normalize(searchTitle);
  if (!nt) return 0;

  for (const name of names) {
    const nr = normalize(name);
    if (!nr) continue;

    if (nt === nr) {
      nameScore = Math.max(nameScore, 100);
    } else if (nr.length >= nt.length && nr.includes(nt)) {
      nameScore = Math.max(nameScore, 85);
    } else if (nt.length >= nr.length && nt.includes(nr)) {
      nameScore = Math.max(nameScore, 70);
    } else {
      const searchWords = searchTitle.toLowerCase().split(/[^a-zа-яё0-9]+/).filter((w: string) => w.length > 3);
      const matched = searchWords.filter((w: string) => nr.includes(w));
      if (searchWords.length > 0 && matched.length >= searchWords.length * 0.7) {
        nameScore = Math.max(nameScore, 50 + matched.length * 10);
      }
    }
  }

  if (nameScore === 0) return 0;

  let score = nameScore;

  if (season && release.season === season) {
    score += 50;
  } else if (sp) {
    for (const name of names) {
      if (sp.test(name)) {
        score += 40;
        break;
      }
    }
  }

  if (year && release.year) {
    const releaseYear = parseInt(release.year, 10);
    if (!isNaN(releaseYear)) {
      if (releaseYear === year) score += 10;
      else if (season && season > 1 && releaseYear > year) score += 15;
    }
  }

  return score;
}

async function searchCandidates(query: string, year: number | null): Promise<any[]> {
  const seen = new Set<number>();
  const results: any[] = [];

  const addResults = (content: any[]) => {
    for (const r of content) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        results.push(r);
      }
    }
  };

  // anixapi does not forward AbortSignal, so each search leg is bounded by withTimeout and a
  // failed or stalled leg simply contributes no results.
  const trySearch = async (q: string): Promise<boolean> => {
    const [v2, v1] = await Promise.all([
      withTimeout(
        (async () => {
          const items: any[] = [];
          for (let page = 0; page < 2; page++) {
            const r = await client.endpoints.search.releaseSearch(page, {
              page,
              query: q,
              searchBy: 0,
            });
            const releases = searchReleases(r);
            if (!releases.length) break;
            items.push(...releases);
          }
          return items;
        })(),
        STEP_TIMEOUT_MS,
        [] as any[],
        `anixart search v2 "${q}"`,
      ),
      withTimeout(
        (async () => {
          const items: any[] = [];
          for (let page = 0; page < 2; page++) {
            const r = await client.call<any, any>({
              path: `/search/releases/${page}`,
              method: "POST",
              json: { page, query: q, searchBy: 0 },
            });
            const releases = searchReleases(r);
            if (!releases.length) break;
            items.push(...releases);
          }
          return items;
        })(),
        STEP_TIMEOUT_MS,
        [] as any[],
        `anixart search v1 "${q}"`,
      ),
    ]);

    addResults(v2);
    addResults(v1);
    return results.length > 0;
  };

  if (await trySearch(query)) return results;

  const colonIdx = query.indexOf(":");
  if (colonIdx > 0) {
    const shortQuery = query.substring(0, colonIdx).trim();
    if (await trySearch(shortQuery)) return results;
  }

  const dashIdx = query.indexOf(" - ");
  if (dashIdx > 0) {
    const shortQuery = query.substring(0, dashIdx).trim();
    if (await trySearch(shortQuery)) return results;
  }

  return results;
}

function titleVariations(title: string): string[] {
  const variations = new Set<string>([title]);

  const colonIdx = title.indexOf(":");
  if (colonIdx > 0) {
    variations.add(title.substring(0, colonIdx).trim());
  }

  if (title.toLowerCase().startsWith("the ")) {
    variations.add(title.substring(4));
  }

  return [...variations];
}

async function fetchAnilistRomaji(title: string): Promise<string | null> {
  try {
    const resp = await fetch("https://graphql.anilist.co", {
      method: "POST",
      signal: AbortSignal.timeout(ANILIST_TIMEOUT_MS),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `query($s: String){Media(search:$s,type:ANIME){title{romaji}}}`,
        variables: { s: title },
      }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as any;
    return data?.data?.Media?.title?.romaji || null;
  } catch {
    return null;
  }
}

export async function resolveToAnixart(type: ContentType, id: string): Promise<number | null> {
  const parsedImdb = parseImdbId(id);
  const parsedKitsu = parseKitsuId(id);
  if (!parsedImdb && !parsedKitsu) return null;

  const meta = parsedImdb
    ? await fetchCinemetaMeta(type, parsedImdb.baseId)
    : parsedKitsu
      ? await fetchKitsuMeta(parsedKitsu.animeId)
      : null;
  if (!meta) return null;

  const romaji = await fetchAnilistRomaji(meta.name);

  const searchQuery = romaji || meta.name;
  const candidates = await searchCandidates(searchQuery, meta.year);

  if (candidates.length === 0) return null;

  let bestId: number | null = null;
  let bestScore = 0;

  const queries = [romaji, ...titleVariations(meta.name)].filter(Boolean) as string[];
  for (const q of queries) {
    for (const r of candidates) {
      const score = scoreRelease(q, r, parsedImdb?.season, meta.year);
      if (score > bestScore) {
        bestScore = score;
        bestId = r.id;
      }
    }
  }

  if (bestScore >= 50) return bestId;

  return candidates[0].id;
}
