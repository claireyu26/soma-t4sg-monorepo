import { describe, expect, it } from "vitest";
import { clampPage, pageList } from "./pagination";

describe("pageList", () => {
  it("shows every page when there are few", () => {
    expect(pageList(1, 1)).toEqual([1]);
    expect(pageList(2, 4)).toEqual([1, 2, 3, 4]);
  });

  it("collapses long ranges around the current page", () => {
    expect(pageList(6, 20)).toEqual([1, "gap", 5, 6, 7, "gap", 20]);
    expect(pageList(1, 20)).toEqual([1, 2, "gap", 20]);
    expect(pageList(20, 20)).toEqual([1, "gap", 19, 20]);
  });

  it("fills a single skipped page instead of showing a gap", () => {
    expect(pageList(4, 20)).toEqual([1, 2, 3, 4, 5, "gap", 20]);
  });
});

describe("clampPage", () => {
  it("keeps the page within range", () => {
    expect(clampPage(0, 5)).toBe(1);
    expect(clampPage(9, 5)).toBe(5);
    expect(clampPage(Number.NaN, 5)).toBe(1);
    expect(clampPage(3, 0)).toBe(1);
  });
});
