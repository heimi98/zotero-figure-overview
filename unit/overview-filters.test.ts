import assert from "node:assert/strict";
import test from "node:test";
import {
  COLLECTION_KEY_PREFIX,
  UNCATEGORIZED_COLLECTION_KEY,
  createDefaultOverviewFilters,
  countTags,
  matchesTags,
  UNTAGGED,
  getAvailableColors,
  getRecordCollectionKeys,
  recordMatchesOverviewFilters,
  clampThumbnailSize,
  sortOverviewRecords,
  SORT_ORDERS,
  type FigureAnnotationRecord,
} from "../src/modules/overview-filters";

function record(
  overrides: Partial<FigureAnnotationRecord> = {},
): FigureAnnotationRecord {
  return {
    id: 1,
    key: "A",
    libraryID: 1,
    color: "#ffd400",
    pageLabel: "1",
    sortIndex: "00001|000001|00000",
    comment: "",
    dateAdded: "2026-04-23 09:00:00",
    dateModified: "2026-04-24 12:00:00",
    attachmentID: 2,
    attachmentKey: "ATTACH",
    attachmentTitle: "PDF",
    topLevelItemID: 3,
    topLevelTitle: "Paper",
    collectionIDs: [5],
    position: null,
    imageHeightRatio: null,
    imageURI: "file:///tmp/A.png",
    ...overrides,
  };
}

test("card sorting uses the chosen timestamp, preserves ties and puts missing dates last", () => {
  const cards = [
    record({
      id: 1,
      dateAdded: "2026-01-01 00:00:00",
      dateModified: "2026-01-04 00:00:00",
    }),
    record({
      id: 2,
      dateAdded: "2026-01-02 00:00:00",
      dateModified: "2026-01-03 00:00:00",
    }),
    record({ id: 3, dateAdded: "", dateModified: "invalid" }),
    record({
      id: 4,
      dateAdded: "2026-01-02 00:00:00",
      dateModified: "2026-01-03 00:00:00",
    }),
  ];
  const expected = {
    "modified-desc": [1, 2, 4, 3],
    "modified-asc": [2, 4, 1, 3],
    "created-desc": [2, 4, 1, 3],
    "created-asc": [1, 2, 4, 3],
  };
  for (const order of SORT_ORDERS) {
    assert.deepEqual(
      sortOverviewRecords(cards, order).map(({ id }) => id),
      expected[order],
    );
  }
  assert.deepEqual(
    cards.map(({ id }) => id),
    [1, 2, 3, 4],
  );
});

test("available colors are unique and stable", () => {
  assert.deepEqual(
    getAvailableColors([
      record({ color: "#2ea8e5" }),
      record({ color: "#ffd400" }),
      record({ color: "#2ea8e5" }),
    ]),
    ["#2ea8e5", "#ffd400"],
  );
});

test("collection keys use Zotero collection ids or uncategorized fallback", () => {
  assert.deepEqual(getRecordCollectionKeys(record({ collectionIDs: [5, 8] })), [
    `${COLLECTION_KEY_PREFIX}5`,
    `${COLLECTION_KEY_PREFIX}8`,
  ]);
  assert.deepEqual(getRecordCollectionKeys(record({ collectionIDs: [] })), [
    UNCATEGORIZED_COLLECTION_KEY,
  ]);
});

test("default filters select every visible color and collection", () => {
  const filters = createDefaultOverviewFilters([
    record({ color: "#ffd400", collectionIDs: [5] }),
    record({ color: "#2ea8e5", collectionIDs: [] }),
  ]);

  assert.deepEqual([...filters.selectedColors], ["#ffd400", "#2ea8e5"]);
  assert.deepEqual(
    [...filters.selectedCollectionKeys],
    [`${COLLECTION_KEY_PREFIX}5`, UNCATEGORIZED_COLLECTION_KEY],
  );
  assert.equal(filters.thumbnailSize, 220);
});

test("record matches when color and any collection are selected", () => {
  const filters = createDefaultOverviewFilters([
    record({ color: "#ffd400", collectionIDs: [5, 8] }),
  ]);
  filters.selectedCollectionKeys = new Set([`${COLLECTION_KEY_PREFIX}8`]);

  assert.equal(
    recordMatchesOverviewFilters(record({ collectionIDs: [5, 8] }), filters),
    true,
  );

  filters.selectedColors = new Set(["#2ea8e5"]);
  assert.equal(
    recordMatchesOverviewFilters(record({ color: "#ffd400" }), filters),
    false,
  );
});

test("area card width stays within the thumbnail slider range", () => {
  assert.equal(clampThumbnailSize(260), 260);
  assert.equal(clampThumbnailSize(100), 140);
  assert.equal(clampThumbnailSize(500), 420);
});

test("tag selection accepts any chosen tag and can include untagged cards", () => {
  assert.equal(matchesTags([], new Set()), true);
  assert.equal(matchesTags(["a", "b"], new Set(["b", "c"])), true);
  assert.equal(matchesTags(["a"], new Set(["b", "c"])), false);
  assert.equal(matchesTags([], new Set(["b", UNTAGGED])), true);
  assert.equal(matchesTags(["a"], new Set([UNTAGGED])), false);
});

test("tag counts count each matching card once and distinguish untagged cards", () => {
  assert.deepEqual(
    countTags([["a", "a", "b"], ["a"], [], []]),
    new Map([
      ["a", 2],
      ["b", 1],
      [UNTAGGED, 2],
    ]),
  );
});
