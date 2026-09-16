import type { Args, ContentType } from "stremio-addon-sdk";
export declare function catalogHandler(args: Args): Promise<{
    metas: {
        id: string;
        type: ContentType;
        name: string;
        poster: string | undefined;
        posterShape: "regular";
    }[];
    cacheMaxAge?: undefined;
} | {
    metas: import("stremio-addon-sdk").MetaPreview[];
    cacheMaxAge: number;
}>;
