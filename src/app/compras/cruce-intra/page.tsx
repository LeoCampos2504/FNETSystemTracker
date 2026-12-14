import { redirect } from "next/navigation";
import { canAccessGlobalData } from "@/server/access";
import { getCurrentSessionUser } from "@/server/services/auth-sessions";
import { MendelIntraCrossing } from "@/components/mendel-intra-crossing";

export const dynamic = "force-dynamic";

export default async function MendelIntraCrossingPage() {
  const user = await getCurrentSessionUser();
  if (!user || !user.active || user.role !== "ADMIN" || !canAccessGlobalData(user.role)) redirect("/");
  return <MendelIntraCrossing />;
}
