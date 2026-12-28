import assert from "node:assert/strict";
import test from "node:test";
import { EditHistory } from "../src/modules/edit-history";

test("typing groups stop at pauses and format changes", () => {
  const history = new EditHistory("");
  history.record("甲", "insertText", 100);
  history.record("甲乙", "insertText", 200);
  history.record("甲乙丙", "insertText", 800);
  history.record("{{甲乙丙}}");
  assert.equal(history.step(false), "甲乙丙");
  assert.equal(history.step(false), "甲乙");
  assert.equal(history.step(false), "");
  assert.equal(history.step(false), undefined);
  assert.equal(history.step(true), "甲乙");
  history.record("甲乙丁", "insertText", 900);
  assert.equal(history.canRedo, false);
  assert.equal(history.step(false), "甲乙");
});

test("duplicate input events do not create extra undo steps", () => {
  const history = new EditHistory("<p>原文</p>");
  history.record("<p><b>原文</b></p>", "formatBold");
  history.record("<p><b>原文</b></p>");
  assert.equal(history.step(false), "<p>原文</p>");
  assert.equal(history.canUndo, false);
  assert.equal(history.step(true), "<p><b>原文</b></p>");
});
