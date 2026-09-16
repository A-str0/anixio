import type { ContentType, MetaPreview } from "stremio-addon-sdk";
export interface AnixartRelease {
    id: number;
    poster?: string;
    year?: string;
    title_ru?: string;
    title_original?: string;
    title_alt?: string;
    category?: {
        id?: number;
    } | null;
}
interface CinemetaItem {
    id: string;
    type?: ContentType;
    name?: string;
    poster?: string;
    releaseInfo?: string;
}
export interface ImdbLink {
    id: string;
    type: ContentType;
    name?: string;
    poster?: string;
}
/**
 * Насколько название Cinemeta совпадает с одним из названий релиза (0–100).
 * 0 означает «совпадения нет», и год уже не спасёт.
 */
export declare function titleMatchScore(queryTitle: string, item: CinemetaItem): number;
export declare function scoreLink(release: AnixartRelease, item: CinemetaItem, position: number, aliases: string[], preferred: ContentType): number;
/**
 * Пытаемся найти IMDb ID релиза Anixart.
 *
 * Возвращаем null, если совпадение неуверенное: тогда в каталоге остаётся
 * собственная страница Anixio (id вида `anixart:<id>`), а не чужая карточка.
 */
export declare function findImdbLink(release: AnixartRelease): Promise<ImdbLink | null>;
/**
 * Собираем превью каталога. Если у релиза есть уверенная связка с IMDb —
 * отдаём идентификатор Cinemeta, и Stremio покажет общую страницу тайтла
 * со стримами всех установленных аддонов.
 */
export declare function toCatalogMetas(releases: AnixartRelease[]): Promise<MetaPreview[]>;
export {};
