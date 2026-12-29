/**
 * TEMPORARY offline-fallback compatibility shim for Phase A duplicate soft-deactivation.
 *
 * The Azure backend (`Product.isActive = false`) is the authoritative source of catalog
 * availability. This map exists ONLY to prevent verified equivalent duplicates from
 * reappearing if the app falls back to bundled `src/data/*.ts` while offline.
 *
 * Held for manual business review (NOT deactivated here):
 * - sn-cake-britannia-rusk (273g, MRP 50) vs bk-6 (300g, MRP 55)
 * - fruit-107 (1 pc, Rs.75) vs fruit-122 (Kiran ~2.5 kg, Rs.99)
 * - bk-3 (unbranded, Rs.110) vs bk-5 (Artisan Bakery, Rs.95)
 */
export const DEACTIVATED_PRODUCT_MAP: Readonly<Record<string, string>> = {
  '101': 'Diagnostic Apple record (non-storefront)',
  'fv-1': 'veg-101', // Farm Fresh Red Tomatoes (500g) -> Tomato (500g)
  'kd-1': 'kh-1', // Prestige Granite Frying Pan 24cm -> kh-1
  'sn-inst-maggi-noodles': 'inst-1', // Maggi 2-Min Masala Pack of 4 -> inst-1
  'fruit-108': 'fruit-121', // Papaya (1 pc) -> Fresh Papaya (approx 1 kg)
  'pc-sf-03': 'pc-3', // Nivea Soft Light Cream 200ml -> pc-3
  'pc-sf-01': 'pc-6', // Himalaya Purifying Neem Face Wash 150ml -> pc-6
  'sn-cake-britannia-rusk': 'bk-6', // Britannia Toastea Rusk -> bk-6
};

export const DEACTIVATED_PRODUCT_IDS: ReadonlySet<string> = new Set(
  Object.keys(DEACTIVATED_PRODUCT_MAP)
);

export function isDeactivatedProductId(id: string | number | null | undefined): boolean {
  if (id === null || id === undefined) return false;
  return DEACTIVATED_PRODUCT_IDS.has(String(id).trim());
}
