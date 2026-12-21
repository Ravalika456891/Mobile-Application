export type AdminRole =
  | 'super_admin'
  | 'store_manager'
  | 'inventory_manager'
  | 'order_manager'
  | 'customer_support'
  | 'delivery_manager'
  | 'pharmacist';

export type AdminNavGroup =
  | 'Dashboard'
  | 'Orders & Delivery'
  | 'Finance'
  | 'Marketing & Promotions'
  | 'Customer Management'
  | 'Reports & Analytics'
  | 'Administration'
  | 'Catalogue & Store';

export type AdminModuleKey =
  | 'dashboard'
  | 'products'
  | 'categories'
  | 'inventory'
  | 'pharmacy'
  | 'orders'
  | 'picking-packing'
  | 'delivery-exceptions'
  | 'cod'
  | 'returns-refunds'
  | 'reconciliation'
  | 'pnl-expenses'
  | 'sales-analytics'
  | 'customer-analytics'
  | 'product-warehouse-analytics'
  | 'marketing-loyalty'
  | 'product-requests'
  | 'monitoring-backup'
  | 'customers'
  | 'coupons'
  | 'delivery'
  | 'notifications'
  | 'support'
  | 'reports'
  | 'settings'
  | 'audit'
  | 'staff-management'
  | 'roles-permissions';

export const ADMIN_ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: 'Super Admin',
  store_manager: 'Store Manager',
  inventory_manager: 'Inventory Manager',
  order_manager: 'Order Manager',
  customer_support: 'Customer Support',
  delivery_manager: 'Delivery Manager',
  pharmacist: 'Licensed Pharmacist',
};

export const canAccessModule = (
  role: AdminRole | null,
  module: AdminModuleKey,
  allowedModules?: AdminModuleKey[]
): boolean => {
  if (!role || !Array.isArray(allowedModules) || allowedModules.length === 0) {
    return false;
  }
  return allowedModules.includes(module);
};

export const canViewFullCustomerPii = (role: AdminRole | null): boolean =>
  role === 'super_admin' || role === 'store_manager';

export interface AdminUserSession {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRole;
  allowedModules: AdminModuleKey[];
}

export interface StaffMemberDoc {
  id: string;
  fullName: string;
  email: string;
  phoneE164: string;
  isActive: boolean;
  role: AdminRole;
  roleLabel: string;
  createdAt: string;
}

export interface RolePermissionConfigDoc {
  code: AdminRole;
  displayName: string;
  allowedModules: AdminModuleKey[];
  lockedModules: AdminModuleKey[];
}

export interface ProductDoc {
  id: string;
  name: string;
  category: string;
  subcategory: string;
  description: string;
  price: number;
  originalPrice?: number;
  currency: string;
  unit: string;
  stock: number;
  reservedStock?: number;
  lowStockThreshold?: number;
  image: string;
  featured: boolean;
  inStock: boolean;
  isActive?: boolean;
  isSamplePrice?: boolean;
  isSampleStock?: boolean;
  updatedAt?: string;
}

export interface CategoryDoc {
  id: string;
  name: string;
  image: string;
  description: string;
  displayOrder: number;
  isActive: boolean;
  featured?: boolean;
  subcategories?: string[];
}

export interface InventoryTxDoc {
  transactionId: string;
  productId: string;
  productName: string;
  previousStock: number;
  delta: number;
  newStock: number;
  reason: string;
  adminEmail: string;
  adminRole: string;
  createdAt: string;
}

export interface OrderDoc {
  orderId: string;
  userId: string;
  customerName?: string;
  customerPhone?: string;
  items: {
    productId: string;
    productName: string;
    unit: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
  addressSnapshot?: {
    customerName?: string;
    phoneNumber?: string;
    houseNumber?: string;
    street?: string;
    locality?: string;
    city?: string;
    postalCode?: string;
  };
  subtotal: number;
  discount: number;
  deliveryFee: number;
  handlingFee?: number;
  tax?: number;
  totalAmount: number;
  currency: string;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  assignedPartnerName?: string;
  isTestOrder?: boolean;
  isSimulatedDevOrder?: boolean;
  codCollectedAt?: string;
  codCollectedByPartnerId?: string;
  createdAt: string;
}

export interface CustomerDoc {
  uid: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  emailVerified: boolean;
  accountStatus?: 'Active' | 'Suspended';
  createdAt: string;
}

export interface CouponDoc {
  code: string;
  discountType: 'fixed' | 'percentage';
  discountValue: number;
  minOrderValue: number;
  maxDiscount: number;
  startDate?: string;
  expiryDate: string;
  usageLimit: number;
  usedCount: number;
  isActive: boolean;
  isTestCoupon?: boolean;
  featured?: boolean;
  description: string;
}

export interface DeliveryPartnerDoc {
  partnerId: string;
  name: string;
  approvedContact: string;
  vehicleNumber?: string;
  isAvailable: boolean;
  isActive: boolean;
}

export interface ServiceAreaDoc {
  postalCode: string;
  areaName: string;
  city: string;
  state: string;
  isSupported: boolean;
  deliveryFee: number;
  freeDeliveryThreshold: number;
  estimatedDelivery: string | null;
  isSampleArea?: boolean;
}

export interface SupportTicketDoc {
  ticketId: string;
  orderId: string;
  userId: string;
  category: string;
  description: string;
  status: 'Open' | 'Assigned' | 'In Progress' | 'Waiting for Customer' | 'Resolved' | 'Closed';
  assignedTo?: string;
  lastAdminResponse?: string;
  autoRefundApproved: false;
  createdAt: string;
}

export interface AnnouncementDoc {
  id: string;
  type: 'order' | 'promotional' | 'delivery' | 'announcement' | 'banner';
  title: string;
  body: string;
  scheduledAt?: string;
  isActive: boolean;
  createdAt: string;
}

export interface BusinessSettingsDoc {
  storeName: string;
  supportPhone: string;
  supportEmail: string;
  operatingHours: string;
  minOrderAmount: number;
  deliveryFee: number;
  freeDeliveryThreshold: number;
  handlingFee: number;
  taxRatePercent: number;
  maintenanceMode: boolean;
  acceptingOrders: boolean;
  cancellationPolicy: string;
}

export interface AuditLogDoc {
  logId: string;
  adminUid: string;
  adminEmail: string;
  adminRole: string;
  module: string;
  action: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: string;
}
