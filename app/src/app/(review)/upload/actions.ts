"use server";

import { revalidatePath } from "next/cache";
import { requireReviewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { MAX_UPLOAD_BYTES } from "@/lib/contract";
import { checkDataset, type Issue } from "@/lib/validate";

export type UploadResult =
  | { ok: true; participantCount: number; candidateCount: number }
  | { ok: false; message: string; issues?: Issue[] };

export async function uploadDataset(formData: FormData): Promise<UploadResult> {
  await requireReviewer();

  const p = formData.get("participants");
  const c = formData.get("candidates");
  if (!(p instanceof File) || !(c instanceof File) || p.size === 0 || c.size === 0) {
    return { ok: false, message: "Choose both files before uploading." };
  }
  if (p.size + c.size > MAX_UPLOAD_BYTES) {
    return { ok: false, message: "The files are too large (9 MB total maximum)." };
  }

  // Re-check on the server: never trust the browser's check.
  const check = checkDataset(await p.text(), await c.text());
  if (!check.ok) {
    const errs = check.issues.filter((i) => i.level === "error");
    return {
      ok: false,
      message: `Found ${errs.length} problem${errs.length === 1 ? "" : "s"}. Nothing was saved.`,
      issues: errs.slice(0, 50),
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("replace_dataset", {
    p_participants: check.participants,
    p_candidates: check.candidates,
    p_participants_file: p.name,
    p_candidates_file: c.name,
  });
  if (error) {
    // Log the code and message only: error details can contain row values (PII).
    console.error("replace_dataset failed:", error.code, error.message);
    return { ok: false, message: "Saving failed and nothing was changed. Try again, or tell the team." };
  }

  revalidatePath("/", "layout");
  return {
    ok: true,
    participantCount: check.participants.length,
    candidateCount: check.candidates.length,
  };
}
