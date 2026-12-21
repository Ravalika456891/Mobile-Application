import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Image,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { resolveProductImageSource } from '../utils/imageRegistry';
import { useApp } from '../context/AppContext';
import { KitchenInventoryItem } from '../services/kitchenService';
import { GrocerySubscription } from '../services/subscriptionService';
import {
  addVoiceHistoryDB,
  appendAssistantHistoryDB,
  AssistantHistoryEntry,
  clearAssistantHistoryDB,
  getAssistantHistoryDB,
  getKitchenInventoryDB,
  getSubscriptionsDB,
} from '../services/database';
import {
  ASSISTANT_HONEST_DISCLOSURE,
  processSmartAssistantRequest,
  SmartAssistantConfirmAction,
  SmartAssistantResponse,
} from '../services/assistantService';
import { PHASE6B_CAPABILITIES } from '../services/voiceAndScanService';

const QUICK_PROMPTS = [
  'Plan ₹500 budget groceries',
  'What can I cook right now?',
  'Best coupon for my cart',
  'Show items running low',
  'Show high-protein vegetarian products',
  'Find cheaper cooking oil',
  'Where is my latest order?',
];

export const SmartAssistantScreen: React.FC = () => {
  const {
    currentUser,
    products,
    cart,
    ordersList,
    availableCoupons,
    addMultipleToCart,
    setActiveTab,
    showToast,
  } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [queryText, setQueryText] = useState('');
  const [kitchenItems, setKitchenItems] = useState<KitchenInventoryItem[]>([]);
  const [subscriptions, setSubscriptions] = useState<GrocerySubscription[]>([]);
  const [history, setHistory] = useState<AssistantHistoryEntry[]>([]);
  const [latestResponse, setLatestResponse] = useState<SmartAssistantResponse | null>(null);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      getKitchenInventoryDB(customerKey),
      getSubscriptionsDB(customerKey),
      getAssistantHistoryDB(customerKey, 'smart_assistant'),
    ])
      .then(([kitchen, subs, hist]) => {
        if (!mounted) return;
        setKitchenItems(kitchen);
        setSubscriptions(subs);
        setHistory(hist);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const handleSend = async (overrideText?: string) => {
    const clean = (overrideText ?? queryText).trim();
    if (!clean) return;
    if (overrideText === undefined) setQueryText('');

    const response = processSmartAssistantRequest({
      query: clean,
      products,
      cart,
      orders: ordersList,
      kitchenItems,
      coupons: availableCoupons,
      subscriptions,
      defaultBudgetRupees: 500,
    });
    setLatestResponse(response);

    const updatedHist = await appendAssistantHistoryDB(customerKey, 'smart_assistant', [
      { role: 'user', text: clean },
      { role: 'assistant', text: response.reply },
    ]);
    setHistory(updatedHist);

    await addVoiceHistoryDB(customerKey, {
      rawCommand: clean,
      intent: `assistant:${response.intent}`,
      summary: response.reply.slice(0, 120),
    });
  };

  const handleConfirmAction = (action: SmartAssistantConfirmAction) => {
    if (action.type === 'open_screen' && action.targetTab) {
      setActiveTab(action.targetTab as any);
      return;
    }
    if (action.type === 'add_to_cart' && action.product) {
      const qty = action.quantity || 1;
      const prod = action.product;
      Alert.alert(
        'Confirm Assistant Action',
        `Add ${qty} × ${prod.name} (₹${prod.price * qty}) to your shopping cart?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Confirm & Add',
            onPress: () => {
              addMultipleToCart(prod, qty, undefined, { silent: true });
              showToast(`Added ${qty} × ${prod.name} to cart`);
            },
          },
        ]
      );
    }
  };

  const handleClear = async () => {
    await clearAssistantHistoryDB(customerKey, 'smart_assistant');
    setHistory([]);
    setLatestResponse(null);
    showToast('Smart Assistant conversation cleared');
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => setActiveTab('profile')}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={20} color="#065F46" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>QuickMart Smart Assistant</Text>
          <Text style={styles.headerSubtitle}>Deterministic rule-based shopping helper</Text>
        </View>
        {history.length > 0 && (
          <TouchableOpacity onPress={handleClear} style={styles.clearBtn}>
            <Text style={styles.clearText}>Clear</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Honest Mode & Pending LLM Notice */}
        <View style={styles.modeBanner}>
          <View style={styles.rowGap}>
            <Icon name="bot" size={16} color="#065F46" />
            <Text style={styles.modeTitle}>Rule-Based Mode • Generative AI Pending Approval</Text>
          </View>
          <Text style={styles.modeBody}>{ASSISTANT_HONEST_DISCLOSURE}</Text>
          <Text style={styles.modeSub}>
            {PHASE6B_CAPABILITIES.assistant.approvalRequirement}
          </Text>
        </View>

        {/* Prompt Suggestions */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {QUICK_PROMPTS.map((q, i) => (
            <TouchableOpacity
              key={i}
              style={styles.promptChip}
              onPress={() => handleSend(q)}
              activeOpacity={0.8}
            >
              <Text style={styles.promptChipText}>{q}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {/* Conversation History */}
        {history.length === 0 ? (
          <View style={styles.emptyCard}>
            <Icon name="sparkles" size={26} color="#059669" />
            <Text style={styles.emptyTitle}>Ask QuickMart Smart Assistant</Text>
            <Text style={styles.emptyDesc}>
              Connected to verified Catalogue ({products.length}), Cart ({cart.length}), My Kitchen ({kitchenItems.length}), and Orders ({ordersList.length}). Actions always require your confirmation.
            </Text>
          </View>
        ) : (
          history.map((turn) => (
            <View
              key={turn.id}
              style={[
                styles.bubble,
                turn.role === 'user' ? styles.userBubble : styles.botBubble,
              ]}
            >
              <Text style={turn.role === 'user' ? styles.userText : styles.botText}>
                {turn.text}
              </Text>
            </View>
          ))
        )}

        {/* Latest Structured Cards (Products / Alternatives / Meals / Confirmation Actions) */}
        {latestResponse && (
          <View style={styles.structuredCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.structuredTitle}>
                Intent: {latestResponse.intent.replace(/_/g, ' ')}
              </Text>
              {latestResponse.blocked && (
                <View style={styles.blockedPill}>
                  <Text style={styles.blockedPillText}>GUARDRAIL ACTIVE</Text>
                </View>
              )}
            </View>

            {latestResponse.alternatives.map((alt) => (
              <View key={alt.product.id} style={styles.itemRow}>
                <Image source={resolveProductImageSource(alt.product.image)} style={styles.thumb} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemName}>{alt.product.name}</Text>
                  <Text style={styles.itemMeta}>
                    ₹{alt.product.price} • {alt.reason}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.actionPill}
                  onPress={() =>
                    handleConfirmAction({
                      type: 'add_to_cart',
                      label: 'Add',
                      product: alt.product,
                      quantity: 1,
                    })
                  }
                >
                  <Text style={styles.actionPillText}>Add</Text>
                </TouchableOpacity>
              </View>
            ))}

            {latestResponse.alternatives.length === 0 &&
              latestResponse.recommendedProducts.map((p) => (
                <View key={p.id} style={styles.itemRow}>
                  <Image source={resolveProductImageSource(p.image)} style={styles.thumb} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName} numberOfLines={1}>{p.name}</Text>
                    <Text style={styles.itemMeta}>{p.weightOrSize} • ₹{p.price}</Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.actionPill, !p.inStock && { backgroundColor: '#9CA3AF' }]}
                    disabled={!p.inStock}
                    onPress={() =>
                      handleConfirmAction({
                        type: 'add_to_cart',
                        label: 'Add',
                        product: p,
                        quantity: 1,
                      })
                    }
                  >
                    <Text style={styles.actionPillText}>{p.inStock ? 'Add' : 'OOS'}</Text>
                  </TouchableOpacity>
                </View>
              ))}

            {latestResponse.mealSuggestions.map((m) => (
              <View key={m.recipe.id} style={styles.itemRow}>
                <Image source={resolveProductImageSource(m.recipe.image)} style={styles.thumb} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemName}>{m.recipe.name}</Text>
                  <Text style={styles.itemMeta}>
                    {m.availableCount} in kitchen • {m.missingCount} extra (~₹{m.estimatedAdditionalCostRupees})
                  </Text>
                </View>
              </View>
            ))}

            {latestResponse.confirmActions.length > 0 && (
              <View style={styles.confirmRow}>
                {latestResponse.confirmActions.map((act, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={styles.confirmBtn}
                    onPress={() => handleConfirmAction(act)}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.confirmBtnText}>{act.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        )}
      </ScrollView>

      {/* Composer */}
      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          placeholder="Ask about groceries, budget, meals, coupons..."
          placeholderTextColor="#9CA3AF"
          value={queryText}
          onChangeText={setQueryText}
          onSubmitEditing={() => handleSend()}
        />
        <TouchableOpacity
          style={styles.sendBtn}
          onPress={() => handleSend()}
          activeOpacity={0.85}
        >
          <Text style={styles.sendBtnText}>Send</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F4F6F9' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'android' ? 42 : 52,
    paddingBottom: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 16, fontWeight: '800', color: '#064E3B' },
  headerSubtitle: { fontSize: 11.5, color: '#64748B' },
  clearBtn: { paddingHorizontal: 10, paddingVertical: 6 },
  clearText: { fontSize: 12, fontWeight: '700', color: '#EF4444' },
  scrollContent: { padding: 14, paddingBottom: 24, gap: 10 },
  modeBanner: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  modeTitle: { fontSize: 12, fontWeight: '800', color: '#065F46' },
  modeBody: { fontSize: 11.5, color: '#047857', lineHeight: 16 },
  modeSub: { fontSize: 10.5, color: '#065F46', opacity: 0.85 },
  chipsRow: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  promptChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 16,
  },
  promptChipText: { fontSize: 11.5, fontWeight: '600', color: '#0F172A' },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 6,
  },
  emptyTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  emptyDesc: { fontSize: 12, color: '#64748B', textAlign: 'center', lineHeight: 17 },
  bubble: { borderRadius: 12, padding: 11, maxWidth: '88%' },
  userBubble: { alignSelf: 'flex-end', backgroundColor: '#059669' },
  botBubble: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  userText: { fontSize: 12.5, color: '#FFFFFF', fontWeight: '600' },
  botText: { fontSize: 12.5, color: '#0F172A', lineHeight: 18 },
  structuredCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    gap: 8,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  structuredTitle: { fontSize: 12, fontWeight: '800', color: '#065F46', textTransform: 'capitalize' },
  blockedPill: { backgroundColor: '#FEE2E2', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  blockedPillText: { fontSize: 10, fontWeight: '800', color: '#991B1B' },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  thumb: { width: 38, height: 38, borderRadius: 8, backgroundColor: '#F1F5F9' },
  itemName: { fontSize: 12.5, fontWeight: '700', color: '#0F172A' },
  itemMeta: { fontSize: 11, color: '#64748B' },
  actionPill: { backgroundColor: '#059669', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  actionPillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  confirmRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  confirmBtn: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#059669',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  confirmBtnText: { fontSize: 12, fontWeight: '700', color: '#065F46' },
  composer: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  input: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#0F172A',
  },
  sendBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 16,
    justifyContent: 'center',
    borderRadius: 10,
  },
  sendBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
});
