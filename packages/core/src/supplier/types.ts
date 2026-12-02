export interface SupplierProductDTO {
  supplierProductId: string;
  skuHint: string;
  title: string;
  categorySlug: string;
  categoryName: string;
  shortDescription: string;
  description: string;
  deliveryInstructions?: string;
  warrantyTerms?: string;
  supplierCostDecimal: number;
  supplierCurrency: string;
  stock: number;
  stockUnlimited?: boolean;
  deliveryMode?: "INSTANT" | "MANUAL" | "UNKNOWN";
  resaleAuthorizedBySupplierDocs?: boolean;
  authorizationNoteHint?: string;
}

export interface SupplierBalanceDTO {
  availableBalanceUsd: number;
  currency: string;
  updatedAt: Date;
}

export interface SupplierCreateOrderInput {
  idempotencyKey: string;
  internalOrderId: string;
  supplierProductId: string;
  quantity: number;
  expectedMaxUnitCostUsd: number;
  buyerInfo?: string;
}

export type SupplierCreateOrderResult =
  | {
      outcome: "FULFILLED";
      supplierOrderId: string | null;
      deliveryPayload: Record<string, unknown>;
      deliverySummary: string;
      unitCostDecimal: number;
    }
  | {
      outcome: "PROCESSING";
      supplierOrderId: string;
      unitCostDecimal?: number;
    }
  | {
      outcome: "DEFINITIVE_FAILURE";
      errorCode: string;
      errorMessage: string;
      httpStatus?: number;
    }
  | {
      outcome: "UNCERTAIN";
      errorCode: string;
      errorMessage: string;
      httpStatus?: number;
      supplierOrderId?: string;
    };

export interface SupplierOrderStatusResult {
  found: boolean;
  status: "FULFILLED" | "PROCESSING" | "FAILED" | "NOT_FOUND";
  supplierOrderId?: string;
  deliveryPayload?: Record<string, unknown>;
  deliverySummary?: string;
  unitCostDecimal?: number;
  reason?: string;
}

export interface SupplierAdapterHealth {
  mode: "mock" | "http";
  configured: boolean;
  docsVerified: boolean;
  livePurchasesEnabled: boolean;
  circuitState: "CLOSED" | "OPEN" | "HALF_OPEN";
  consecutiveFailures: number;
  lastError: string | null;
}

export interface SupplierAdapter {
  readonly mode: "mock" | "http";
  supportsIdempotentCreate(): boolean;
  authenticate(): Promise<{ ok: boolean; message: string }>;
  getBalance(): Promise<SupplierBalanceDTO>;
  listProducts(): Promise<SupplierProductDTO[]>;
  getProductStock(supplierProductId: string): Promise<{
    supplierProductId: string;
    stock: number;
    stockUnlimited?: boolean;
    available: boolean;
  }>;
  createOrder(input: SupplierCreateOrderInput): Promise<SupplierCreateOrderResult>;
  getOrderStatus(params: {
    supplierOrderId?: string;
    idempotencyKey: string;
  }): Promise<SupplierOrderStatusResult>;
  verifyWebhookSignature(
    rawBody: string,
    signatureHeader: string | null,
    timestampHeader?: string | null
  ): boolean;
  getHealth(): SupplierAdapterHealth;
}
