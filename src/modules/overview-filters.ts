import {
  dateStringToTime,
  type FigureAnnotationRecord,
} from "./figure-annotations";

export type { FigureAnnotationRecord };

export const COLLECTION_KEY_PREFIX = "collection:";
export const UNCATEGORIZED_COLLECTION_KEY = "uncategorized";
export const UNTAGGED = "";
export const DEFAULT_THUMBNAIL_SIZE = 220;
export const MIN_CARD_WIDTH = 260;
export const MAX_CARD_WIDTH = 840;

export const SORT_ORDERS = [
  "modified-desc",
  "modified-asc",
  "created-desc",
  "created-asc",
] as const;

export type SortOrder = (typeof SORT_ORDERS)[number];

export function sortOverviewRecords<
  T extends Pick<FigureAnnotationRecord, "dateAdded" | "dateModified">,
>(records: readonly T[], order: SortOrder) {
  const field = order.startsWith("created") ? "dateAdded" : "dateModified";
  const direction = order.endsWith("asc") ? 1 : -1;
  // Stable sorting keeps the original document and page order for equal times.
  return records
    .map((record) => ({ record, time: dateStringToTime(record[field]) }))
    .sort((a, b) => {
      if (!a.time || !b.time) return Number(!a.time) - Number(!b.time);
      return direction * (a.time - b.time);
    })
    .map(({ record }) => record);
}

export interface OverviewFilters {
  selectedColors: Set<string>;
  selectedCollectionKeys: Set<string>;
  thumbnailSize: number;
}

export function matchesTags(
  tags: readonly string[],
  selected: ReadonlySet<string>,
) {
  if (!selected.size) return true;
  if (!tags.length) return selected.has(UNTAGGED);
  return tags.some((tag) => selected.has(tag));
}

export function countTags(groups: readonly string[][]) {
  const counts = new Map<string, number>();
  for (const tags of groups) {
    for (const tag of tags.length ? new Set(tags) : [UNTAGGED]) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return counts;
}

export function getAvailableColors(
  records: Pick<FigureAnnotationRecord, "color">[],
) {
  return [...new Set(records.map((record) => record.color).filter(Boolean))];
}

export function getRecordCollectionKeys(
  record: Pick<FigureAnnotationRecord, "collectionIDs">,
) {
  if (!record.collectionIDs.length) {
    return [UNCATEGORIZED_COLLECTION_KEY];
  }
  return record.collectionIDs.map((id) => `${COLLECTION_KEY_PREFIX}${id}`);
}

export function createDefaultOverviewFilters(
  records: FigureAnnotationRecord[],
): OverviewFilters {
  return {
    selectedColors: new Set(getAvailableColors(records)),
    selectedCollectionKeys: new Set(
      records.flatMap((record) => getRecordCollectionKeys(record)),
    ),
    thumbnailSize: DEFAULT_THUMBNAIL_SIZE,
  };
}

export function recordMatchesOverviewFilters(
  record: Pick<FigureAnnotationRecord, "collectionIDs"> & { color?: string },
  filters: OverviewFilters,
) {
  if (record.color && !filters.selectedColors.has(record.color)) {
    return false;
  }
  return getRecordCollectionKeys(record).some((key) =>
    filters.selectedCollectionKeys.has(key),
  );
}

export function clampThumbnailSize(value: number) {
  if (!Number.isFinite(value)) {
    return DEFAULT_THUMBNAIL_SIZE;
  }
  return Math.min(420, Math.max(140, Math.round(value)));
}

export function clampCardWidth(value: number, fallback: number) {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAX_CARD_WIDTH, Math.max(MIN_CARD_WIDTH, Math.round(value)));
}
