/**
 * QuickMart Public Business Policies — DRAFT (Pending Owner Confirmation Before Publishing)
 *
 * IMPORTANT:
 * - Zero fabricated legal names, CIN/GSTIN, addresses, emails, or unsupported timelines.
 * - All bracketed [To be confirmed ...] placeholders MUST be confirmed by the QuickMart owner
 *   before publishing live.
 * - Aligned with actual QuickMart app behaviour (billingConfig.json, serviceabilityConfig.json,
 *   orderOperationsService.ts, ProfileScreen self-service Delete Account) and applicable Indian
 *   Consumer Protection (E-Commerce) Rules, 2020 & Digital Personal Data Protection Act, 2023.
 * - Payment Policy is maintained separately in `paymentPolicyDraft.ts` and held until Razorpay
 *   onboarding is completed.
 */

export type PolicySlug =
  | 'privacy-policy'
  | 'terms-and-conditions'
  | 'refund-and-return-policy'
  | 'order-cancellation-policy'
  | 'shipping-and-delivery-policy'
  | 'account-deletion-policy'
  | 'contact-and-support'
  | 'grievance-redressal';

export interface PolicySection {
  heading: string;
  body: string[];
  bullets?: string[];
}

export interface PolicyDocument {
  slug: PolicySlug;
  webPath: string;
  shortTitle: string;
  title: string;
  subtitle: string;
  lastUpdatedLabel: string;
  statusLabel: 'Draft — Pending Confirmation';
  summary: string;
  sections: PolicySection[];
}

export const BUSINESS_IDENTITY_CONFIRMATION = {
  brandName: 'QuickMart',
  legalEntityName: '[To be confirmed — Registered Legal Entity Name]',
  registeredAddress: '[To be confirmed — Full Registered Office Address, City, State, PIN]',
  gstinOrCin: '[To be confirmed — GSTIN / CIN, if applicable]',
  supportEmail: '[To be confirmed — Official Support Email, e.g., support@yourdomain.com]',
  supportPhone: '[To be confirmed — Official Customer Care Number]',
  supportHours: '[To be confirmed — Customer Support Operating Hours]',
  grievanceOfficerName: '[To be confirmed — Grievance Officer Full Name & Designation]',
  grievanceEmail: '[To be confirmed — Dedicated Grievance Email]',
  grievanceAddress: '[To be confirmed — Grievance Officer Postal Address]',
};

export const PUBLIC_POLICIES: PolicyDocument[] = [
  {
    slug: 'privacy-policy',
    webPath: '/privacy-policy',
    shortTitle: 'Privacy Policy',
    title: 'Privacy Policy',
    subtitle: 'How QuickMart collects, uses, protects, and lets you control your personal data.',
    lastUpdatedLabel: 'Draft — Pending Final Approval',
    statusLabel: 'Draft — Pending Confirmation',
    summary:
      'Explains customer account data, delivery addresses, order history, device permissions, security safeguards, and rights under applicable Indian data protection law (including the Digital Personal Data Protection Act, 2023).',
    sections: [
      {
        heading: '1. Data Fiduciary / Business Identity',
        body: [
          `This Privacy Policy describes how ${BUSINESS_IDENTITY_CONFIRMATION.brandName} (Legal Entity: ${BUSINESS_IDENTITY_CONFIRMATION.legalEntityName}) collects and processes personal data when you use the QuickMart mobile application and website.`,
          `Registered Address: ${BUSINESS_IDENTITY_CONFIRMATION.registeredAddress}.`,
        ],
      },
      {
        heading: '2. Information We Collect',
        body: ['We collect only the information necessary to provide grocery browsing, ordering, delivery, and customer support:'],
        bullets: [
          'Account & Identity: Full name, email address, and mobile number provided during registration or login.',
          'Delivery Addresses: House/flat number, street, locality, landmark, city, state, 6-digit Indian PIN code, and optional GPS coordinates when you choose to share them.',
          'Orders & Preferences: Cart items, order history, coupons applied, notification preferences, and customer support requests.',
          'Optional Device Features: Camera (for barcode/image scanning if used) and microphone (for voice search if used), requested only with your permission.',
          'Security & Technical Logs: Authentication session metadata and non-sensitive diagnostic logs to protect accounts against unauthorized access.',
        ],
      },
      {
        heading: '3. Information We Do Not Store',
        body: [
          'QuickMart does not store raw payment card numbers, CVV codes, UPI PINs, OTPs, or net-banking passwords on its servers or in customer notifications.',
        ],
      },
      {
        heading: '4. How We Use Your Data',
        body: ['Your personal data is used strictly to:'],
        bullets: [
          'Authenticate your account and keep guest and customer data isolated.',
          'Validate serviceability, process orders, and deliver items to your chosen address.',
          'Send transactional order updates, delivery status updates, and security alerts.',
          'Send promotional offers only when you opt in; you may opt out anytime in Account → Notifications → Preferences.',
          'Respond to support inquiries, return reviews, and grievance redressal requests.',
        ],
      },
      {
        heading: '5. Data Security & Retention',
        body: [
          'We apply role-based access controls, password hashing, encrypted transport (HTTPS in production), and strict customer-data isolation between customer accounts and administrative portals.',
          'Retention Period: [To be confirmed — Retention period for completed order records/invoices required under Indian tax and accounting laws].',
        ],
      },
      {
        heading: '6. Your Rights & Contact',
        body: [
          'You can view and update your profile, manage notification preferences, and request account deletion directly from the Account section of QuickMart.',
          `For privacy requests or questions, contact: ${BUSINESS_IDENTITY_CONFIRMATION.supportEmail} or our Grievance Officer listed in the Grievance Redressal Policy.`,
        ],
      },
    ],
  },
  {
    slug: 'terms-and-conditions',
    webPath: '/terms',
    shortTitle: 'Terms & Conditions',
    title: 'Terms and Conditions',
    subtitle: 'Rules governing use of the QuickMart website, mobile app, and customer orders.',
    lastUpdatedLabel: 'Draft — Pending Final Approval',
    statusLabel: 'Draft — Pending Confirmation',
    summary:
      'Covers customer account eligibility, ordering rules, pricing and availability checks, prohibited activities, intellectual property, and governing law.',
    sections: [
      {
        heading: '1. Acceptance of Terms',
        body: [
          `By accessing or using ${BUSINESS_IDENTITY_CONFIRMATION.brandName} (${BUSINESS_IDENTITY_CONFIRMATION.legalEntityName}), you agree to these Terms and Conditions and all linked policies.`,
        ],
      },
      {
        heading: '2. Eligibility & Account Security',
        body: [
          'Guest users may browse the catalogue and build a local cart. Placing an order, saving delivery addresses, viewing order history, or tracking deliveries requires an authenticated customer account.',
          'You are responsible for maintaining the confidentiality of your login credentials and notifying us immediately of any unauthorized use.',
        ],
      },
      {
        heading: '3. Product Information, Pricing & Availability',
        body: [
          'Displayed prices, discounts, taxes, handling charges, and delivery fees are validated on our backend server at checkout before an order is confirmed.',
          'Product availability and pack images are updated regularly, though minor packaging variations by manufacturers may occur.',
          'Sample / Development Note: Certain specialized store modules currently operate in informational or sample mode and do not process regulated transactions.',
        ],
      },
      {
        heading: '4. Order Placement & Acceptance',
        body: [
          'An order is confirmed only after backend validation of account authentication, delivery address serviceability, inventory availability, and applicable payable amount.',
          'QuickMart reserves the right to cancel or decline an order if an item is unavailable, a pricing error occurs, or delivery serviceability cannot be fulfilled.',
        ],
      },
      {
        heading: '5. Acceptable Use',
        body: ['Users must not:'],
        bullets: [
          'Attempt unauthorized access to administrative portals, other customers’ accounts, or backend APIs.',
          'Submit fraudulent orders, abusive chargebacks, or false return claims.',
          'Interfere with app security, pricing validation, or automated rate limits.',
        ],
      },
      {
        heading: '6. Governing Law & Jurisdiction',
        body: [
          'These Terms are governed by the laws of India, including the Consumer Protection Act, 2019 and the Consumer Protection (E-Commerce) Rules, 2020.',
          'Jurisdiction: [To be confirmed — City/State Courts having jurisdiction].',
        ],
      },
    ],
  },
  {
    slug: 'refund-and-return-policy',
    webPath: '/refund-policy',
    shortTitle: 'Refund & Return Policy',
    title: 'Refund and Return Policy',
    subtitle: 'Eligibility, inspection rules, and refund review procedure for delivered orders.',
    lastUpdatedLabel: 'Draft — Pending Final Approval',
    statusLabel: 'Draft — Pending Confirmation',
    summary:
      'Explains how to report damaged, missing, incorrect, or defective products, category-based non-restockable safety rules, and refund approval procedures.',
    sections: [
      {
        heading: '1. When You Can Request a Return or Issue Report',
        body: ['Based on QuickMart’s order operations workflow, return requests may be submitted only after verified order delivery for eligible reasons:'],
        bullets: [
          'Damaged product received',
          'Missing product from the delivered order',
          'Incorrect product delivered',
          'Quality issue or defective product',
          'Other eligible policy reason',
        ],
      },
      {
        heading: '2. Return Reporting Window',
        body: [
          'Reporting Window: [To be confirmed — e.g., hours/days after delivery for fresh groceries vs. packaged non-perishables and electronics].',
          'Customers should attach or retain clear details (order ID and issue description; photo evidence if requested by support) to speed up verification.',
        ],
      },
      {
        heading: '3. Safety & Non-Restockable Categories',
        body: [
          'For health, food safety, and hygiene protection, QuickMart never automatically restocks returned items in the following categories:',
        ],
        bullets: [
          'Fresh fruits, vegetables, dairy, bread, eggs, meat, seafood, bakery & café items',
          'Pharmacy and healthcare products',
          'Personal care and hygiene products',
        ],
      },
      {
        heading: '4. Review & Refund Approval',
        body: [
          'Return and refund requests are reviewed by QuickMart Support and are never auto-approved without verification.',
          'Where approved for a verified paid order, refunds are initiated only for the verified captured amount (no instant cash refunds for online payments).',
          'Refund Settlement Timeline: [To be confirmed — Bank/source-method settlement window once online payments are activated].',
        ],
      },
      {
        heading: '5. How to Raise a Return Request',
        body: [
          'Open Account → My Orders → select the delivered order → tap Request Return, or reach Customer Support through the Contact Us page.',
        ],
      },
    ],
  },
  {
    slug: 'order-cancellation-policy',
    webPath: '/cancellation-policy',
    shortTitle: 'Order Cancellation Policy',
    title: 'Order Cancellation Policy',
    subtitle: 'When and how an order can be cancelled before dispatch.',
    lastUpdatedLabel: 'Draft — Pending Final Approval',
    statusLabel: 'Draft — Pending Confirmation',
    summary:
      'Matches QuickMart’s active cancellation checks: orders may be requested for cancellation prior to dispatch; dispatched or delivered orders cannot be cancelled mid-transit.',
    sections: [
      {
        heading: '1. Eligible Cancellation Stage',
        body: [
          'You may request order cancellation from Account → My Orders before the order reaches Ready for Dispatch, Out for Delivery, or Delivered status.',
          'Duplicate cancellation requests for the same order are automatically prevented.',
        ],
      },
      {
        heading: '2. When Cancellation Is Not Available',
        body: [
          'Orders already marked Ready for Dispatch, Out for Delivery, or Delivered cannot be cancelled mid-transit. If an item arrives damaged, incorrect, or missing, please use the Refund and Return Policy flow after delivery.',
          'Cutoff Rules: [To be confirmed — Any additional packing cutoff time or cancellation fee, if applicable].',
        ],
      },
      {
        heading: '3. Effect on Reserved Stock & Refunds',
        body: [
          'Cash on Delivery (COD) / Pending Orders: Reserved items are released upon approved cancellation with no payment settlement required.',
          'Verified Online Paid Orders: If approved, refund review applies only to the verified captured payment amount.',
        ],
      },
    ],
  },
  {
    slug: 'shipping-and-delivery-policy',
    webPath: '/shipping-policy',
    shortTitle: 'Shipping & Delivery Policy',
    title: 'Shipping and Delivery Policy',
    subtitle: 'Delivery zones, serviceability checks, fees, and order tracking.',
    lastUpdatedLabel: 'Draft — Pending Final Approval',
    statusLabel: 'Draft — Pending Confirmation',
    summary:
      'Explains PIN-code serviceability validation, current development fee configuration (pending final business confirmation), scheduled delivery, and live tracking.',
    sections: [
      {
        heading: '1. Serviceable Delivery Areas',
        body: [
          'Delivery availability is checked at checkout using your 6-digit Indian PIN code.',
          'Confirmed Live Service Areas: [To be confirmed — List of active cities/PIN codes before launch. Current app config contains sample development zones only.]',
        ],
      },
      {
        heading: '2. Delivery Charges & Taxes',
        body: [
          'Exact delivery fees, handling fees, taxes, and any free-delivery thresholds are calculated and shown clearly at checkout before order placement.',
          'Current App Draft Defaults (Pending Owner Confirmation): [To be confirmed — confirm or replace sample defaults: delivery fee ₹25, free delivery at ₹299+, handling fee ₹5 waived at ₹799+, GST as applicable per product category].',
        ],
      },
      {
        heading: '3. Estimated Delivery Time & Slots',
        body: [
          'Estimated delivery times depend on store proximity, PIN code serviceability, item availability, weather, and traffic conditions.',
          'Operating Hours & Delivery Windows: [To be confirmed — Standard delivery hours, express/scheduled slot rules, and holiday schedule].',
        ],
      },
      {
        heading: '4. Order Tracking & Missed Delivery',
        body: [
          'Authenticated customers can track order progress (confirmed, packing, dispatch, out for delivery, delivered) in the Live Track tab.',
          'Failed / Undelivered Orders: [To be confirmed — Re-attempt policy and contact procedure if customer is unreachable].',
        ],
      },
    ],
  },
  {
    slug: 'account-deletion-policy',
    webPath: '/account-deletion',
    shortTitle: 'Account Deletion Policy',
    title: 'Account Deletion Policy',
    subtitle: 'How to permanently delete your QuickMart customer account and associated data.',
    lastUpdatedLabel: 'Draft — Pending Final Approval',
    statusLabel: 'Draft — Pending Confirmation',
    summary:
      'Public instructions for self-service in-app account deletion and support-assisted deletion requests, in compliance with Google Play, App Store, and Indian data protection rules.',
    sections: [
      {
        heading: '1. Self-Service Account Deletion (In-App)',
        body: ['Authenticated customers can delete their account directly inside QuickMart:'],
        bullets: [
          'Open the Account tab.',
          'Scroll to the bottom menu and tap "Delete Account".',
          'Confirm your account password (minimum 6 characters when backend auth is active) and optionally provide a reason.',
          'Submit to request account deletion and sign out.',
        ],
      },
      {
        heading: '2. Request Deletion Without App Access',
        body: [
          `If you cannot log in, email ${BUSINESS_IDENTITY_CONFIRMATION.supportEmail} from your registered email address with the subject "Account Deletion Request" so our team can verify ownership and process your request.`,
        ],
      },
      {
        heading: '3. What Gets Deleted vs. Retained',
        body: ['Upon verified account deletion:'],
        bullets: [
          'Deleted / Deactivated: Customer profile access, active sessions/refresh tokens, saved notification preferences, and local cached cart data on your device.',
          'Retained Only Where Legally Required: [To be confirmed — Statutory invoice, tax, completed order, and dispute/audit logs retained strictly for the period required under Indian law].',
        ],
      },
      {
        heading: '4. Processing Timeline & Active Orders',
        body: [
          'Processing Timeline: [To be confirmed — e.g., immediate deactivation and final purge timeline in days].',
          'Please complete or resolve any active orders, refunds, or open support tickets before submitting an account deletion request.',
        ],
      },
    ],
  },
  {
    slug: 'contact-and-support',
    webPath: '/contact',
    shortTitle: 'Contact Us & Support',
    title: 'Contact Us and Customer Support',
    subtitle: 'How to reach QuickMart for order help, returns, feedback, and product requests.',
    lastUpdatedLabel: 'Draft — Pending Final Approval',
    statusLabel: 'Draft — Pending Confirmation',
    summary:
      'Verified contact placeholders for customer care, in-app Help & Support assistant, order-specific tickets, and feedback.',
    sections: [
      {
        heading: '1. Business & Support Contact Details',
        body: [
          `Brand Name: ${BUSINESS_IDENTITY_CONFIRMATION.brandName}`,
          `Legal Entity: ${BUSINESS_IDENTITY_CONFIRMATION.legalEntityName}`,
          `Support Email: ${BUSINESS_IDENTITY_CONFIRMATION.supportEmail}`,
          `Customer Care Phone: ${BUSINESS_IDENTITY_CONFIRMATION.supportPhone}`,
          `Support Hours: ${BUSINESS_IDENTITY_CONFIRMATION.supportHours}`,
          `Registered Address: ${BUSINESS_IDENTITY_CONFIRMATION.registeredAddress}`,
        ],
      },
      {
        heading: '2. In-App Support Options',
        body: ['For faster order-specific resolution, signed-in customers can use:'],
        bullets: [
          'Account → Help & Support (FAQ, Returns, Care)',
          'Account → My Orders → select an order → Report Issue / Request Return',
          'Account → Request a Missing Product',
          'Account → Share App & Service Feedback',
        ],
      },
      {
        heading: '3. Safety Notice',
        body: [
          'QuickMart support will never ask for your account password, OTP, UPI PIN, card number, or CVV.',
        ],
      },
    ],
  },
  {
    slug: 'grievance-redressal',
    webPath: '/grievance-redressal',
    shortTitle: 'Grievance Redressal',
    title: 'Grievance Redressal Policy',
    subtitle: 'Escalation mechanism in accordance with the Consumer Protection (E-Commerce) Rules, 2020.',
    lastUpdatedLabel: 'Draft — Pending Final Approval',
    statusLabel: 'Draft — Pending Confirmation',
    summary:
      'Provides Grievance Officer contact placeholders and acknowledgement/resolution escalation process for unresolved customer or privacy complaints.',
    sections: [
      {
        heading: '1. Grievance Officer Details',
        body: [
          `Name & Designation: ${BUSINESS_IDENTITY_CONFIRMATION.grievanceOfficerName}`,
          `Email: ${BUSINESS_IDENTITY_CONFIRMATION.grievanceEmail}`,
          `Postal Address: ${BUSINESS_IDENTITY_CONFIRMATION.grievanceAddress}`,
          `Working Hours: ${BUSINESS_IDENTITY_CONFIRMATION.supportHours}`,
        ],
      },
      {
        heading: '2. How to Submit a Grievance',
        body: [
          'If your concern was not resolved through standard Customer Support, write to the Grievance Officer with:',
        ],
        bullets: [
          'Your full name and registered email/phone number',
          'Relevant Order ID or Support Ticket ID (if applicable)',
          'Clear description of the issue and expected resolution',
          'Do NOT include passwords, OTPs, CVV, or UPI PINs',
        ],
      },
      {
        heading: '3. Acknowledgement & Resolution Timeline',
        body: [
          'Acknowledgement & Resolution Timelines: [To be confirmed — Statutory acknowledgement and resolution timelines aligned with the Consumer Protection (E-Commerce) Rules, 2020 — e.g., acknowledgement within 48 hours and resolution within 1 month — to be confirmed by owner prior to publishing].',
        ],
      },
    ],
  },
];

export const getPolicyBySlug = (slug?: string | null): PolicyDocument => {
  if (!slug) return PUBLIC_POLICIES[0];
  return (
    PUBLIC_POLICIES.find((p) => p.slug === slug) || PUBLIC_POLICIES[0]
  );
};
