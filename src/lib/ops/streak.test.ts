import { describe, it, expect } from "vitest";
import { tempStreak } from "./streak";

const day = (...ids: string[]) => new Set(ids);
describe("tempStreak", () => {
  it("counts complete days back from yesterday, and today once complete", () => {
    const done = new Map([["2026-11-25", day("a", "b")], ["2026-11-26", day("a", "b")], ["2026-11-27", day("a", "b")], ["2026-11-28", day("a")]]);
    expect(tempStreak(done, 2, "2026-11-28")).toEqual({ current: 3, longest: 3 });
    done.set("2026-11-28", day("a", "b"));
    expect(tempStreak(done, 2, "2026-11-28").current).toBe(4);
  });
  it("breaks on a missed day and keeps the longest run", () => {
    const done = new Map([["2026-11-20", day("a", "b")], ["2026-11-21", day("a", "b")], ["2026-11-22", day("a", "b")], ["2026-11-24", day("a", "b")], ["2026-11-27", day("a", "b")]]);
    expect(tempStreak(done, 2, "2026-11-28")).toEqual({ current: 1, longest: 3 });
  });
  it("is 0 without units", () => { expect(tempStreak(new Map(), 0, "2026-11-28")).toEqual({ current: 0, longest: 0 }); });
});
