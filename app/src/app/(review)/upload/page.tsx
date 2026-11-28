import { requireReviewer } from "@/lib/auth";
import { Placeholder } from "../placeholder";

export default async function UploadPage() {
  await requireReviewer();
  return (
    <Placeholder
      title="Upload"
      todo={[
        "Upload participants_clean.csv and match_candidates.csv",
        "Validate both against the contract (columns, allowed values, scores 1-10, known record IDs) and show clear errors",
        "Replace the current dataset; decisions are kept",
      ]}
    />
  );
}
