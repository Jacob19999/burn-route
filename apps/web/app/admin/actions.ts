"use server";

import { revalidatePath } from "next/cache";
import { supabaseService } from "@triaggent/shared";

// Server actions triggered from the /admin page. Right now there's only one —
// wiping the Case 2 hospital's cached capacity_signal so the next Case 2 run
// from /intake re-triggers the Retell call instead of short-circuiting on the
// cache hit. Useful during rehearsal; lives here so it can be replaced or
// expanded (e.g. "reset all demo cases") without touching the page render.

const GROSSMAN_ID = "ce66c449-8d57-4512-914f-e3b22c168dbe";

export interface ResetResult {
  ok: boolean;
  cleared: number;
  message: string;
}

export async function resetCase2(): Promise<ResetResult> {
  const db = supabaseService();
  const { data, error } = await db
    .from("capacity_signals")
    .delete()
    .eq("hospital_id", GROSSMAN_ID)
    .select("id");
  if (error) {
    return { ok: false, cleared: 0, message: error.message };
  }
  revalidatePath("/admin");
  return {
    ok: true,
    cleared: (data ?? []).length,
    message: `wiped ${(data ?? []).length} capacity_signal row${(data ?? []).length === 1 ? "" : "s"} for Grossman`,
  };
}
