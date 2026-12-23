import { describe, expect, it } from "vite-plus/test";

import { isTaskDueDay, taskStatusChoices } from "../src/lib/tasks";

describe("phone task detail", () => {
  it("offers only Do and Done as review decisions when the reviewer cannot edit the task", () => {
    expect(
      taskStatusChoices({
        status: "in_review",
        canEdit: false,
        reviewer: { id: "reviewer", name: "Alice" },
      }),
    ).toEqual(["doing", "in_review", "done"]);
  });

  it("requires a reviewer to start review and moves either closed status back to To do", () => {
    expect(taskStatusChoices({ status: "to_do", canEdit: true, reviewer: null })).not.toContain(
      "in_review",
    );
    expect(taskStatusChoices({ status: "done", canEdit: true, reviewer: null })).toEqual(["to_do"]);
    expect(taskStatusChoices({ status: "wont_do", canEdit: true, reviewer: null })).toEqual([
      "to_do",
    ]);
  });

  it("accepts real ISO calendar days and rejects rollover or partial dates", () => {
    expect(isTaskDueDay("2028-02-29")).toBe(true);
    for (const invalid of ["2027-02-29", "2026-13-01", "2026-01-00", "2026-1-01", "2026-01", ""]) {
      expect(isTaskDueDay(invalid)).toBe(false);
    }
  });
});
