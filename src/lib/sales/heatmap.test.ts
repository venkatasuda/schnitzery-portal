import { describe, it, expect } from "vitest";
import { salesHeatmap } from "./heatmap";

describe("salesHeatmap", () => {
  it("builds Monday-first weeks ending this week, unknown days stay empty", () => {
    const h = salesHeatmap([{ sale_date: "2026-12-07", amount: 1000 }], "2026-12-11", 2);
    expect(h.cols.map((c) => c.monday)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(h.cols[1].days[0]).toMatchObject({ date: "2026-12-07", amount: 1000, level: 4 });
    expect(h.cols[1].days[1].amount).toBeNull();
    expect(h.cols[1].days[6].future).toBe(true);
  });
  it("finds the busiest weekday by average", () => {
    const h = salesHeatmap([{ sale_date: "2026-12-05", amount: 3000 }, { sale_date: "2026-12-04", amount: 2000 }, { sale_date: "2026-11-28", amount: 2800 }], "2026-12-11", 3);
    expect(h.busiestWeekday).toBe(5); // Saturday
    expect(h.avgByWeekday[5]).toBe(2900);
    expect(h.daysWithSales).toBe(3);
  });
});
