import { NextResponse, type NextRequest } from "next/server";
import { generateBusinessReport, getDashboardAnalytics } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "reports:read");
  if (auth.error) return auth.error;

  const prisma = getPrisma();
  const days = Number(req.nextUrl.searchParams.get("days") ?? "30") || 30;
  const format = req.nextUrl.searchParams.get("format") ?? "json";

  if (format === "csv") {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const orders = await prisma.order.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      include: { user: { select: { telegramId: true, username: true } } }
    });

    const header = [
      "orderNumber",
      "createdAt",
      "status",
      "source",
      "telegramId",
      "totalXtr",
      "estimatedGrossUsd",
      "estimatedSupplierCostUsd",
      "estimatedProfitUsd",
      "realizedRevenueUsd",
      "realizedSupplierCostUsd",
      "realizedRefundUsd",
      "realizedProfitUsd"
    ].join(",");

    const rows = orders.map((o) =>
      [
        o.orderNumber,
        o.createdAt.toISOString(),
        o.status,
        o.source,
        o.user.telegramId,
        o.totalXtr,
        o.estimatedGrossUsd.toString(),
        o.estimatedSupplierCostUsd.toString(),
        o.estimatedProfitUsd.toString(),
        o.realizedRevenueUsd?.toString() ?? "",
        o.realizedSupplierCostUsd?.toString() ?? "",
        o.realizedRefundUsd?.toString() ?? "",
        o.realizedProfitUsd?.toString() ?? ""
      ].join(",")
    );

    return new NextResponse([header, ...rows].join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="tindiovault-sales-${days}d.csv"`
      }
    });
  }

  const [analytics, snapshots] = await Promise.all([
    getDashboardAnalytics(prisma, { periodDays: days }),
    prisma.businessReport.findMany({
      orderBy: { createdAt: "desc" },
      take: 15
    })
  ]);

  return NextResponse.json({ ok: true, analytics, snapshots });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminSession(req, "reports:read");
  if (auth.error) return auth.error;

  const body = (await req.json().catch(() => ({}))) as { periodDays?: number };
  const report = await generateBusinessReport(getPrisma(), {
    periodType: "MANUAL",
    periodDays: Math.min(365, Math.max(1, body.periodDays ?? 30))
  });

  return NextResponse.json({ ok: true, report });
}
