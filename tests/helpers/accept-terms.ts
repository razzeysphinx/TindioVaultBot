import type { APIRequestContext } from "@playwright/test";

export async function acceptFixtureTermsHttp(request: APIRequestContext, headers: Record<string, string>) {
  const response = await request.get("/api/miniapp/bootstrap", { headers });
  if (!response.ok()) throw new Error("Terms fixture bootstrap failed");
  const { brand } = (await response.json()) as { brand: { termsRevisionId: string } };
  if (!brand.termsRevisionId) throw new Error("Missing fixture revision");
  return request.post("/api/miniapp/terms/accept", {
    headers,
    data: { revisionId: brand.termsRevisionId }
  });
}
