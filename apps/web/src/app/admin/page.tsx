import { notFound, redirect } from "next/navigation";
import { isAdminAccessDisabled, getRolePermissions } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { AdminShell } from "@/components/admin/admin-shell";
import { getAdminSessionFromRequest } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  if (isAdminAccessDisabled()) notFound();
  const session = await getAdminSessionFromRequest();
  if (!session) redirect("/admin/login");

  const admin = await getPrisma().adminUser.findUnique({
    where: { id: session.sub },
    select: { id: true, email: true, name: true, role: true, isActive: true }
  });
  if (!admin?.isActive) redirect("/admin/login");

  return (
    <AdminShell
      initialAdmin={{
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: admin.role,
        permissions: getRolePermissions(admin.role)
      }}
    />
  );
}
