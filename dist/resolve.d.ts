import type { ContentType } from "stremio-addon-sdk";
export declare function parseKitsuId(id: string): {
    animeId: string;
    episode?: number;
} | null;
export declare function fetchKitsuMeta(animeId: string): Promise<{
    name: string;
    year: number | null;
} | null>;
export declare function scoreRelease(searchTitle: string, release: any, season: number | undefined, year: number | null): number;
export declare function resolveToAnixart(type: ContentType, id: string): Promise<number | null>;
