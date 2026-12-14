import { test } from "node:test";
import { strict as assert } from "node:assert";
import { careStatus, expandPauses, type PauseRow } from "../src/schedule.ts";

const pause = (over: Partial<PauseRow>): PauseRow => ({
  id: "p", kind: "fertilize", plant_id: null, start_on: "2026-12-01", end_on: "2027-02-28", yearly: 0, reason: "", ...over,
});

test("due date is last + interval", () => {
  const c = careStatus("2026-12-01", 10, [], "2026-12-05", 1);
  assert.equal(c.next_due, "2026-12-11");
  assert.equal(c.days_until, 6);
  assert.equal(c.status, "ok");
});

test("soon, today, and overdue", () => {
  assert.equal(careStatus("2026-12-01", 10, [], "2026-12-10", 1).status, "soon");
  assert.equal(careStatus("2026-12-01", 10, [], "2026-12-11", 1).days_until, 0);
  assert.equal(careStatus("2026-12-01", 10, [], "2026-12-12", 1).status, "overdue");
});

test("never logged is due today; no interval means no schedule", () => {
  assert.equal(careStatus(null, 7, [], "2026-12-14", 1).days_until, 0);
  assert.equal(careStatus("2026-12-01", null, [], "2026-12-14", 1).status, "none");
});

test("a due date inside a pause moves to the day after it ends", () => {
  const ranges = expandPauses([pause({ start_on: "2026-12-20", end_on: "2026-12-30" })], "2026-12-14");
  const c = careStatus("2026-12-14", 10, ranges, "2026-12-14", 1);
  assert.equal(c.next_due, "2026-12-31");
});

test("back-to-back pauses chain", () => {
  const ranges = expandPauses(
    [pause({ start_on: "2026-12-20", end_on: "2026-12-25" }), pause({ id: "q", start_on: "2026-12-26", end_on: "2026-12-30" })],
    "2026-12-14",
  );
  assert.equal(careStatus("2026-12-14", 10, ranges, "2026-12-14", 1).next_due, "2026-12-31");
});

test("status is paused while today is inside a pause", () => {
  const ranges = expandPauses([pause({ reason: "Trip" })], "2026-12-14");
  const c = careStatus("2026-10-01", 30, ranges, "2026-12-14", 2);
  assert.equal(c.status, "paused");
  assert.equal(c.paused_until, "2027-03-01");
  assert.equal(c.pause_reason, "Trip");
});

test("yearly pauses repeat, and a month-end stays the month-end in leap years", () => {
  const ranges = expandPauses([pause({ yearly: 1 })], "2028-02-29");
  const c = careStatus("2027-10-01", 30, ranges, "2028-02-29", 2);
  assert.equal(c.status, "paused");
  assert.equal(c.paused_until, "2028-03-01");
});

test("a yearly pause does not apply before its first year", () => {
  const ranges = expandPauses([pause({ yearly: 1 })], "2026-06-01");
  assert.equal(careStatus("2026-05-20", 30, ranges, "2026-06-01", 2).status, "ok");
});
