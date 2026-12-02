export function hasStock(
  product: { supplierStock: number; supplierStockUnlimited: boolean },
  quantity = 1
): boolean {
  return (
    Number.isSafeInteger(quantity) &&
    quantity > 0 &&
    (product.supplierStockUnlimited || product.supplierStock >= quantity)
  );
}

export function formatStock(stock: number, unlimited: boolean): string {
  return unlimited ? "Unlimited" : String(stock);
}
