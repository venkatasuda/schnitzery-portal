import { redirect } from "next/navigation";

// Merged into "All my branches" (owner totals + branch table + comparison). Kept so old links resolve.
export default function OverviewRedirect() { redirect("/my-branches"); }
