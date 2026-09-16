import type { ContentType } from "stremio-addon-sdk";
/**
 * Номер сезона, выраженный в названии релиза.
 *
 * У Anixart есть поле `season`, но это квартал показа (1–4), а не сезон тайтла:
 * у Death Note (2006) там 4, у TV-фильма Death Note: Rewrite — 1.
 * Полагаться на него нельзя, сезон берём только из названия.
 */
export declare function seasonFromTitle(title: string | undefined | null): number | null;
export declare function scoreRelease(searchTitle: string, release: any, season: number | undefined, year: number | null): number;
export declare function resolveToAnixart(type: ContentType, id: string): Promise<number | null>;
