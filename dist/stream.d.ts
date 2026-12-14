import type { ContentType, Stream } from "stremio-addon-sdk";
export declare function matchesTargetEpisode(position: number, targetEpisode: number | null): boolean;
export declare function streamHandler(args: {
    type: ContentType;
    id: string;
}): Promise<{
    streams: Stream[];
}>;
