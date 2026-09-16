import { Anixart } from "anixapi";
import type { ContentType, MetaDetail } from "stremio-addon-sdk";
import { toMetaDetail, parseAnixartId, episodeVideoId } from "./utils";

const client = new Anixart({});

/**
 * `meta: null` — корректный ответ «не найдено»: Stremio берёт страницу другого
 * провайдера (Cinemeta и т.п.) вместо того, чтобы подставлять нашу.
 */
const NOT_FOUND = { meta: null as unknown as MetaDetail };

export async function metaHandler(args: { type: ContentType; id: string }) {
  // Страницы чужих тайтлов (tt..., kt...) не перехватываем:
  // для них метаданные отдаёт Cinemeta, Anixio добавляет только стримы.
  const releaseId = parseAnixartId(args.id);

  if (!releaseId) {
    return NOT_FOUND;
  }

  try {
    const result = await client.endpoints.release.release(releaseId);

    if (!result || !result.release) {
      return { meta: {} as MetaDetail };
    }

    const meta = toMetaDetail(result.release);

    const currentSeason = 1;

    let nextRelease: any = null;

    const relatedFromRelease = result.release.related_releases;
    if (relatedFromRelease && relatedFromRelease.length > 1) {
      const others = relatedFromRelease
        .filter((r: any) => r.id !== releaseId)
        .sort((a: any, b: any) => a.id - b.id);
      nextRelease = others.find((r: any) => r.id > releaseId) || others[0];
    }

    if (!nextRelease) {
      try {
        const relatedResp = await client.endpoints.related.related(releaseId, 0);
        const items = relatedResp?.content || [];
        if (items.length > 0) {
          const others = items
            .filter((r: any) => r.id !== releaseId)
            .sort((a: any, b: any) => a.id - b.id);
          nextRelease = others.find((r: any) => r.id > releaseId) || others[0];
        }
      } catch {}
    }

    if (nextRelease && nextRelease.id && meta.videos) {
      const nextSeasonNum = currentSeason + 1;
      const nextEps = nextRelease.episodes_total || 0;

      for (let ep = 1; ep <= nextEps; ep++) {
        meta.videos.push({
          id: episodeVideoId(nextRelease.id, nextSeasonNum, ep),
          title: `Эпизод ${ep}`,
          released: nextRelease.release_date || String(nextRelease.aired_on_date || ""),
          season: nextSeasonNum,
          episode: ep,
        });
      }
    }

    return { meta };
  } catch (err) {
    console.error("Meta error:", err);
    return { meta: {} as MetaDetail };
  }
}
