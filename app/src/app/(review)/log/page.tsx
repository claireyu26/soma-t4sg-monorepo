import { requireReviewer } from "@/lib/auth";
import { Placeholder } from "../placeholder";

export default async function LogPage() {
  await requireReviewer();
  return (
    <Placeholder
      title="Decision log"
      todo={[
        "Every decision with reviewer and time (newest first)",
        "Undo any decision (adds an undo row; nothing is edited or deleted)",
        "Download decisions.csv",
      ]}
    />
  );
}
