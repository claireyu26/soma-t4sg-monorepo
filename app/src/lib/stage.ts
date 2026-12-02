// Where the reviewers are in the upload -> review -> export process. Pure function.

export type Stage = "upload" | "review" | "export";

export type StageCounts = {
  participants: number;
  candidates: number;
  /** Pairs with a decision currently in effect (undone decisions don't count). */
  decidedPairs: number;
};

export function currentStage({ participants, candidates, decidedPairs }: StageCounts): Stage {
  if (participants === 0) return "upload";
  // An upload with no pairs means dedup found no duplicates: nothing to review.
  if (candidates > 0 && decidedPairs === 0) return "review";
  return "export";
}
