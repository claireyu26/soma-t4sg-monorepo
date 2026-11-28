import { requireReviewer } from "@/lib/auth";
import { Placeholder } from "../placeholder";

export default async function ExportPage() {
  await requireReviewer();
  return (
    <Placeholder
      title="Export"
      todo={[
        "Group confirmed pairs into one person_id each, including chains (A=B, B=C)",
        "Download final_export.xlsx / .csv in the master workbook layout plus person_id",
      ]}
    />
  );
}
