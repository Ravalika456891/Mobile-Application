export type PartnerApprovalStatus = 'Pending' | 'Approved' | 'Suspended';

export type DeliveryWorkflowStatus =
  | 'Assigned'
  | 'Accepted'
  | 'Arrived at Store'
  | 'Picked Up'
  | 'Out for Delivery'
  | 'Arrived at Customer Location'
  | 'Delivered'
  | 'Delivery Failed'
  | 'Returned to Store';

export type DeliveryIssueCategory =
  | 'Customer unavailable'
  | 'Incorrect address'
  | 'Damaged groceries'
  | 'Payment collection issue'
  | 'Vehicle breakdown'
  | 'Delivery cancellation';

export type PartnerScreenKey =
  | 'dashboard'
  | 'assigned'
  | 'order_details'
  | 'active_delivery'
  | 'confirm_delivery'
  | 'cod_collection'
  | 'earnings'
  | 'history'
  | 'notifications'
  | 'profile'
  | 'support';

export interface DeliveryPartnerProfile {
  partnerId: string;
  name: string;
  email: string;
  approvedContact: string;
  vehicleType?: string;
  vehicleNumber?: string;
  approvalStatus: PartnerApprovalStatus;
  isAvailable: boolean;
  isActive: boolean;
}

export interface DeliveryAssignmentItem {
  assignmentId: string;
  orderId: string;
  userId: string;
  partnerId: string;
  partnerName: string;
  deliveryStatus: DeliveryWorkflowStatus;
  pickupStoreName: string;
  pickupAddress: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryPin?: string;
  deliveryInstructions?: string;
  itemsSummary: { productName: string; unit: string; quantity: number }[];
  orderAmount: number;
  paymentMethod: string;
  codAmountToCollect: number;
  codCollectionStatus: 'None' | 'Pending' | 'Reported_Pending_Reconciliation' | 'Reconciled';
  acceptedAt?: string;
  deliveredAt?: string;
  durationMinutes?: number;
  earningAmount?: number;
  updatedAt: string;
}

export interface DeliveryEarningRecord {
  earningId: string;
  partnerId: string;
  orderId: string;
  basePay: number;
  incentive: number;
  adjustment: number;
  totalEarning: number;
  settlementStatus: 'Pending' | 'Settled';
  createdAt: string;
}

export interface DeliverySettlementRecord {
  settlementId: string;
  partnerId: string;
  amount: number;
  status: 'Pending' | 'Completed';
  reference?: string;
  createdAt: string;
}

export interface CodCollectionRecord {
  collectionId: string;
  orderId: string;
  partnerId: string;
  expectedAmount: number;
  reportedAmount: number;
  status: 'Reported_Pending_Reconciliation' | 'Reconciled' | 'Disputed';
  reportedAt: string;
  reconciledAt?: string;
}

export interface PartnerNotification {
  notificationId: string;
  type:
    | 'new_assignment'
    | 'assignment_cancelled'
    | 'ready_for_pickup'
    | 'delivery_instructions'
    | 'announcement'
    | 'settlement_update';
  title: string;
  body: string;
  orderId?: string;
  isRead: boolean;
  createdAt: string;
}
