import { describe, expect, it } from "vitest";
import { currentStage } from "./stage";

describe("currentStage", () => {
  it("asks for an upload when there's no data", () => {
    expect(currentStage({ participants: 0, candidates: 0, decidedPairs: 0 })).toBe("upload");
  });

  it("asks for review once data is uploaded and nothing is decided", () => {
    expect(currentStage({ participants: 168, candidates: 41, decidedPairs: 0 })).toBe("review");
  });

  it("offers export once any pair is decided", () => {
    expect(currentStage({ participants: 168, candidates: 41, decidedPairs: 1 })).toBe("export");
    expect(currentStage({ participants: 168, candidates: 41, decidedPairs: 41 })).toBe("export");
  });

  it("goes straight to export when the upload has no pairs to review", () => {
    expect(currentStage({ participants: 168, candidates: 0, decidedPairs: 0 })).toBe("export");
  });
});
