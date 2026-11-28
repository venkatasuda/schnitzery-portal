import { redirect } from "next/navigation";

// Merged into "All my branches"; the per-branch detail stays at /branches/[id]. Kept so old links resolve.
export default function BranchesRedirect() { redirect("/my-branches"); }
