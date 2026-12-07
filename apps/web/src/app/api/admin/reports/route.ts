import { NextResponse, type NextRequest } from "next/server";
import { generateBusinessReport, getDashboardAnalytics } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { readBoundedJson, requireAdminSession } from "@/lib/server-auth";

function boundedDays(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : 30;
  return Number.isSafeInteger(n) && n > 0 ? Math.min(365, n) : 30;
}

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "reports:read");
  if (auth.error) return auth.error;

  const prisma = getPrisma();
  const days = boundedDays(req.nextUrl.searchParams.get("days"));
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
        "Content-Disposition": `attachment; filename="tindiovault-sales-${days}d.csv"`,
        "Cache-Control": "private, no-store"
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

  return NextResponse.json({ ok: true, analytics, snapshots }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminSession(req, "reports:read");
  if (auth.error) return auth.error;

  const rawBody = await readBoundedJson(req, 8 * 1024, { allowEmpty: true });
  if (!rawBody.ok) return rawBody.error;
  const raw: unknown = rawBody.data ?? null;
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { periodDays?: unknown }) : {};
  const report = await generateBusinessReport(getPrisma(), {
    periodType: "MANUAL",
    periodDays: boundedDays(body.periodDays)
  });

  return NextResponse.json({ ok: true, report }, { headers: { "Cache-Control": "private, no-store" } });
}
