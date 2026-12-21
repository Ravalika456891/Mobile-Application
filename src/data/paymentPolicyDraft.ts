/**
 * QuickMart Payment Policy — SEPARATE DRAFT (HELD — NOT ACTIVATED)
 *
 * Activation gate: Publish ONLY after Razorpay merchant onboarding, live KYC approval,
 * webhook verification, and owner sign-off are completed.
 * Keep Razorpay on hold until explicitly approved.
 */

export const PAYMENT_POLICY_DRAFT = {
  slug: 'payment-policy',
  status: 'HELD_PENDING_RAZORPAY_ONBOARDING' as const,
  isPublished: false,
  title: 'Payment Policy (Draft — On Hold)',
  activationRequirement:
    'Activate only after Razorpay onboarding, live keys, webhook secret, and owner policy approval are finalized.',
  sections: [
    {
      heading: '1. Supported Payment Methods (Planned)',
      body: [
        'Once online payment onboarding is approved, eligible methods supported by the merchant account (such as UPI, cards, net banking, and wallets via Razorpay) may be enabled alongside Cash on Delivery (COD) where serviceable.',
      ],
    },
    {
      heading: '2. Server-Side Amount Validation & Security',
      body: [
        'All payable totals (item prices, discounts, coupons, taxes, handling, and delivery fees) are validated on the backend server prior to order or payment creation.',
        'QuickMart never stores card numbers, CVV, UPI PINs, OTPs, or net-banking passwords.',
      ],
    },
    {
      heading: '3. Payment Confirmation & Failed Attempts',
      body: [
        'Orders using online payment are confirmed only after verified backend payment signature and capture status confirmation.',
        'If a payment fails, times out, or is cancelled, the customer’s cart is preserved so they can safely retry without duplicate orders.',
      ],
    },
    {
      heading: '4. Refunds & Reconciliation',
      body: [
        'Approved refunds are processed only against verified captured payments. Exact bank settlement timelines: [To be confirmed after Razorpay onboarding].',
      ],
    },
  ],
};
