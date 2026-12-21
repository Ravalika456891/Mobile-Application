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
import { Product } from '../types';
import { formatPaise, toPaise } from '../services/billingService';
import {
  addVoiceHistoryDB,
  clearVoiceHistoryDB,
  deleteScannedListDB,
  getScannedListsDB,
  getVoiceHistoryDB,
  saveScannedListDB,
  updateScannedListDB,
  SavedScannedListRecord,
  VoiceCommandHistoryItem,
} from '../services/database';
import {
  BarcodeOrLabelMatchResult,
  matchProductByBarcodeOrText,
  parseMultilineShoppingList,
  ParsedShoppingListResult,
  parseVoiceOrTextCommand,
  PHASE6B_CAPABILITIES,
  VoiceCommandResult,
} from '../services/voiceAndScanService';

type HubSubTab = 'voice' | 'scan_list' | 'image_search';

const SAMPLE_VOICE_COMMANDS = [
  'Find one kilogram of rice',
  'Show milk products',
  'Find groceries under ₹500',
  'Add two packets of bread to my shopping list',
  'Show high-protein vegetarian products',
  'Find cheaper cooking oil',
  'పాలు',
  'दूध',
  'Show my previous orders',
];

const SAMPLE_HANDWRITTEN_LIST = `2 packets Bread
1 kg Basmati Rice
Paalu 1 litre
Tomatos 1 kg
Organic Blue Spirulina
Bread`;

const SAMPLE_BARCODE_QUERIES = [
  'Amul Gold',
  'Aashirvaad',
  'p1',
  'Basmati',
  'Dolo 650',
];

export const VoiceAndScanHubScreen: React.FC = () => {
  const { currentUser, products, addMultipleToCart, setActiveTab, showToast } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [subTab, setSubTab] = useState<HubSubTab>('voice');

  // Voice state
  const [voiceInput, setVoiceInput] = useState('');
  const [voiceResult, setVoiceResult] = useState<VoiceCommandResult | null>(null);
  const [voiceHistory, setVoiceHistory] = useState<VoiceCommandHistoryItem[]>([]);

  // Scan list state
  const [listTitle, setListTitle] = useState('Scanned Kitchen List');
  const [listRawText, setListRawText] = useState('');
  const [parsedList, setParsedList] = useState<ParsedShoppingListResult | null>(null);
  const [savedLists, setSavedLists] = useState<SavedScannedListRecord[]>([]);
  const [excludedProductIds, setExcludedProductIds] = useState<Record<string, boolean>>({});

  // Image / barcode search state
  const [imageQuery, setImageQuery] = useState('');
  const [imageResult, setImageResult] = useState<BarcodeOrLabelMatchResult | null>(null);

  useEffect(() => {
    let mounted = true;
    Promise.all([getVoiceHistoryDB(customerKey), getScannedListsDB(customerKey)])
      .then(([vh, sl]) => {
        if (!mounted) return;
        setVoiceHistory(vh);
        setSavedLists(sl);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const handleRunVoiceCommand = async (overrideText?: string) => {
    const query = (overrideText ?? voiceInput).trim();
    if (!query) {
      showToast('Enter a shopping command or tap a sample');
      return;
    }
    if (overrideText !== undefined) setVoiceInput(overrideText);

    const res = parseVoiceOrTextCommand(query, products);
    setVoiceResult(res);

    const updated = await addVoiceHistoryDB(customerKey, {
      rawCommand: res.sanitizedInput,
      intent: res.intent,
      summary: res.summary,
    });
    setVoiceHistory(updated);
  };

  const handleConfirmVoiceProductAction = (p: Product, qty: number, mode: 'cart' | 'list') => {
    if (!p.inStock || (p.stockCount ?? 0) <= 0) {
      showToast('Product is currently out of stock');
      return;
    }
    if (mode === 'cart') {
      Alert.alert(
        'Confirm Add to Cart',
        `Add ${qty} × ${p.name} (${formatPaise(toPaise(p.price) * qty)}) to your shopping cart?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Add to Cart',
            onPress: () => {
              addMultipleToCart(p, qty, undefined, { silent: true });
              showToast(`Added ${qty} × ${p.name} to cart`);
            },
          },
        ]
      );
    } else {
      Alert.alert(
        'Save to Scanned List',
        `Add "${qty} ${p.name}" to your Scan List tab for review or saving?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Prepare in Scan List',
            onPress: () => {
              const nextLine = `${qty} ${p.name}`;
              const combined = listRawText.trim() ? `${listRawText.trim()}\n${nextLine}` : nextLine;
              setListRawText(combined);
              setParsedList(parseMultilineShoppingList(combined, products));
              setSubTab('scan_list');
              showToast(`Added ${p.name} to Scan List draft`);
            },
          },
        ]
      );
    }
  };

  const handleParseList = (overrideText?: string) => {
    const raw = (overrideText ?? listRawText).trim();
    if (!raw) {
      showToast('Paste or type at least one item line');
      return;
    }
    if (overrideText !== undefined) setListRawText(overrideText);
    setExcludedProductIds({});
    setParsedList(parseMultilineShoppingList(raw, products));
  };

  const handleSaveParsedList = async () => {
    if (!parsedList || (parsedList.matchedItems.length === 0 && parsedList.unmatchedItems.length === 0)) {
      showToast('Parse a shopping list first');
      return;
    }
    const updated = await saveScannedListDB(customerKey, {
      title: listTitle.trim() || 'Scanned Kitchen List',
      rawText: parsedList.rawInput,
      matchedItems: parsedList.matchedItems.map((m) => ({
        productId: m.product.id,
        productName: m.product.name,
        quantity: m.quantity,
        price: m.product.price,
      })),
      unmatchedItems: parsedList.unmatchedItems.map((u) => ({
        rawLine: u.rawLine,
        quantity: u.quantity,
        unit: u.unit,
      })),
    });
    setSavedLists(updated);
    showToast('Shopping list saved locally');
  };

  const handleConfirmAddParsedToCart = () => {
    if (!parsedList) return;
    const selected = parsedList.matchedItems.filter(
      (m) => m.inStock && !m.rxBlocked && !excludedProductIds[m.product.id]
    );
    if (selected.length === 0) {
      showToast('No eligible in-stock items selected');
      return;
    }
    Alert.alert(
      'Confirm Add Scanned Items',
      `Add ${selected.length} matched product(s) to your Cart? Unmatched custom items and Rx items remain excluded.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm & Add',
          onPress: () => {
            selected.forEach((m) => {
              addMultipleToCart(m.product, m.quantity, undefined, { silent: true });
            });
            showToast(`Added ${selected.length} product(s) to cart`);
          },
        },
      ]
    );
  };

  const handleRunImageSearch = (overrideQuery?: string) => {
    const q = (overrideQuery ?? imageQuery).trim();
    if (!q) {
      showToast('Enter product barcode, SKU, or label text');
      return;
    }
    if (overrideQuery !== undefined) setImageQuery(overrideQuery);
    setImageResult(matchProductByBarcodeOrText(q, products));
  };

  const activeCap =
    subTab === 'voice'
      ? PHASE6B_CAPABILITIES.voice
      : subTab === 'scan_list'
      ? PHASE6B_CAPABILITIES.ocr
      : PHASE6B_CAPABILITIES.visual;

  return (
    <View style={styles.container}>
      {/* Top Bar */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => setActiveTab('home')}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={20} color="#065F46" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Voice &amp; Smart Scanner</Text>
          <Text style={styles.headerSubtitle}>Multilingual commands, list parser &amp; SKU lookup</Text>
        </View>
        <TouchableOpacity
          style={styles.assistantShortcut}
          onPress={() => setActiveTab('smart-assistant')}
          activeOpacity={0.8}
        >
          <Icon name="bot" size={14} color="#065F46" />
          <Text style={styles.assistantShortcutText}>Assistant</Text>
        </TouchableOpacity>
      </View>

      {/* Sub Tabs */}
      <View style={styles.tabBar}>
        {[
          { id: 'voice' as HubSubTab, label: 'Voice Commands', icon: 'mic-outline' },
          { id: 'scan_list' as HubSubTab, label: 'Scan List', icon: 'clipboard-outline' },
          { id: 'image_search' as HubSubTab, label: 'Image Search', icon: 'camera-outline' },
        ].map((t) => {
          const active = subTab === t.id;
          return (
            <TouchableOpacity
              key={t.id}
              style={[styles.tabPill, active && styles.tabPillActive]}
              onPress={() => setSubTab(t.id)}
              activeOpacity={0.8}
            >
              <Icon name={t.icon} size={14} color={active ? '#FFFFFF' : '#065F46'} />
              <Text style={[styles.tabPillText, active && styles.tabPillTextActive]}>{t.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Honest Pending Approval Notice Card */}
        <View style={styles.pendingBanner}>
          <View style={styles.pendingHeader}>
            <Icon name="alert-circle" size={16} color="#92400E" />
            <Text style={styles.pendingTitle}>{activeCap.title} — Pending Approval</Text>
          </View>
          <Text style={styles.pendingBody}>{activeCap.approvalRequirement}</Text>
          <Text style={styles.pendingFallback}>Active Fallback: {activeCap.currentFallback}</Text>
        </View>

        {/* TAB 1: VOICE COMMANDS */}
        {subTab === 'voice' && (
          <View>
            <View style={styles.card}>
              <Text style={styles.sectionLabel}>Enter or Dictate Command (EN / తెలుగు / हिन्दी)</Text>
              <View style={styles.inputRow}>
                <TextInput
                  style={styles.textInput}
                  placeholder="e.g. Find 1 kg rice or Find groceries under ₹500"
                  placeholderTextColor="#9CA3AF"
                  value={voiceInput}
                  onChangeText={setVoiceInput}
                  onSubmitEditing={() => handleRunVoiceCommand()}
                />
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => handleRunVoiceCommand()}
                  activeOpacity={0.85}
                >
                  <Text style={styles.primaryBtnText}>Parse</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.helperHint}>Tap a multilingual example command:</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                {SAMPLE_VOICE_COMMANDS.map((cmd, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={styles.sampleChip}
                    onPress={() => handleRunVoiceCommand(cmd)}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.sampleChipText}>{cmd}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {voiceResult && (
              <View style={styles.card}>
                <View style={styles.resultHeader}>
                  <Text style={styles.resultTitle}>Parsed Intent: {voiceResult.intent.replace(/_/g, ' ')}</Text>
                  <View
                    style={[
                      styles.badge,
                      voiceResult.confidence === 'exact'
                        ? styles.badgeExact
                        : voiceResult.confidence === 'approximate'
                        ? styles.badgeApprox
                        : styles.badgeNone,
                    ]}
                  >
                    <Text style={styles.badgeText}>{voiceResult.confidence.toUpperCase()}</Text>
                  </View>
                </View>

                <Text style={styles.resultSummary}>{voiceResult.summary}</Text>

                {voiceResult.blockedReason && (
                  <View style={styles.safetyBox}>
                    <Icon name="shield-checkmark-outline" size={16} color="#991B1B" />
                    <Text style={styles.safetyText}>{voiceResult.blockedReason}</Text>
                  </View>
                )}

                {voiceResult.intent === 'previous_orders' && (
                  <TouchableOpacity
                    style={styles.secondaryActionBtn}
                    onPress={() => setActiveTab('buy-again')}
                    activeOpacity={0.85}
                  >
                    <Icon name="refresh" size={16} color="#065F46" />
                    <Text style={styles.secondaryActionText}>Open Smart Reorder &amp; Past Orders</Text>
                  </TouchableOpacity>
                )}

                {voiceResult.confirmationPrompt && (
                  <View style={styles.confirmStrip}>
                    <Text style={styles.confirmStripText}>{voiceResult.confirmationPrompt}</Text>
                  </View>
                )}

                {voiceResult.matchedProducts.map((p) => (
                  <View key={p.id} style={styles.productRow}>
                    <Image source={resolveProductImageSource(p.image)} style={styles.thumb} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.prodName} numberOfLines={1}>{p.name}</Text>
                      <Text style={styles.prodMeta}>{p.weightOrSize} • ₹{p.price} {p.inStock ? '• In Stock' : '• Out of Stock'}</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.smallOutlineBtn}
                      onPress={() => handleConfirmVoiceProductAction(p, voiceResult.quantity, 'list')}
                    >
                      <Text style={styles.smallOutlineText}>+ List</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.smallAddBtn, !p.inStock && styles.disabledBtn]}
                      disabled={!p.inStock}
                      onPress={() => handleConfirmVoiceProductAction(p, voiceResult.quantity, 'cart')}
                    >
                      <Text style={styles.smallAddText}>Add {voiceResult.quantity}</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {voiceHistory.length > 0 && (
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionLabel}>Recent Commands ({voiceHistory.length})</Text>
                  <TouchableOpacity
                    onPress={async () => {
                      await clearVoiceHistoryDB(customerKey);
                      setVoiceHistory([]);
                      showToast('Voice command history cleared');
                    }}
                  >
                    <Text style={styles.clearLink}>Clear History</Text>
                  </TouchableOpacity>
                </View>
                {voiceHistory.slice(0, 5).map((h) => (
                  <TouchableOpacity
                    key={h.id}
                    style={styles.historyRow}
                    onPress={() => handleRunVoiceCommand(h.rawCommand)}
                  >
                    <Icon name="mic-outline" size={14} color="#059669" />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.historyCmd}>{h.rawCommand}</Text>
                      <Text style={styles.historyMeta}>{h.summary}</Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        )}

        {/* TAB 2: HANDWRITTEN / TEXT LIST SCANNER */}
        {subTab === 'scan_list' && (
          <View>
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionLabel}>Paste or Type Shopping List</Text>
                <TouchableOpacity onPress={() => handleParseList(SAMPLE_HANDWRITTEN_LIST)}>
                  <Text style={styles.loadSampleText}>Load Sample List</Text>
                </TouchableOpacity>
              </View>
              <TextInput
                style={styles.titleInput}
                placeholder="List Name (e.g. Weekly Kitchen List)"
                placeholderTextColor="#9CA3AF"
                value={listTitle}
                onChangeText={setListTitle}
              />
              <TextInput
                style={styles.multilineInput}
                multiline
                numberOfLines={6}
                placeholder={'Enter one item per line:\n2 packets Bread\n1 kg Basmati Rice\nPaalu 1 litre'}
                placeholderTextColor="#9CA3AF"
                value={listRawText}
                onChangeText={setListRawText}
              />
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <TouchableOpacity
                  style={[styles.primaryBtn, { flex: 1, alignItems: 'center' }]}
                  onPress={() => handleParseList()}
                >
                  <Text style={styles.primaryBtnText}>Parse Shopping List</Text>
                </TouchableOpacity>
                {parsedList && (
                  <TouchableOpacity
                    style={styles.secondaryOutlineBtn}
                    onPress={handleSaveParsedList}
                  >
                    <Text style={styles.secondaryOutlineText}>Save List</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {parsedList && (
              <View>
                <View style={styles.card}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.sectionLabel}>
                      Matched Catalogue Items ({parsedList.matchedItems.length})
                    </Text>
                    {parsedList.mergedDuplicateCount > 0 && (
                      <View style={[styles.badge, styles.badgeExact]}>
                        <Text style={styles.badgeText}>
                          Merged {parsedList.mergedDuplicateCount} dup(s)
                        </Text>
                      </View>
                    )}
                  </View>

                  {parsedList.matchedItems.length === 0 ? (
                    <Text style={styles.emptyText}>No lines matched QuickMart products confidently.</Text>
                  ) : (
                    <>
                      {parsedList.matchedItems.map((m) => {
                        const excluded = Boolean(excludedProductIds[m.product.id]);
                        return (
                          <View key={m.id} style={styles.productRow}>
                            <TouchableOpacity
                              onPress={() =>
                                setExcludedProductIds((prev) => ({
                                  ...prev,
                                  [m.product.id]: !prev[m.product.id],
                                }))
                              }
                            >
                              <Icon
                                name={excluded ? 'ellipse-outline' : 'checkmark-circle'}
                                size={20}
                                color={excluded ? '#9CA3AF' : '#059669'}
                              />
                            </TouchableOpacity>
                            <Image source={resolveProductImageSource(m.product.image)} style={styles.thumb} />
                            <View style={{ flex: 1 }}>
                              <Text style={styles.prodName} numberOfLines={1}>{m.product.name}</Text>
                              <Text style={styles.prodMeta}>
                                Qty: {m.quantity} • ₹{m.product.price * m.quantity} • {m.confidence.toUpperCase()}
                                {m.rxBlocked ? ' • Rx Restricted' : !m.inStock ? ' • Out of Stock' : ''}
                              </Text>
                            </View>
                          </View>
                        );
                      })}
                      <View style={styles.summaryBar}>
                        <Text style={styles.summaryBarText}>
                          Est. Selected Total: {formatPaise(parsedList.totalEstimatedPaise)}
                        </Text>
                        <TouchableOpacity
                          style={styles.primaryBtn}
                          onPress={handleConfirmAddParsedToCart}
                        >
                          <Text style={styles.primaryBtnText}>Review &amp; Add to Cart</Text>
                        </TouchableOpacity>
                      </View>
                    </>
                  )}
                </View>

                {parsedList.unmatchedItems.length > 0 && (
                  <View style={[styles.card, { borderColor: '#FDE68A', backgroundColor: '#FFFBEB' }]}>
                    <Text style={[styles.sectionLabel, { color: '#92400E' }]}>
                      Unmatched Custom Items ({parsedList.unmatchedItems.length})
                    </Text>
                    <Text style={styles.helperHint}>
                      Isolated safely — QuickMart never guesses unrelated products for unknown lines.
                    </Text>
                    {parsedList.unmatchedItems.map((u) => (
                      <View key={u.id} style={styles.unmatchedRow}>
                        <Icon name="alert-circle" size={16} color="#D97706" />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.unmatchedTitle}>
                            {u.normalizedLabel} (Qty: {u.quantity})
                          </Text>
                          <Text style={styles.unmatchedMeta}>{u.reason}</Text>
                        </View>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}

            {savedLists.length > 0 && (
              <View style={styles.card}>
                <Text style={styles.sectionLabel}>Saved Smart Shopping Lists ({savedLists.length})</Text>
                {savedLists.map((sl) => {
                  const purchasedIds = sl.purchasedProductIds || [];
                  return (
                    <View key={sl.id} style={{ borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 8, marginTop: 4 }}>
                      <View style={styles.historyRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.historyCmd}>{sl.title}</Text>
                          <Text style={styles.historyMeta}>
                            {purchasedIds.length}/{sl.matchedItems.length} purchased • {sl.unmatchedItems.length} custom
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={styles.smallOutlineBtn}
                          onPress={() => {
                            setListTitle(sl.title);
                            handleParseList(sl.rawText);
                          }}
                        >
                          <Text style={styles.smallOutlineText}>Load</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={async () => {
                            const next = await deleteScannedListDB(customerKey, sl.id);
                            setSavedLists(next);
                          }}
                        >
                          <Icon name="close-circle" size={18} color="#EF4444" />
                        </TouchableOpacity>
                      </View>
                      {sl.matchedItems.map((it) => {
                        const done = purchasedIds.includes(it.productId);
                        return (
                          <TouchableOpacity
                            key={it.productId}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, paddingLeft: 6 }}
                            onPress={async () => {
                              const nextIds = done
                                ? purchasedIds.filter((id) => id !== it.productId)
                                : [...purchasedIds, it.productId];
                              const updated = await updateScannedListDB(customerKey, sl.id, {
                                purchasedProductIds: nextIds,
                              });
                              setSavedLists(updated);
                            }}
                          >
                            <Icon
                              name={done ? 'checkmark-circle' : 'ellipse-outline'}
                              size={16}
                              color={done ? '#059669' : '#9CA3AF'}
                            />
                            <Text
                              style={{
                                fontSize: 11.5,
                                color: done ? '#64748B' : '#0F172A',
                                textDecorationLine: done ? 'line-through' : 'none',
                              }}
                            >
                              {it.quantity} × {it.productName} (₹{it.price})
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}

        {/* TAB 3: IMAGE / PACKAGING / BARCODE PRODUCT SEARCH */}
        {subTab === 'image_search' && (
          <View>
            <View style={styles.card}>
              <Text style={styles.sectionLabel}>Enter Packaging Label, Brand, or Barcode / SKU</Text>
              <View style={styles.inputRow}>
                <TextInput
                  style={styles.textInput}
                  placeholder="e.g. Amul Gold, Aashirvaad, p1"
                  placeholderTextColor="#9CA3AF"
                  value={imageQuery}
                  onChangeText={setImageQuery}
                  onSubmitEditing={() => handleRunImageSearch()}
                />
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => handleRunImageSearch()}
                >
                  <Text style={styles.primaryBtnText}>Match</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.helperHint}>Quick barcode / label examples:</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                {SAMPLE_BARCODE_QUERIES.map((q, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={styles.sampleChip}
                    onPress={() => handleRunImageSearch(q)}
                  >
                    <Text style={styles.sampleChipText}>{q}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {imageResult && (
              <View style={styles.card}>
                <View style={styles.resultHeader}>
                  <Text style={styles.resultTitle}>
                    Match Confidence: {imageResult.confidence.toUpperCase()}
                  </Text>
                  <View
                    style={[
                      styles.badge,
                      imageResult.confidence === 'exact'
                        ? styles.badgeExact
                        : imageResult.confidence === 'approximate'
                        ? styles.badgeApprox
                        : styles.badgeNone,
                    ]}
                  >
                    <Text style={styles.badgeText}>{imageResult.confidence.toUpperCase()}</Text>
                  </View>
                </View>

                {imageResult.rxBlockedNotice && (
                  <View style={styles.safetyBox}>
                    <Icon name="shield-checkmark-outline" size={16} color="#991B1B" />
                    <Text style={styles.safetyText}>{imageResult.rxBlockedNotice}</Text>
                  </View>
                )}

                {[...imageResult.exactMatches, ...imageResult.approximateMatches].length === 0 ? (
                  <Text style={styles.emptyText}>
                    No confident packaging or SKU match found for "{imageResult.query}".
                  </Text>
                ) : (
                  [...imageResult.exactMatches, ...imageResult.approximateMatches].map((p) => (
                    <View key={p.id} style={styles.productRow}>
                      <Image source={resolveProductImageSource(p.image)} style={styles.thumb} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.prodName} numberOfLines={1}>{p.name}</Text>
                        <Text style={styles.prodMeta}>
                          {p.brand} • {p.weightOrSize} • ₹{p.price} •{' '}
                          {imageResult.exactMatches.some((e) => e.id === p.id)
                            ? 'Exact SKU/Name'
                            : 'Approximate Label Match'}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={[styles.smallAddBtn, !p.inStock && styles.disabledBtn]}
                        disabled={!p.inStock}
                        onPress={() => handleConfirmVoiceProductAction(p, 1, 'cart')}
                      >
                        <Text style={styles.smallAddText}>Add</Text>
                      </TouchableOpacity>
                    </View>
                  ))
                )}
              </View>
            )}
          </View>
        )}
      </ScrollView>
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
  assistantShortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
  },
  assistantShortcutText: { fontSize: 11.5, fontWeight: '700', color: '#065F46' },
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  tabPillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  tabPillText: { fontSize: 11.5, fontWeight: '700', color: '#065F46' },
  tabPillTextActive: { color: '#FFFFFF' },
  scrollContent: { padding: 14, paddingBottom: 32, gap: 12 },
  pendingBanner: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  pendingHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pendingTitle: { fontSize: 12.5, fontWeight: '800', color: '#92400E' },
  pendingBody: { fontSize: 11.5, color: '#78350F', lineHeight: 16 },
  pendingFallback: { fontSize: 11, fontWeight: '600', color: '#065F46', marginTop: 2 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 10,
  },
  sectionLabel: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  inputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  textInput: {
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
  titleInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
    marginBottom: 8,
  },
  multilineInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: '#0F172A',
    minHeight: 110,
    textAlignVertical: 'top',
  },
  primaryBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '700' },
  secondaryOutlineBtn: {
    borderWidth: 1,
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    justifyContent: 'center',
  },
  secondaryOutlineText: { color: '#065F46', fontSize: 12.5, fontWeight: '700' },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: 8,
  },
  secondaryActionText: { color: '#065F46', fontSize: 12.5, fontWeight: '700' },
  helperHint: { fontSize: 11, color: '#64748B', marginTop: 8, marginBottom: 6 },
  chipsRow: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  sampleChip: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
  },
  sampleChipText: { fontSize: 11.5, fontWeight: '600', color: '#065F46' },
  resultHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  resultTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A', textTransform: 'capitalize' },
  resultSummary: { fontSize: 12.5, color: '#334155', marginBottom: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeExact: { backgroundColor: '#DCFCE7' },
  badgeApprox: { backgroundColor: '#FEF3C7' },
  badgeNone: { backgroundColor: '#FEE2E2' },
  badgeText: { fontSize: 10, fontWeight: '800', color: '#0F172A' },
  safetyBox: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 10,
    marginVertical: 6,
  },
  safetyText: { flex: 1, fontSize: 11.5, color: '#991B1B', fontWeight: '600' },
  confirmStrip: {
    backgroundColor: '#ECFDF5',
    borderRadius: 8,
    padding: 8,
    marginBottom: 8,
  },
  confirmStripText: { fontSize: 11.5, fontWeight: '700', color: '#065F46' },
  productRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  thumb: { width: 40, height: 40, borderRadius: 8, backgroundColor: '#F1F5F9' },
  prodName: { fontSize: 12.5, fontWeight: '700', color: '#0F172A' },
  prodMeta: { fontSize: 11, color: '#64748B' },
  smallOutlineBtn: {
    borderWidth: 1,
    borderColor: '#059669',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
  },
  smallOutlineText: { fontSize: 11, fontWeight: '700', color: '#059669' },
  smallAddBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  disabledBtn: { backgroundColor: '#9CA3AF' },
  smallAddText: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  clearLink: { fontSize: 11.5, fontWeight: '700', color: '#EF4444' },
  loadSampleText: { fontSize: 11.5, fontWeight: '700', color: '#059669' },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  historyCmd: { fontSize: 12.5, fontWeight: '700', color: '#0F172A' },
  historyMeta: { fontSize: 11, color: '#64748B' },
  summaryBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 10,
    marginTop: 6,
  },
  summaryBarText: { fontSize: 12.5, fontWeight: '800', color: '#065F46' },
  unmatchedRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: '#FDE68A',
  },
  unmatchedTitle: { fontSize: 12.5, fontWeight: '700', color: '#78350F' },
  unmatchedMeta: { fontSize: 11, color: '#92400E' },
  emptyText: { fontSize: 12, color: '#64748B', fontStyle: 'italic', marginTop: 4 },
});
