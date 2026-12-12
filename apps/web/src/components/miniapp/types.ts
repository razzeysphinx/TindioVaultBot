export interface MiniAppCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  icon: string | null;
  productCount: number;
}

export interface MiniAppProduct {
  id: string;
  sku: string;
  slug: string;
  title: string;
  shortDescription: string;
  description: string;
  deliveryInstructions: string | null;
  warrantyTerms: string | null;
  sellingPriceXtr: number;
  stock: number;
  stockUnlimited: boolean;
  deliveryMode: "INSTANT" | "MANUAL" | "UNKNOWN";
  inStock: boolean;
  isFeatured: boolean;
  category: {
    id: string;
    slug: string;
    name: string;
    icon: string | null;
  };
}

export interface MiniAppCartItem {
  id: string;
  productId: string;
  quantity: number;
  unitPriceXtr: number;
  lineTotalXtr: number;
  available: boolean;
  stock: number;
  stockUnlimited: boolean;
  deliveryMode: "INSTANT" | "MANUAL" | "UNKNOWN";
  product: {
    id: string;
    sku: string;
    slug: string;
    title: string;
    shortDescription: string;
    sellingPriceXtr: number;
    categoryName: string;
  };
}

export interface MiniAppCart {
  items: MiniAppCartItem[];
  totalXtr: number;
  totalQuantity: number;
  hasUnavailable: boolean;
}

export interface MiniAppOrder {
  id: string;
  orderNumber: string;
  status: string;
  source: string;
  totalXtr: number;
  failureReason: string | null;
  createdAt: string;
  paidAt: string | null;
  fulfilledAt: string | null;
  requiresManualReview?: boolean;
  acceptedTermsVersion?: string | null;
  termsEvidenceRecorded?: boolean;
  items: Array<{
    id: string;
    productTitleSnapshot: string;
    skuSnapshot: string;
    deliveryModeSnapshot?: "INSTANT" | "MANUAL" | "UNKNOWN";
    quantity: number;
    unitPriceXtr: number;
    lineTotalXtr: number;
  }>;
  delivery: {
    id: string;
    deliverySummary: string;
    deliveredAt: string;
  } | null;
  refundRequests: Array<{
    id: string;
    status: string;
    requestedXtr: number;
  }>;
}

export interface MiniAppTicket {
  id: string;
  ticketNumber: string;
  category: string;
  subject: string;
  status: string;
  createdAt: string;
  messages: Array<{
    id: string;
    senderType: string;
    body: string;
    createdAt: string;
  }>;
}

export interface PendingCheckout {
  id: string;
  orderNumber: string;
  totalXtr: number;
  expiresAt: string | null;
  paymentPending: boolean;
  termsOutdated?: boolean;
  multiple: boolean;
  canResume: boolean;
  items: Array<{
    productId: string;
    quantity: number;
    productTitleSnapshot: string;
    lineTotalXtr: number;
  }>;
}

export interface MiniAppBootstrap {
  user: {
    id: string;
    telegramId: string;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    acceptedTermsAt: string | null;
    acceptedTermsVersion: string | null;
  };
  brand: {
    name: string;
    supportHandle: string;
    termsRevisionId: string;
    termsVersion: string;
    termsText: string;
  };
  flags: {
    livePaymentsEnabled: boolean;
    canDevSimulatePayment: boolean;
    isLiveSupplierMode: boolean;
    supplierMode: string;
  };
  categories: MiniAppCategory[];
  featuredProducts: MiniAppProduct[];
  products: MiniAppProduct[];
  cart: MiniAppCart;
  pendingCheckout?: PendingCheckout | null;
}
