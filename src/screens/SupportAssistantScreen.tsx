import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import {
  appendAssistantHistoryDB,
  AssistantHistoryEntry,
  clearAssistantHistoryDB,
  deleteCustomerFeedbackDraftDB,
  deleteProductRequestDraftDB,
  getAssistantHistoryDB,
  getCustomerFeedbackDraftsDB,
  getProductRequestDraftsDB,
  saveCustomerFeedbackDraftDB,
  saveProductRequestDraftDB,
} from '../services/database';
import {
  resolveSupportQuery,
  SUPPORT_KB_TOPICS,
  SupportAssistantReply,
  SupportTicketDraft,
} from '../services/supportAssistantService';
import {
  buildCustomerFeedbackDraft,
  buildProductRequestDraft,
  checkExistingCatalogueForRequest,
  CustomerFeedbackDraft,
  FEEDBACK_CATEGORIES,
  FeedbackCategory,
  ProductRequestDraft,
} from '../services/savingsAndAlertsService';

const QUICK_SUPPORT_PROMPTS = [
  'What is delivery timing & live tracking?',
  'Missing or damaged item in my order',
  'How do refunds work?',
  'Can I cancel my order?',
  'Payment deducted but order failed',
  'Why is my coupon not applying?',
  'How do QuickMart Rewards work?',
  'Escalate to customer support ticket',
];

const REQUEST_CATEGORIES = [
  'Fruits & Vegetables',
  'Dairy, Bread & Eggs',
  'Atta, Rice & Dal',
  'Cooking Oil & Masala',
  'Snacks & Beverages',
  'Healthy & Organic',
  'Personal Care',
];

export const SupportAssistantScreen: React.FC = () => {
  const {
    currentUser,
    products,
    ordersList,
    supportTickets,
    customerReviews,
    submitSupportTicket,
    openPolicy,
    supportInitialTab,
    setSupportInitialTab,
    pendingProductRequestQuery,
    setPendingProductRequestQuery,
    setActiveTab,
    setSelectedProduct,
    showToast,
  } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [subTab, setSubTab] = useState<'chat' | 'product_request' | 'feedback'>(
    supportInitialTab || 'chat'
  );

  // Support Chat State
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [queryText, setQueryText] = useState('');
  const [history, setHistory] = useState<AssistantHistoryEntry[]>([]);
  const [latestReply, setLatestReply] = useState<SupportAssistantReply | null>(null);
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [showFaqGuide, setShowFaqGuide] = useState(false);

  // Product Request State (Unsent Local Drafts)
  const [reqName, setReqName] = useState('');
  const [reqBrand, setReqBrand] = useState('');
  const [reqCategory, setReqCategory] = useState('Atta, Rice & Dal');
  const [reqSize, setReqSize] = useState('');
  const [reqNotes, setReqNotes] = useState('');
  const [reqDrafts, setReqDrafts] = useState<ProductRequestDraft[]>([]);

  // Customer Feedback State (Unsent Local Drafts vs Submitted Reviews)
  const [fbCategory, setFbCategory] = useState<FeedbackCategory>('App Experience');
  const [fbRating, setFbRating] = useState<number>(5);
  const [fbOrderId, setFbOrderId] = useState<string>('');
  const [fbComment, setFbComment] = useState('');
  const [fbDrafts, setFbDrafts] = useState<CustomerFeedbackDraft[]>([]);

  useEffect(() => {
    setSubTab(supportInitialTab || 'chat');
  }, [supportInitialTab]);

  useEffect(() => {
    if (pendingProductRequestQuery) {
      setReqName(pendingProductRequestQuery);
      setSubTab('product_request');
      setPendingProductRequestQuery('');
    }
  }, [pendingProductRequestQuery, setPendingProductRequestQuery]);

  useEffect(() => {
    if (!selectedOrderId && ordersList.length > 0) {
      setSelectedOrderId(ordersList[0].id);
    }
  }, [ordersList, selectedOrderId]);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      getAssistantHistoryDB(customerKey, 'support_assistant'),
      getProductRequestDraftsDB(customerKey),
      getCustomerFeedbackDraftsDB(customerKey),
    ])
      .then(([h, reqs, fbs]) => {
        if (!mounted) return;
        setHistory(h);
        setReqDrafts(reqs);
        setFbDrafts(fbs);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const handleAsk = async (overrideText?: string) => {
    const clean = (overrideText ?? queryText).trim();
    if (!clean) return;
    if (overrideText === undefined) setQueryText('');

    const reply = resolveSupportQuery({
      query: clean,
      orders: ordersList,
      tickets: supportTickets,
      selectedOrderId: selectedOrderId || undefined,
    });
    setLatestReply(reply);

    const updated = await appendAssistantHistoryDB(customerKey, 'support_assistant', [
      { role: 'user', text: reply.sensitiveDataBlocked ? '[Sensitive Input Blocked]' : clean },
      { role: 'assistant', text: reply.answer },
    ]);
    setHistory(updated);
  };

  const handleConfirmCreateTicket = (draft: SupportTicketDraft) => {
    Alert.alert(
      'Confirm Support Escalation',
      `Submit support ticket for Order ${draft.suggestedOrderId} under "${draft.category}"?\n\nNote: Refunds are NOT auto-approved and require agent verification.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Submit Ticket',
          onPress: async () => {
            setSubmittingTicket(true);
            try {
              const res = await submitSupportTicket({
                orderId: draft.suggestedOrderId,
                category: draft.category,
                description: draft.description,
              });
              if (res.success && res.ticket) {
                showToast(`Support Ticket ${res.ticket.ticketId} created`);
                const confirmText = `Support Ticket ${res.ticket.ticketId} submitted (${res.ticket.category}) — Status: ${res.ticket.status}. Our support team will review your request.`;
                const updated = await appendAssistantHistoryDB(customerKey, 'support_assistant', [
                  { role: 'assistant', text: confirmText },
                ]);
                setHistory(updated);
                setLatestReply((prev) => (prev ? { ...prev, ticketDraft: null } : null));
              } else {
                Alert.alert('Unable to Create Ticket', res.error || 'Please sign in to submit tickets.');
              }
            } finally {
              setSubmittingTicket(false);
            }
          },
        },
      ]
    );
  };

  const handleClear = async () => {
    await clearAssistantHistoryDB(customerKey, 'support_assistant');
    setHistory([]);
    setLatestReply(null);
    showToast('Support chat cleared');
  };

  const liveCatalogueMatches = checkExistingCatalogueForRequest(reqName, products);

  const handleSaveProductRequestDraft = async () => {
    const built = buildProductRequestDraft({
      customerId: customerKey,
      productName: reqName,
      preferredBrand: reqBrand,
      category: reqCategory,
      packageSize: reqSize,
      additionalInfo: reqNotes,
      products,
    });
    if (built.error || !built.draft) {
      showToast(built.error || 'Check product request details');
      return;
    }
    const updated = await saveProductRequestDraftDB(customerKey, built.draft);
    setReqDrafts(updated);
    setReqName('');
    setReqBrand('');
    setReqSize('');
    setReqNotes('');
    showToast('Saved locally as an unsent Product Request draft');
  };

  const handleSaveFeedbackDraft = async () => {
    const built = buildCustomerFeedbackDraft({
      customerId: customerKey,
      category: fbCategory,
      rating: fbRating,
      comment: fbComment,
      orderId: fbOrderId || undefined,
      ownedOrders: ordersList,
    });
    if (built.error || !built.draft) {
      Alert.alert('Cannot Save Feedback Draft', built.error || 'Invalid feedback');
      return;
    }
    const updated = await saveCustomerFeedbackDraftDB(customerKey, built.draft);
    setFbDrafts(updated);
    setFbComment('');
    showToast('Saved locally as an unsent Feedback draft');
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
          <Text style={styles.headerTitle}>Help &amp; Support Center</Text>
          <Text style={styles.headerSubtitle}>
            Support Assistant, Product Requests &amp; Feedback
          </Text>
        </View>
        {subTab === 'chat' && history.length > 0 && (
          <TouchableOpacity onPress={handleClear}>
            <Text style={styles.clearText}>Clear</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Sub Tabs */}
      <View style={styles.tabBar}>
        {[
          { id: 'chat' as const, label: 'Support Chat' },
          { id: 'product_request' as const, label: 'Product Request' },
          { id: 'feedback' as const, label: 'Feedback' },
        ].map((t) => {
          const active = subTab === t.id;
          return (
            <TouchableOpacity
              key={t.id}
              style={[styles.tabPill, active && styles.tabPillActive]}
              onPress={() => {
                setSubTab(t.id);
                setSupportInitialTab(t.id);
              }}
            >
              <Text style={[styles.tabPillText, active && styles.tabPillTextActive]}>
                {t.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* SUB TAB 1: SUPPORT ASSISTANT */}
      {subTab === 'chat' && (
        <>
          <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <View style={styles.securityBanner}>
              <Icon name="shield-checkmark-outline" size={16} color="#065F46" />
              <Text style={styles.securityText}>
                Never share OTP, CVV, PIN, or passwords. Support Assistant uses verified policies &amp; order data and never auto-approves refunds or modifies orders without your confirmation.
              </Text>
            </View>

            {ordersList.length > 0 && (
              <View style={styles.orderBox}>
                <Text style={styles.orderBoxTitle}>Inspecting Order:</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                  {ordersList.slice(0, 6).map((o) => {
                    const active = selectedOrderId === o.id;
                    return (
                      <TouchableOpacity
                        key={o.id}
                        style={[styles.orderChip, active && styles.orderChipActive]}
                        onPress={() => setSelectedOrderId(o.id)}
                      >
                        <Text style={[styles.orderChipText, active && styles.orderChipTextActive]}>
                          {o.id} • ₹{o.total} ({o.status})
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
              {QUICK_SUPPORT_PROMPTS.map((q, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={styles.topicChip}
                  onPress={() => handleAsk(q)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.topicChipText}>{q}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {history.length === 0 ? (
              <View style={styles.emptyCard}>
                <Icon name="help-buoy" size={26} color="#059669" />
                <Text style={styles.emptyTitle}>How can QuickMart Support help?</Text>
                <Text style={styles.emptyDesc}>
                  Covers 17 verified QuickMart help topics, real order &amp; ticket status lookups, and confirmation-gated support escalation.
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

            {latestReply?.ticketDraft && (
              <View style={styles.escalationCard}>
                <Text style={styles.escalationTitle}>Review Support Ticket Escalation</Text>
                <Text style={styles.escalationMeta}>
                  Order: {latestReply.ticketDraft.suggestedOrderId} • Category: {latestReply.ticketDraft.category}
                </Text>
                <Text style={styles.escalationDesc}>{latestReply.ticketDraft.description}</Text>
                <TouchableOpacity
                  style={styles.escalateBtn}
                  disabled={submittingTicket}
                  onPress={() => handleConfirmCreateTicket(latestReply.ticketDraft!)}
                >
                  <Text style={styles.escalateBtnText}>
                    {submittingTicket ? 'Submitting...' : 'Confirm & Submit Support Ticket'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {supportTickets.length > 0 && (
              <View style={styles.ticketsCard}>
                <Text style={styles.ticketsTitle}>Your Verified Support Tickets ({supportTickets.length})</Text>
                {supportTickets.slice(0, 4).map((t) => (
                  <View key={t.ticketId} style={styles.ticketRow}>
                    <Text style={styles.ticketId}>{t.ticketId} • {t.category}</Text>
                    <Text style={styles.ticketMeta}>Order {t.orderId} • Status: {t.status}</Text>
                  </View>
                ))}
              </View>
            )}

            {/* Collapsible Returns, Refunds & FAQ Quick Guide */}
            <View style={styles.ticketsCard}>
              <TouchableOpacity
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
                onPress={() => setShowFaqGuide((v) => !v)}
              >
                <Text style={styles.ticketsTitle}>
                  Returns, Refunds &amp; FAQ Quick Guide ({SUPPORT_KB_TOPICS.length})
                </Text>
                <Icon name={showFaqGuide ? 'chevron-down' : 'chevron-forward'} size={15} color="#059669" />
              </TouchableOpacity>
              {showFaqGuide &&
                SUPPORT_KB_TOPICS.slice(0, 6).map((topic) => (
                  <View key={topic.id} style={styles.ticketRow}>
                    <Text style={styles.ticketId}>{topic.title}</Text>
                    <Text style={styles.ticketMeta}>{topic.answer}</Text>
                  </View>
                ))}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#E5E7EB' }}>
                {(
                  [
                    { label: 'Refund & Return', slug: 'refund-and-return-policy' },
                    { label: 'Cancellation', slug: 'order-cancellation-policy' },
                    { label: 'Contact Us', slug: 'contact-and-support' },
                    { label: 'Grievance', slug: 'grievance-redressal' },
                  ] as const
                ).map((link) => (
                  <TouchableOpacity
                    key={link.slug}
                    onPress={() => openPolicy(link.slug)}
                    style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0' }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#065F46' }}>{link.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </ScrollView>

          <View style={styles.composer}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              placeholder="Ask about delivery, refunds, damaged items..."
              placeholderTextColor="#9CA3AF"
              value={queryText}
              onChangeText={setQueryText}
              onSubmitEditing={() => handleAsk()}
            />
            <TouchableOpacity style={styles.sendBtn} onPress={() => handleAsk()}>
              <Text style={styles.sendBtnText}>Send</Text>
            </TouchableOpacity>
          </View>
        </>
      )}

      {/* SUB TAB 2: PRODUCT REQUEST (LOCAL UNSENT DRAFT) */}
      {subTab === 'product_request' && (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <View style={styles.honestNotice}>
            <Icon name="alert-circle" size={16} color="#92400E" />
            <Text style={styles.honestNoticeText}>
              Honest Status: QuickMart does not yet have a centralized product-sourcing server endpoint. Requests saved here are stored strictly as Unsent Local Drafts (never fake submitted confirmations).
            </Text>
          </View>

          <View style={styles.formCard}>
            <Text style={styles.formTitle}>Request a Missing Product</Text>
            <TextInput
              style={styles.input}
              placeholder="Product Name * (e.g. Organic Ragi Flour)"
              placeholderTextColor="#9CA3AF"
              value={reqName}
              onChangeText={setReqName}
            />

            {/* Existing Catalogue Check Before Drafting */}
            {liveCatalogueMatches.length > 0 && (
              <View style={styles.catalogueMatchBox}>
                <Text style={styles.catalogueMatchTitle}>
                  Found {liveCatalogueMatches.length} similar item(s) already in QuickMart:
                </Text>
                {liveCatalogueMatches.map((p) => (
                  <TouchableOpacity
                    key={p.id}
                    style={styles.catalogueMatchRow}
                    onPress={() => setSelectedProduct(p)}
                  >
                    <Text style={styles.catalogueMatchName}>{p.name} ({p.weightOrSize})</Text>
                    <Text style={styles.catalogueMatchPrice}>₹{p.price} → View</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <TextInput
              style={styles.input}
              placeholder="Preferred Brand (optional)"
              placeholderTextColor="#9CA3AF"
              value={reqBrand}
              onChangeText={setReqBrand}
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
              {REQUEST_CATEGORIES.map((c) => {
                const active = reqCategory === c;
                return (
                  <TouchableOpacity
                    key={c}
                    style={[styles.orderChip, active && styles.orderChipActive]}
                    onPress={() => setReqCategory(c)}
                  >
                    <Text style={[styles.orderChipText, active && styles.orderChipTextActive]}>
                      {c}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TextInput
              style={styles.input}
              placeholder="Package Size (e.g. 1 kg, 500 ml)"
              placeholderTextColor="#9CA3AF"
              value={reqSize}
              onChangeText={setReqSize}
            />
            <TextInput
              style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]}
              multiline
              placeholder="Additional information (optional)"
              placeholderTextColor="#9CA3AF"
              value={reqNotes}
              onChangeText={setReqNotes}
            />
            <TouchableOpacity style={styles.submitDraftBtn} onPress={handleSaveProductRequestDraft}>
              <Text style={styles.submitDraftBtnText}>Save Unsent Local Request Draft</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.ticketsCard}>
            <Text style={styles.ticketsTitle}>Saved Local Request Drafts ({reqDrafts.length})</Text>
            {reqDrafts.length === 0 ? (
              <Text style={styles.ticketMeta}>No product request drafts saved yet.</Text>
            ) : (
              reqDrafts.map((d) => (
                <View key={d.id} style={styles.draftRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.ticketId}>
                      {d.productName} {d.packageSize ? `(${d.packageSize})` : ''}
                    </Text>
                    <Text style={styles.ticketMeta}>
                      {d.category}{d.preferredBrand ? ` • ${d.preferredBrand}` : ''} • Status: Local Draft (Unsent)
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={async () => {
                      const next = await deleteProductRequestDraftDB(customerKey, d.id);
                      setReqDrafts(next);
                    }}
                  >
                    <Icon name="close-circle" size={18} color="#EF4444" />
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      )}

      {/* SUB TAB 3: CUSTOMER FEEDBACK (LOCAL DRAFTS VS VERIFIED SUBMITTED REVIEWS) */}
      {subTab === 'feedback' && (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <View style={styles.honestNotice}>
            <Icon name="alert-circle" size={16} color="#92400E" />
            <Text style={styles.honestNoticeText}>
              Feedback created here is stored as an Unsent Local Draft until centralized feedback submission is connected. Verified Order Reviews ({customerReviews.length}) remain tracked separately on delivered orders.
            </Text>
          </View>

          <View style={styles.formCard}>
            <Text style={styles.formTitle}>Share Customer Feedback</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
              {FEEDBACK_CATEGORIES.map((cat) => {
                const active = fbCategory === cat;
                return (
                  <TouchableOpacity
                    key={cat}
                    style={[styles.orderChip, active && styles.orderChipActive]}
                    onPress={() => setFbCategory(cat)}
                  >
                    <Text style={[styles.orderChipText, active && styles.orderChipTextActive]}>
                      {cat}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={styles.orderBoxTitle}>Rating:</Text>
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity
                  key={star}
                  onPress={() => setFbRating(star)}
                  style={{ padding: 4 }}
                >
                  <Icon name="star" size={22} color={star <= fbRating ? '#F59E0B' : '#CBD5E1'} />
                </TouchableOpacity>
              ))}
            </View>

            {ordersList.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                <TouchableOpacity
                  style={[styles.orderChip, fbOrderId === '' && styles.orderChipActive]}
                  onPress={() => setFbOrderId('')}
                >
                  <Text style={[styles.orderChipText, fbOrderId === '' && styles.orderChipTextActive]}>
                    General (No Order)
                  </Text>
                </TouchableOpacity>
                {ordersList.slice(0, 5).map((o) => {
                  const active = fbOrderId === o.id;
                  return (
                    <TouchableOpacity
                      key={o.id}
                      style={[styles.orderChip, active && styles.orderChipActive]}
                      onPress={() => setFbOrderId(o.id)}
                    >
                      <Text style={[styles.orderChipText, active && styles.orderChipTextActive]}>
                        Order {o.id}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            <TextInput
              style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]}
              multiline
              placeholder="Write feedback on delivery, packaging, app UX, or feature ideas (do not include OTP/CVV/PIN)..."
              placeholderTextColor="#9CA3AF"
              value={fbComment}
              onChangeText={setFbComment}
            />

            <TouchableOpacity style={styles.submitDraftBtn} onPress={handleSaveFeedbackDraft}>
              <Text style={styles.submitDraftBtnText}>Save Unsent Local Feedback Draft</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.ticketsCard}>
            <Text style={styles.ticketsTitle}>Local Unsent Feedback Drafts ({fbDrafts.length})</Text>
            {fbDrafts.length === 0 ? (
              <Text style={styles.ticketMeta}>No local feedback drafts saved yet.</Text>
            ) : (
              fbDrafts.map((f) => (
                <View key={f.id} style={styles.draftRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.ticketId}>
                      {f.category} • {f.rating}★ {f.orderId ? `• Verified Order ${f.orderId}` : ''}
                    </Text>
                    <Text style={styles.ticketMeta}>{f.comment}</Text>
                    <Text style={[styles.ticketMeta, { color: '#92400E', fontWeight: '700' }]}>
                      Status: Local Draft (Unsent)
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={async () => {
                      const next = await deleteCustomerFeedbackDraftDB(customerKey, f.id);
                      setFbDrafts(next);
                    }}
                  >
                    <Icon name="close-circle" size={18} color="#EF4444" />
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      )}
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
  clearText: { fontSize: 12, fontWeight: '700', color: '#EF4444' },
  tabBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  tabPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  tabPillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  tabPillText: { fontSize: 11.5, fontWeight: '700', color: '#065F46' },
  tabPillTextActive: { color: '#FFFFFF' },
  scrollContent: { padding: 14, paddingBottom: 24, gap: 10 },
  securityBanner: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 11,
  },
  securityText: { flex: 1, fontSize: 11, color: '#065F46', lineHeight: 16 },
  honestNotice: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 11,
  },
  honestNoticeText: { flex: 1, fontSize: 11, color: '#92400E', lineHeight: 16 },
  orderBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 6,
  },
  orderBoxTitle: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  chipsRow: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  orderChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  orderChipActive: { backgroundColor: '#059669', borderColor: '#059669' },
  orderChipText: { fontSize: 11, fontWeight: '600', color: '#334155' },
  orderChipTextActive: { color: '#FFFFFF' },
  topicChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 16,
  },
  topicChipText: { fontSize: 11.5, fontWeight: '600', color: '#0F172A' },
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
  escalationCard: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  escalationTitle: { fontSize: 13, fontWeight: '800', color: '#92400E' },
  escalationMeta: { fontSize: 11.5, fontWeight: '700', color: '#78350F' },
  escalationDesc: { fontSize: 11.5, color: '#78350F' },
  escalateBtn: {
    backgroundColor: '#059669',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  escalateBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '700' },
  ticketsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 6,
  },
  ticketsTitle: { fontSize: 12.5, fontWeight: '800', color: '#0F172A' },
  ticketRow: { borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 6 },
  draftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 8,
  },
  ticketId: { fontSize: 12, fontWeight: '700', color: '#065F46' },
  ticketMeta: { fontSize: 11, color: '#64748B' },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 10,
  },
  formTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  catalogueMatchBox: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    padding: 10,
    gap: 5,
  },
  catalogueMatchTitle: { fontSize: 11.5, fontWeight: '800', color: '#065F46' },
  catalogueMatchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#D1FAE5',
  },
  catalogueMatchName: { fontSize: 11.5, fontWeight: '600', color: '#0F172A', flex: 1 },
  catalogueMatchPrice: { fontSize: 11.5, fontWeight: '800', color: '#059669' },
  submitDraftBtn: {
    backgroundColor: '#059669',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  submitDraftBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  composer: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  input: {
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
