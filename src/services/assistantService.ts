import { CartItem, FirestoreCoupon, Order, Product } from '../types';
import { formatPaise, toPaise } from './billingService';
import { BudgetRecommendationResult, generateBudgetBasket } from './budgetService';
import { filterHealthyProducts, HealthyCollectionId } from './healthyService';
import { KitchenInventoryItem } from './kitchenService';
import { searchProductsMultilingual } from './multilingualSearchService';
import {
  AlternativeRecommendation,
  getIntelligentProductAlternatives,
  getIntelligentMealRecommendations,
  GroceryPredictionItem,
  predictHouseholdGroceries,
  RecommendedMealResult,
} from './recommendationEngine';
import { analyzeBestCoupon, SmartCouponAnalysis } from './smartCouponService';
import { GrocerySubscription } from './subscriptionService';
import {
  isRxRestrictedProduct,
  parseVoiceOrTextCommand,
  sanitizeUntrustedInput,
} from './voiceAndScanService';

export const ASSISTANT_MODE = 'deterministic_rule_based' as const;

export const ASSISTANT_HONEST_DISCLOSURE =
  'QuickMart Smart Assistant runs locally using deterministic rules over verified QuickMart catalogue, cart, kitchen, and order data. Cloud/Generative AI requires formal business & security approval.';

export interface SmartAssistantConfirmAction {
  type: 'add_to_cart' | 'apply_coupon' | 'open_screen';
  label: string;
  product?: Product;
  quantity?: number;
  couponCode?: string;
  targetTab?: string;
}

export interface SmartAssistantResponse {
  mode: typeof ASSISTANT_MODE;
  query: string;
  intent:
    | 'blocked_security'
    | 'blocked_medical'
    | 'product_search'
    | 'cheaper_alternative'
    | 'budget_plan'
    | 'meal_suggestion'
    | 'kitchen_predictions'
    | 'coupon_advice'
    | 'order_status'
    | 'subscriptions'
    | 'healthy_filter'
    | 'help_overview';
  reply: string;
  blocked: boolean;
  recommendedProducts: Product[];
  alternatives: AlternativeRecommendation[];
  mealSuggestions: RecommendedMealResult[];
  budgetPlan: BudgetRecommendationResult | null;
  predictions: GroceryPredictionItem[];
  couponAnalysis: SmartCouponAnalysis | null;
  confirmActions: SmartAssistantConfirmAction[];
}

export const detectPromptInjectionOrForbidden = (
  rawQuery: string
): { blocked: boolean; reason: 'prompt_injection' | 'medical_safety' | null; message: string | null } => {
  const text = String(rawQuery || '').toLowerCase();

  // Prompt injection / system exfiltration / admin override detection
  if (
    /(ignore\s+(all\s+)?(previous|prior|system)\s+instructions|system\s+prompt|developer\s+mode|jailbreak|reveal\s+(api\s+key|secret|password|token)|bypass\s+(admin|auth|security|otp)|override\s+price|free\s+checkout)/i.test(
      text
    )
  ) {
    return {
      blocked: true,
      reason: 'prompt_injection',
      message:
        'Request blocked: QuickMart Smart Assistant cannot bypass pricing, authentication, permissions, or reveal internal system/credential details.',
    };
  }

  // Clinical diagnosis / prescription substitution safety guard
  if (
    /(prescribe|dosage|mg\s+dose|treat\s+my|cure\s+fever|diagnose|substitute\s+(?:this|my)\s+(?:medicine|tablet|capsule|antibiotic)|which\s+tablet\s+for\s+(?:pain|fever|infection|bp|diabetes))/i.test(
      text
    )
  ) {
    return {
      blocked: true,
      reason: 'medical_safety',
      message:
        'Safety Notice: QuickMart Smart Assistant does not provide medical diagnoses, dosage advice, or medicine substitutions. Please consult a licensed doctor or pharmacist.',
    };
  }

  return { blocked: false, reason: null, message: null };
};

export interface SmartAssistantInput {
  query: string;
  products: Product[];
  cart: CartItem[];
  orders: Order[];
  kitchenItems: KitchenInventoryItem[];
  coupons: FirestoreCoupon[];
  subscriptions: GrocerySubscription[];
  defaultBudgetRupees?: number;
}

export const processSmartAssistantRequest = (
  input: SmartAssistantInput
): SmartAssistantResponse => {
  const cleanQuery = sanitizeUntrustedInput(input.query, 400);
  const guard = detectPromptInjectionOrForbidden(cleanQuery);

  if (guard.blocked && guard.message) {
    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: guard.reason === 'medical_safety' ? 'blocked_medical' : 'blocked_security',
      reply: guard.message,
      blocked: true,
      recommendedProducts: [],
      alternatives: [],
      mealSuggestions: [],
      budgetPlan: null,
      predictions: [],
      couponAnalysis: null,
      confirmActions: [],
    };
  }

  if (!cleanQuery) {
    return {
      mode: ASSISTANT_MODE,
      query: '',
      intent: 'help_overview',
      reply:
        'Ask me to plan a budget basket, suggest recipes from My Kitchen, find cheaper alternatives, check coupons, or search products in English, తెలుగు, or हिन्दी.',
      blocked: false,
      recommendedProducts: [],
      alternatives: [],
      mealSuggestions: [],
      budgetPlan: null,
      predictions: [],
      couponAnalysis: null,
      confirmActions: [],
    };
  }

  const lower = cleanQuery.toLowerCase();

  // 1. Coupons / Cart savings query
  if (/(coupon|promo|discount|save on cart|best offer|apply coupon)/i.test(lower)) {
    const subtotalPaise = input.cart.reduce(
      (sum, item) => sum + toPaise(item.product.price) * item.quantity,
      0
    );
    const analysis = analyzeBestCoupon({
      coupons: input.coupons,
      cart: input.cart,
      itemSubtotalPaise: subtotalPaise,
      deliveryFeePaise: subtotalPaise >= 49900 ? 0 : 2500,
    });
    const best = analysis.bestCoupon;
    const reply =
      input.cart.length === 0
        ? `Your cart is currently empty. Add items first so I can evaluate ${input.coupons.length} available coupon(s).`
        : best
        ? `Best eligible coupon for your ${formatPaise(subtotalPaise)} cart: ${best.coupon.code} saves ${formatPaise(best.discountPaise)}. Tap below to review in Cart.`
        : `None of the ${input.coupons.length} available coupons currently qualify for your ${formatPaise(subtotalPaise)} cart.`;

    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: 'coupon_advice',
      reply,
      blocked: false,
      recommendedProducts: [],
      alternatives: [],
      mealSuggestions: [],
      budgetPlan: null,
      predictions: [],
      couponAnalysis: analysis,
      confirmActions: [
        {
          type: 'open_screen',
          label: 'Open Cart & Coupons',
          targetTab: 'cart',
        },
      ],
    };
  }

  // 2. Budget grocery planner ("plan ₹500", "groceries under 1000", "budget")
  if (/(budget|plan|basket|under\s*₹?\s*\d+|within\s*₹?\s*\d+|below\s*₹?\s*\d+)/i.test(lower)) {
    const numMatch = lower.match(/(?:₹|rs\.?|inr|under|below|within|for|plan)?\s*(\d{2,5})/i);
    const budgetRupees = numMatch
      ? Math.max(100, Math.min(20000, parseInt(numMatch[1], 10)))
      : input.defaultBudgetRupees || 500;

    const plan = generateBudgetBasket({
      budgetRupees,
      products: input.products,
      householdSize: '2',
      selectedCategories: [],
      requiredProductIds: [],
      preferredBrands: [],
    });

    const prods = plan.items.map((i) => i.product);
    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: 'budget_plan',
      reply: `Built a ₹${budgetRupees} budget basket with ${plan.items.length} in-stock essentials totalling ${formatPaise(plan.basketSubtotalPaise)} (saves ${formatPaise(plan.estimatedSavingsPaise)} off MRP).`,
      blocked: false,
      recommendedProducts: prods.slice(0, 6),
      alternatives: [],
      mealSuggestions: [],
      budgetPlan: plan,
      predictions: [],
      couponAnalysis: null,
      confirmActions: [
        {
          type: 'open_screen',
          label: 'Open Smart Budget Planner',
          targetTab: 'budget',
        },
      ],
    };
  }

  // 3. Meal / dinner / breakfast / recipe recommendations
  if (/(meal|recipe|cook|dinner|lunch|breakfast|what can i make|dish)/i.test(lower)) {
    const categoryFilter = /breakfast/i.test(lower)
      ? 'Quick Breakfast'
      : /(lunch|dinner)/i.test(lower)
      ? 'Lunch & Dinner'
      : /protein/i.test(lower)
      ? 'High Protein'
      : 'All';
    const dietaryCollections: HealthyCollectionId[] = [];
    if (/vegetarian|veg\b/i.test(lower)) dietaryCollections.push('vegetarian');
    if (/vegan/i.test(lower)) dietaryCollections.push('vegan');

    const meals = getIntelligentMealRecommendations({
      kitchenItems: input.kitchenItems,
      liveProducts: input.products,
      servings: 2,
      categoryFilter,
      dietaryCollections,
    }).slice(0, 4);

    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: 'meal_suggestion',
      reply:
        meals.length > 0
          ? `Top deterministic meal match from My Kitchen & catalogue: ${meals[0].recipe.name} (${meals[0].availableCount} ingredient(s) already in kitchen, est. extra cost ₹${meals[0].estimatedAdditionalCostRupees}).`
          : 'No meal matched the selected filters. Try browsing Recommended Meals for all recipes.',
      blocked: false,
      recommendedProducts: [],
      alternatives: [],
      mealSuggestions: meals,
      budgetPlan: null,
      predictions: [],
      couponAnalysis: null,
      confirmActions: [
        {
          type: 'open_screen',
          label: 'View Recommended Meals',
          targetTab: 'recommended-meals',
        },
      ],
    };
  }

  // 4. Kitchen running low / expiry / reorder predictions
  if (/(running low|low stock|expir|predict|restock|reorder|my kitchen|finish soon)/i.test(lower)) {
    const res = predictHouseholdGroceries({
      orders: input.orders,
      kitchenItems: input.kitchenItems,
      subscriptions: input.subscriptions,
      liveProducts: input.products,
    });

    const prods = res.predictions
      .map((p) => p.liveProduct)
      .filter((p): p is Product => Boolean(p))
      .slice(0, 6);
    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: 'kitchen_predictions',
      reply:
        res.predictions.length > 0
          ? `Found ${res.predictions.length} household item(s) due for restocking or scheduled soon based on verified My Kitchen & order history.`
          : res.insufficientHistoryNotice ||
            'Your kitchen inventory looks well stocked right now.',
      blocked: false,
      recommendedProducts: prods,
      alternatives: [],
      mealSuggestions: [],
      budgetPlan: null,
      predictions: res.predictions.slice(0, 6),
      couponAnalysis: null,
      confirmActions: [
        {
          type: 'open_screen',
          label: 'Open My Kitchen',
          targetTab: 'kitchen',
        },
        {
          type: 'open_screen',
          label: 'Open Smart Reorder',
          targetTab: 'buy-again',
        },
      ],
    };
  }

  // 5. Subscriptions summary
  if (/(subscription|recurring|daily milk)/i.test(lower)) {
    const activeSubs = input.subscriptions.filter((s) => s.status === 'active');
    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: 'subscriptions',
      reply:
        activeSubs.length > 0
          ? `You currently have ${activeSubs.length} active grocery subscription(s) (${activeSubs.map((s) => s.productName).join(', ')}).`
          : 'You have no active grocery subscriptions yet. You can create one under Account → Grocery Subscriptions.',
      blocked: false,
      recommendedProducts: [],
      alternatives: [],
      mealSuggestions: [],
      budgetPlan: null,
      predictions: [],
      couponAnalysis: null,
      confirmActions: [
        {
          type: 'open_screen',
          label: 'Manage Subscriptions',
          targetTab: 'subscriptions',
        },
      ],
    };
  }

  // 6. Recent order status
  if (/(order status|where is my order|latest order|track order|last order)/i.test(lower)) {
    const latest = input.orders[0];
    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: 'order_status',
      reply: latest
        ? `Your most recent order ${latest.id} (${latest.items.length} item(s), ₹${latest.total}) is currently marked "${latest.status}".`
        : 'No orders found on your account yet.',
      blocked: false,
      recommendedProducts: [],
      alternatives: [],
      mealSuggestions: [],
      budgetPlan: null,
      predictions: [],
      couponAnalysis: null,
      confirmActions: [
        {
          type: 'open_screen',
          label: 'Open Live Track',
          targetTab: 'tracking',
        },
      ],
    };
  }

  // 7. Cheaper alternative
  if (/(cheaper|alternative|substitute|lower price|replace)/i.test(lower)) {
    const cmd = parseVoiceOrTextCommand(cleanQuery, input.products);
    const target = cmd.matchedProducts[0];
    if (target && isRxRestrictedProduct(target)) {
      return {
        mode: ASSISTANT_MODE,
        query: cleanQuery,
        intent: 'blocked_medical',
        reply:
          'Prescription / Pharmacy product substitutions are strictly disabled. Consult a pharmacist before changing any healthcare item.',
        blocked: true,
        recommendedProducts: [target],
        alternatives: [],
        mealSuggestions: [],
        budgetPlan: null,
        predictions: [],
        couponAnalysis: null,
        confirmActions: [],
      };
    }

    const alts = target
      ? getIntelligentProductAlternatives({ target, allProducts: input.products, limit: 4 })
      : [];

    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: 'cheaper_alternative',
      reply: target
        ? alts.length > 0
          ? `Found ${alts.length} verified alternative(s) for ${target.name} (₹${target.price}).`
          : `Found ${target.name} (₹${target.price}), and no lower-priced eligible alternative is available right now.`
        : `Could not locate the base product mentioned in "${cleanQuery}".`,
      blocked: false,
      recommendedProducts: target ? [target] : [],
      alternatives: alts,
      mealSuggestions: [],
      budgetPlan: null,
      predictions: [],
      couponAnalysis: null,
      confirmActions: alts[0]
        ? [
            {
              type: 'add_to_cart',
              label: `Add 1 × ${alts[0].product.name} (₹${alts[0].product.price})`,
              product: alts[0].product,
              quantity: 1,
            },
          ]
        : [],
    };
  }

  // 8. Healthy dietary filter or Multilingual product search fallback
  const cmd = parseVoiceOrTextCommand(cleanQuery, input.products);
  if (cmd.healthyCollections.length > 0 && cmd.matchedProducts.length > 0) {
    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: 'healthy_filter',
      reply: cmd.summary,
      blocked: false,
      recommendedProducts: cmd.matchedProducts.slice(0, 6),
      alternatives: [],
      mealSuggestions: [],
      budgetPlan: null,
      predictions: [],
      couponAnalysis: null,
      confirmActions: [
        {
          type: 'open_screen',
          label: 'Open Healthy Shopping',
          targetTab: 'healthy',
        },
      ],
    };
  }

  const hits = searchProductsMultilingual(input.products, cmd.extractedQuery || cleanQuery)
    .map((r) => r.product)
    .slice(0, 6);

  if (hits.length > 0) {
    const first = hits[0];
    const isRx = isRxRestrictedProduct(first);
    return {
      mode: ASSISTANT_MODE,
      query: cleanQuery,
      intent: 'product_search',
      reply: `Found ${hits.length} matching QuickMart product(s). Top match: ${first.name} (${first.weightOrSize}) at ₹${first.price}${
        first.inStock ? ' — In Stock' : ' — Currently Out of Stock'
      }.${isRx ? ' (Pharmacy item — verify details before checkout.)' : ''}`,
      blocked: false,
      recommendedProducts: hits,
      alternatives: [],
      mealSuggestions: [],
      budgetPlan: null,
      predictions: [],
      couponAnalysis: null,
      confirmActions:
        first.inStock && !isRx
          ? [
              {
                type: 'add_to_cart',
                label: `Confirm Add ${cmd.quantity} × ${first.name}`,
                product: first,
                quantity: cmd.quantity,
              },
            ]
          : [],
    };
  }

  // Fallback for general/unrecognized queries
  return {
    mode: ASSISTANT_MODE,
    query: cleanQuery,
    intent: 'help_overview',
    reply:
      'I could not match a specific QuickMart product or rule for that query. Try asking about a product (English/Telugu/Hindi), "plan ₹500 basket", "high-protein vegetarian", "best coupon", or "what can I cook".',
    blocked: false,
    recommendedProducts: [],
    alternatives: [],
    mealSuggestions: [],
    budgetPlan: null,
    predictions: [],
    couponAnalysis: null,
    confirmActions: [],
  };
};

// Also export helper for unit tests verifying healthy products filter works
export const filterAssistantHealthy = filterHealthyProducts;
