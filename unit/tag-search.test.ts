import assert from "node:assert/strict";
import test from "node:test";
import { TagSearch } from "../src/modules/tag-search";

test("tag names, full pinyin, initials, tone marks and partial syllables match", () => {
  const index = new TagSearch(["优点", "缺点", "方法缺点", "缺点"]);
  for (const query of ["缺", "que", "QUE", "quedian", "quē diǎn", "qd"]) {
    assert.deepEqual(
      index.match(query, new Set()).map((row) => row.name),
      ["缺点", "方法缺点"],
    );
  }
  assert.deepEqual(
    index.match("que", new Set(["缺点"])).map((row) => row.name),
    ["方法缺点"],
  );
});

test("exact and prefix matches outrank transliterations and suggestions are limited", () => {
  const index = new TagSearch([
    "缺点",
    "que",
    "question",
    "consequence",
    ...Array.from({ length: 10 }, (_, i) => "缺点" + i),
  ]);
  const matches = index.match("que", new Set());
  assert.equal(matches.length, 8);
  assert.deepEqual(
    matches.slice(0, 4).map((row) => row.name),
    ["que", "question", "consequence", "缺点"],
  );
  assert.deepEqual(index.match(" ", new Set()), []);
});
