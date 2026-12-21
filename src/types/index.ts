export type CategoryId =
  | 'all'
  // Phase 1: Core Grocery (1-13)
  | 'fruits-vegetables'
  | 'dairy-bread-eggs'
  | 'atta-rice-dal-grains'
  | 'masala-spices'
  | 'cooking-oils-essentials'
  | 'snacks-munchies'
  | 'biscuits-bakery'
  | 'beverages-drinks'
  | 'tea-coffee-breakfast'
  | 'instant-food'
  | 'frozen-icecream'
  | 'sauces-spreads'
  | 'meat-seafood-eggs'
  | 'dry-fruits-nuts-seeds'
  // Phase 2: Everyday Essentials (15-22)
  | 'personal-care'
  | 'beauty-cosmetics'
  | 'home-care'
  | 'baby-care'
  | 'pet-care'
  | 'kitchen-dining'
  | 'home-living'
  | 'stationery-office'
  // Phase 3: Lifestyle Marketplace (22-28)
  | 'electronics-accessories'
  | 'fashion-accessories'
  | 'jewellery-accessories'
  | 'health-wellness'
  | 'toys-games'
  | 'pooja-essentials'
  | 'books-gifts'
  // Compatibility & Legacy Aliases
  | 'vegetables'
  | 'fruits'
  | 'rice-grains'
  | 'dairy'
  | 'snacks'
  | 'beverages'
  | 'cooking-essentials'
  | 'bakery'
  | 'frozen-foods'
  | 'pet-supplies'
  | 'kitchen-home'
  | 'household'
  | 'groceries'
  | 'icecreams'
  | 'clothing'
  | 'accessories'
  | 'stationery';

export interface Category {
  id: CategoryId;
  name: string;
  icon: string;
  badge?: string;
  color: string;
  image?: string;
  subcategories?: string[];
  description?: string;
  featured?: boolean;
}

export interface NutritionInfo {
  servingSize?: string;
  energy?: string;
  calories?: number | string;
  carbohydrates?: string | number;
  sugars?: string | number;
  addedSugar?: string | number;
  protein?: string | number;
  fat?: string | number;
  sodium?: string | number;
  potassium?: string | number;
  calcium?: string | number;
  vitaminC?: string | number;
  vitaminD?: string | number;
  [key: string]: any;
}

export interface VolumeOption {
  size: string;
  price: number;
  originalPrice?: number;
}

export interface ProductVariant {
  id?: string;
  sku?: string;
  name?: string;          // Variant display name, e.g. '500g', 'XL', 'Ruby Red'
  size?: string;          // e.g. '500g', '1kg', 'XL', '250 ml', '128GB'
  color?: string;         // e.g. 'Midnight Blue', 'Matte Black'
  colorCode?: string;     // e.g. '#000000', '#10B981'
  shade?: string;         // e.g. 'Ruby Red', 'Warm Beige'
  material?: string;      // e.g. '100% Cotton', 'Pure Brass'
  model?: string;         // e.g. 'Pro', 'Max'
  price: number;
  originalPrice?: number;
  stock?: number;
  stockCount?: number;
  inStock?: boolean;
}

export interface ProductAttribute {
  name: string;
  value: string;
}

export type AddressTypeLabel = 'Home' | 'Work' | 'Hostel' | 'Family' | 'Gift' | 'Other';

export type DeliveryType = 'express' | 'standard' | 'saver' | 'scheduled';

export type PackagingPreference = 'standard' | 'minimal_no_bag' | 'reusable_where_available';

export interface CustomerAddress {
  addressId: string;
  userId: string;
  customerName: string;
  phoneNumber: string;
  houseNumber: string;
  buildingName: string;
  street: string;
  locality: string;
  landmark: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  addressType: AddressTypeLabel;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceabilityEvaluation {
  postalCode: string;
  isValidFormat: boolean;
  isServiceable: boolean;
  isSampleArea: boolean;
  areaName: string;
  city: string;
  state: string;
  estimatedDelivery: string | null;
  deliveryFee: number;
  freeDeliveryThreshold: number;
  statusMessage: string;
}

export interface DeliveryAddress {
  id: string;
  addressId?: string;
  userId?: number | string;
  type?: 'home' | 'office' | 'work' | 'other' | string;
  addressType?: AddressTypeLabel;
  name?: string;
  customerName?: string;
  phoneNumber?: string;
  houseNumber?: string;
  buildingName?: string;
  flat?: string;
  street?: string;
  locality?: string;
  landmark?: string;
  title: string;        // 'Home' | 'Work' | 'Other'
  address: string;
  pincode: string;
  postalCode?: string;
  city?: string;
  state?: string;
  country?: string;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string;
  isDefault?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface DeliveryZone {
  id?: string;
  name?: string;
  description?: string;
  pincode: string;
  pincodes?: string[];
  area: string;
  city: string;
  isServiceable: boolean;
  deliveryTimeMins: number;
  estimatedMinutes?: number;
  deliveryFee: number;
  minOrderAmount?: number;
  freeDeliveryThreshold: number;
}

export interface Product {
  id: string;
  sku?: string;
  name: string;
  category: CategoryId;
  subcategory: string;
  price: number;
  originalPrice?: number;
  weightOrSize: string;
  rating: number;
  reviewsCount: number;
  deliveryTimeMins: number;
  image: string;
  images?: string[];
  inStock: boolean;
  stockCount: number;
  description: string;
  tags?: string[];
  collections?: string[];
  brand?: string;
  discountPercentage?: number;
  featured?: boolean;
  isSamplePrice?: boolean;
  isSampleStock?: boolean;
  currency?: string;
  createdAt?: string;
  updatedAt?: string;

  // Reusable variant & attributes system
  variants?: ProductVariant[];
  volumeOptions?: VolumeOption[];
  attributes?: ProductAttribute[];
  specifications?: ProductAttribute[];

  // Food & Grocery Specifications
  isVeg?: boolean;
  isNonVeg?: boolean;

  // Multi-Platform E-commerce, Fashion & Beauty Attributes (Amazon/Flipkart/Myntra/Nykaa/BigBasket)
  deliveryEligibility?: 'quick' | 'standard' | 'scheduled' | 'pharmacy' | 'cafe' | 'print';
  deliveryEstimateLabel?: string;
  warrantyInfo?: string;
  returnPolicy?: string;
  countryOfOrigin?: string;
  manufacturer?: string;
  fabricCare?: string;
  sizeChart?: string;
  beautyConcern?: string;
  shadeOptions?: { name: string; hex: string }[];
  isVegan?: boolean;
  isJainFriendly?: boolean;
  storageType?: 'ambient' | 'refrigerated' | 'frozen';
  temperature?: string;
  freshnessBadge?: string;
  meatCut?: string;
  unit?: string;
  availableQuantity?: number;
  flavour?: string;
  sugarLabel?: 'Sugar-Free' | 'Low-Sugar' | 'Zero Added Sugar' | 'Naturally Sweet' | 'Classic';
  isSugarVerified?: boolean;
  ingredients?: string;
  nutritionInfo?: NutritionInfo;
  shelfLife?: string;
  expiryDate?: string;
  storageInstructions?: string;

  // Lifestyle, Beauty & Electronics Specifications
  skinType?: string;
  hairType?: string;
  shade?: string;
  color?: string;
  size?: string;
  material?: string;
  gender?: 'Men' | 'Women' | 'Kids' | 'Unisex';
  modelNumber?: string;
  warranty?: string;
  storageCapacity?: string;
  ageGroup?: string;
  author?: string;
  publisher?: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
  selectedVariant?: ProductVariant;
}

export type OrderStatus =
  | 'Pending'
  | 'Order Placed'
  | 'Confirmed'
  | 'Order Confirmed'
  | 'Preparing'
  | 'Packed'
  | 'Delivery Partner Assigned'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled';

export type TrackingOrderStatus =
  | 'Order Placed'
  | 'Awaiting Payment'
  | 'Order Confirmed'
  | 'Picking'
  | 'Packing'
  | 'Preparing'
  | 'Packed'
  | 'Ready for Dispatch'
  | 'Delivery Partner Assigned'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Delivery Failed'
  | 'Partially Fulfilled'
  | 'Cancellation Requested'
  | 'Cancelled';

export interface OrderStatusEvent {
  eventId: string;
  orderId: string;
  status: TrackingOrderStatus;
  note?: string;
  timestamp: string;
  updatedByRole?: 'system' | 'admin' | 'delivery_partner';
}

export type NotificationCategory = 'order' | 'payment' | 'promotional';

export interface CustomerNotification {
  notificationId: string;
  userId: string;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  orderId?: string | null;
  productId?: string | null;
  targetScreen?: 'order' | 'product' | 'alerts' | 'kitchen' | 'lists';
  deliveryStatus?: string;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationPreferences {
  orderUpdates: boolean;
  paymentUpdates: boolean;
  promotionalOffers: boolean;
}

export interface DeliveryPartnerAssignment {
  assignmentId: string;
  orderId: string;
  userId: string;
  partnerId: string;
  partnerName: string;
  approvedContact: string;
  pickupStatus: 'Pending' | 'Picked Up';
  deliveryStatus: 'Assigned' | 'Out for Delivery' | 'Delivered' | 'Cancelled';
  estimatedDeliveryTime?: string | null;
  updatedAt: string;
}

export interface DeliveryLocationSnapshot {
  enabled: boolean;
  available: boolean;
  latitude: number | null;
  longitude: number | null;
  updatedAt: string | null;
  isStale: boolean;
  statusMessage: string;
}

export type SupportTicketCategory =
  | 'Order not received'
  | 'Missing products'
  | 'Damaged products'
  | 'Incorrect products'
  | 'Payment issues'
  | 'Refund issues'
  | 'Delivery delays'
  | 'Cancellation requests';

export interface SupportTicket {
  ticketId: string;
  orderId: string;
  userId: string;
  category: SupportTicketCategory;
  description: string;
  status: 'Open' | 'In Review' | 'Resolved' | 'Closed';
  autoRefundApproved: false;
  createdAt: string;
  updatedAt: string;
}

export interface OrderReview {
  reviewId: string;
  orderId: string;
  userId: string;
  orderRating: number;
  deliveryRating: number;
  feedback: string;
  qualityIssues: string[];
  createdAt: string;
}

export type OrderStage =
  | OrderStatus
  | 'Placed'
  | 'CONFIRMED'
  | 'PACKING'
  | 'RIDER_ASSIGNED'
  | 'OUT_FOR_DELIVERY'
  | 'ARRIVING'
  | 'DELIVERED';

export type PaymentMethodType =
  | 'COD'
  | 'UPI'
  | 'DEBIT_CARD'
  | 'CREDIT_CARD'
  | 'NET_BANKING'
  | 'RAZORPAY';

export type PaymentStatus =
  | 'Pending'
  | 'COD_Simulated_Dev'
  | 'Authorized'
  | 'Captured'
  | 'Paid'
  | 'Failed'
  | 'Partially Refunded'
  | 'Refunded';

export interface OrderItemSnapshot {
  productId: string;
  productName: string;
  unit: string;
  quantity: number;
  unitPricePaise: number;
  unitPrice: number;
  lineTotalPaise: number;
  lineTotal: number;
  image?: string;
  variantId?: string;
  variantName?: string;
}

export interface FirestoreCartItemDoc {
  productId: string;
  variantId?: string;
  quantity: number;
  addedAt: string;
  updatedAt: string;
}

export interface BillBreakdown {
  currency: string;
  currencySymbol: string;
  itemSubtotalPaise: number;
  mrpTotalPaise: number;
  productDiscountPaise: number;
  couponDiscountPaise: number;
  deliveryFeePaise: number;
  handlingFeePaise: number;
  taxPaise: number;
  tipPaise: number;
  giftPackagingFeePaise?: number;
  deliveryType?: DeliveryType;
  totalPayablePaise: number;
  totalSavingsPaise: number;
  taxLabel: string;
  isClientEstimate: boolean;
  disclaimer: string;
  // Rupee display convenience values derived from integer paise
  itemSubtotal: number;
  productDiscount: number;
  couponDiscount: number;
  deliveryFee: number;
  handlingFee: number;
  tax: number;
  tip: number;
  giftPackagingFee?: number;
  totalPayable: number;
  totalSavings: number;
}

export interface FirestoreCoupon {
  code: string;
  discountType: 'fixed' | 'percentage';
  discountValue: number;
  minOrderValue: number;
  maxDiscount: number;
  expiryDate: string;
  usageLimit: number;
  usedCount: number;
  isActive: boolean;
  isTestCoupon: boolean;
  description: string;
}

export interface RiderInfo {
  name: string;
  phone: string;
  rating: number;
  vehicle: string;
  vehicleNumber: string;
  avatar: string;
  currentLatProgress: number; // 0 to 1 for progress on route
}

export interface Order {
  id: string;
  orderId?: string;
  userId?: string;
  createdAt: Date | string;
  updatedAt?: Date | string;
  items: CartItem[];
  itemSnapshots?: OrderItemSnapshot[];
  subtotal: number;
  deliveryFee: number;
  handlingFee?: number;
  tax?: number;
  discount: number;
  tip: number;
  total: number;
  totalAmount?: number;
  currency?: string;
  status: OrderStage;
  orderStatus?: OrderStatus;
  stage?: OrderStage;
  estimatedDeliveryMins: number;
  remainingSeconds: number;
  rider: RiderInfo;
  riderName?: string;
  riderPhone?: string;
  deliveryAddress: string;
  deliveryAddressSnapshot?: CustomerAddress;
  deliveryInstructions?: string;
  paymentMethod: string;
  paymentStatus?: PaymentStatus;
  gatewayOrderId?: string;
  transactionReference?: string;
  paymentCompletedAt?: string | null;
  refundStatus?: string | null;
  couponCode?: string | null;
  idempotencyKey?: string;
  isSimulatedDevOrder?: boolean;
  cancellationRequested?: boolean;
  deliveryType?: DeliveryType;
  scheduledDate?: string | null;
  scheduledTimeSlot?: string | null;
  packagingPreference?: PackagingPreference;
  isGift?: boolean;
  giftMessage?: string | null;
  giftRecipient?: string | null;
  giftHidePrices?: boolean;
  giftPackagingFee?: number;
}

export interface Coupon {
  code: string;
  discountType?: 'fixed' | 'percentage';
  discountValue?: number;
  discountPercentage: number;
  maxDiscount: number;
  minOrder: number;
  minOrderValue?: number;
  expiryDate?: string;
  usageLimit?: number;
  usedCount?: number;
  isActive?: boolean;
  isTestCoupon?: boolean;
  description: string;
}

export interface User {
  id: number;
  name: string;
  mobile: string;
  createdAt?: string;
}
