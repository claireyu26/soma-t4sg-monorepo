import { requireReviewer } from "@/lib/auth";
import { Placeholder } from "../placeholder";

export default async function QueuePage() {
  await requireReviewer();
  return (
    <Placeholder
      title="Review queue"
      todo={[
        "Pending pairs sorted by score, filters by score range and school",
        "Side-by-side records with score and reasons",
        "Same person / Different people / Skip; pairs marked different never come back",
        "Optional bulk confirm for 9-10 pairs (still logged and undoable)",
      ]}
    />
  );
}
