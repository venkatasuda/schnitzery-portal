import { describe, it, expect } from "vitest";
import { leaveCoverageGaps } from "./leaveCoverage";

// Mon 30 Nov 2026: Ana + Ben on Kitchen Evening; Tue: Ana, Ben, Cem on Kitchen Evening.
const rosters = [{ week_start: "2026-11-30", roster_data: {
  Monday: [{ user_id: "ana", team: "Kitchen", shift: "Evening" }, { user_id: "ben", team: "Kitchen", shift: "Evening" }],
  Tuesday: [{ user_id: "ana", team: "Kitchen", shift: "Evening" }, { user_id: "ben", team: "Kitchen", shift: "Evening" }, { user_id: "cem", team: "Kitchen", shift: "Evening" }],
} }];

describe("leaveCoverageGaps", () => {
  it("warns when fewer than 2 colleagues stay on the shift", () => {
    expect(leaveCoverageGaps({ user_id: "ana", from: "2026-11-30", to: "2026-12-01" }, rosters, [])).toEqual([
      { date: "2026-11-30", team: "Kitchen", shift: "Evening", left: 1 },
    ]);
  });
  it("counts colleagues already on approved leave as away", () => {
    const gaps = leaveCoverageGaps({ user_id: "ana", from: "2026-12-01", to: "2026-12-01" }, rosters, [{ user_id: "cem", from: "2026-12-01", to: "2026-12-03" }]);
    expect(gaps).toEqual([{ date: "2026-12-01", team: "Kitchen", shift: "Evening", left: 1 }]);
  });
  it("says nothing for days the person is not rostered or weeks without a roster", () => {
    expect(leaveCoverageGaps({ user_id: "dan", from: "2026-11-30", to: "2026-12-10" }, rosters, [])).toEqual([]);
  });
});
