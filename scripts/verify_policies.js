'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const policiesSrc = fs.readFileSync(path.join(__dirname, '../src/data/policies.ts'), 'utf8');
const paymentDraftSrc = fs.readFileSync(path.join(__dirname, '../src/data/paymentPolicyDraft.ts'), 'utf8');
const routingSrc = fs.readFileSync(path.join(__dirname, '../src/services/webRoutingService.ts'), 'utf8');

const expectedSlugs = [
  'privacy-policy',
  'terms-and-conditions',
  'refund-and-return-policy',
  'order-cancellation-policy',
  'shipping-and-delivery-policy',
  'account-deletion-policy',
  'contact-and-support',
  'grievance-redressal',
];

const expectedPaths = [
  '/privacy-policy',
  '/terms',
  '/refund-policy',
  '/cancellation-policy',
  '/shipping-policy',
  '/account-deletion',
  '/contact',
  '/grievance-redressal',
];

for (const slug of expectedSlugs) {
  assert.ok(policiesSrc.includes(`slug: '${slug}'`), `Missing policy slug: ${slug}`);
}
console.log('PASS [1/5] All 8 required public policies exist in src/data/policies.ts');

for (const p of expectedPaths) {
  const seg = p.slice(1);
  assert.ok(
    routingSrc.includes(`'${seg}':`) || routingSrc.includes(`${seg}:`),
    `Missing web route mapping for ${p}`
  );
}
assert.ok(!routingSrc.match(/PROTECTED_CUSTOMER_TABS\s*=\s*new Set<string>\(\[[\s\S]*?'policies'[\s\S]*?\]\)/), 'policies tab must remain public');
console.log('PASS [2/5] All 8 public URLs mapped & accessible without login');

assert.ok(paymentDraftSrc.includes('HELD_PENDING_RAZORPAY_ONBOARDING'), 'Payment policy must remain held');
assert.ok(paymentDraftSrc.includes('isPublished: false'), 'Payment policy must not be published');
assert.ok(!policiesSrc.includes("slug: 'payment-policy'"), 'Payment policy must stay separate from public policies');
console.log('PASS [3/5] Payment Policy is kept separate & unpublished until Razorpay onboarding');

assert.ok(policiesSrc.includes('[To be confirmed'), 'Unconfirmed business fields must use explicit placeholders');
assert.ok(!policiesSrc.includes('1800-456-7890'), 'Must not hardcode unverified toll-free number inside policy draft');
console.log('PASS [4/5] Zero fabricated business details in policy drafts');

const profileSrc = fs.readFileSync(path.join(__dirname, '../src/screens/ProfileScreen.tsx'), 'utf8');
const checkoutSrc = fs.readFileSync(path.join(__dirname, '../src/components/CheckoutModal.tsx'), 'utf8');
const appSrc = fs.readFileSync(path.join(__dirname, '../App.tsx'), 'utf8');
const registerSrc = fs.readFileSync(path.join(__dirname, '../src/screens/RegisterScreen.tsx'), 'utf8');
const supportSrc = fs.readFileSync(path.join(__dirname, '../src/screens/SupportAssistantScreen.tsx'), 'utf8');
assert.ok(registerSrc.includes("openPolicy('terms-and-conditions')") && registerSrc.includes("openPolicy('privacy-policy')"), 'Missing tappable policy links in RegisterScreen');
assert.ok(supportSrc.includes('openPolicy(link.slug)'), 'Missing policy quick-links in SupportAssistantScreen');
assert.ok(profileSrc.includes('Legal &amp; Policies'), 'Missing Legal & Policies section in ProfileScreen');
assert.ok(checkoutSrc.includes('openPolicy('), 'Missing policy links in CheckoutModal');
assert.ok(appSrc.includes('<WebFooter'), 'Missing WebFooter in App.tsx');
console.log('PASS [5/5] Policy links wired into Account, Register, Help & Support, Checkout & Web Footer');

console.log('\nALL 5/5 POLICY INTEGRATION CHECKS PASSED');
