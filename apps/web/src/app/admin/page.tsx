import { redirect } from "next/navigation";
import { getRolePermissions } from "@tindiovault/core";
import { AdminShell } from "@/components/admin/admin-shell";
import { getAdminSessionFromRequest } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const session = await getAdminSessionFromRequest();
  if (!session) {
    redirect("/admin/login");
  }

  return (
    <AdminShell
      initialAdmin={{
        id: session.sub,
        email: session.email,
        name: session.name,
        role: session.role,
        permissions: getRolePermissions(session.role)
      }}
    />
  );
}
