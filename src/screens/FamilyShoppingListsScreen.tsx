import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { Product } from '../types';
import { formatPaise } from '../services/billingService';
import {
  FAMILY_LIST_TEMPLATES,
  FamilyListTemplateId,
  FamilyMember,
  FamilyMemberRole,
  FamilyProfile,
  FamilyShoppingList,
  addOrMergeFamilyCartItem,
  addOrMergeFamilyListItem,
  buildTemplateFamilyListItems,
  canMemberEditLists,
  computeFamilyListTotals,
  createDefaultFamilyProfile,
} from '../services/familyService';
import {
  ParsedShoppingListResult,
  parseMultilineShoppingList,
} from '../services/voiceAndScanService';
import {
  getFamilyCartDB,
  getFamilyListsDB,
  getFamilyProfileDB,
  saveFamilyCartDB,
  saveFamilyListsDB,
  saveFamilyProfileDB,
} from '../services/database';

export const FamilyShoppingListsScreen: React.FC = () => {
  const { currentUser, products, addToCart, setActiveTab, showToast } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [profile, setProfile] = useState<FamilyProfile>(() =>
    createDefaultFamilyProfile(customerKey, currentUser?.name)
  );
  const [lists, setLists] = useState<FamilyShoppingList[]>([]);
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [activeMemberId, setActiveMemberId] = useState<string>('');

  // Modals
  const [membersModalOpen, setMembersModalOpen] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<FamilyMemberRole>('member');
  const [familyNameInput, setFamilyNameInput] = useState('');

  const [createListModalOpen, setCreateListModalOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListBudget, setNewListBudget] = useState('1500');
  const [newListTemplate, setNewListTemplate] = useState<FamilyListTemplateId>('weekly-groceries');

  const [addItemModalOpen, setAddItemModalOpen] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState('');
  const [customItemName, setCustomItemName] = useState('');
  const [customItemPrice, setCustomItemPrice] = useState('');

  // Phase 11A: Pasted plain-text shopping list import (no clipboard permissions)
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [parsedImport, setParsedImport] = useState<ParsedShoppingListResult | null>(null);
  const [selectedImportProducts, setSelectedImportProducts] = useState<Record<string, Product>>({});
  const [importQtyMap, setImportQtyMap] = useState<Record<string, number>>({});
  const [skippedImportIds, setSkippedImportIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let mounted = true;
    Promise.all([getFamilyProfileDB(customerKey), getFamilyListsDB(customerKey)])
      .then(async ([savedProf, savedLists]) => {
        if (!mounted) return;
        const prof = savedProf || createDefaultFamilyProfile(customerKey, currentUser?.name);
        if (!savedProf) await saveFamilyProfileDB(customerKey, prof);
        setProfile(prof);
        setFamilyNameInput(prof.familyName);
        setActiveMemberId(prof.members[0]?.id || '');
        setLists(savedLists);
        if (savedLists.length > 0) setSelectedListId(savedLists[0].id);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey, currentUser?.name]);

  const activeMember: FamilyMember =
    profile.members.find((m) => m.id === activeMemberId) || profile.members[0];
  const canEdit = canMemberEditLists(activeMember);
  const currentList = lists.find((l) => l.id === selectedListId) || lists[0] || null;

  const catalogMatches = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    const eligible = products.filter((p) => p.inStock && (p.stockCount ?? 0) > 0 && !(p as any).prescriptionRequired);
    if (q.length < 2) return eligible.slice(0, 8);
    return eligible
      .filter((p) => p.name.toLowerCase().includes(q) || (p.brand || '').toLowerCase().includes(q))
      .slice(0, 10);
  }, [products, catalogQuery]);

  const handleSaveFamilyName = async () => {
    const trimmed = familyNameInput.trim();
    if (!trimmed) return;
    const saved = await saveFamilyProfileDB(customerKey, { ...profile, familyName: trimmed });
    setProfile(saved);
    showToast('Household name updated');
  };

  const handleAddMember = async () => {
    const trimmed = newMemberName.trim();
    if (!trimmed) {
      Alert.alert('Name Required', 'Enter a household member name.');
      return;
    }
    const newMem: FamilyMember = {
      id: `mem-${Date.now()}`,
      name: trimmed,
      role: newMemberRole,
      canEditLists: newMemberRole !== 'viewer',
      canAddToFamilyCart: newMemberRole !== 'viewer',
      addedAt: new Date().toISOString(),
    };
    const saved = await saveFamilyProfileDB(customerKey, {
      ...profile,
      members: [...profile.members, newMem],
    });
    setProfile(saved);
    setNewMemberName('');
    showToast(`Added ${trimmed} (${newMemberRole})`);
  };

  const handleRemoveMember = async (memberId: string) => {
    if (profile.members.length <= 1) return;
    const target = profile.members.find((m) => m.id === memberId);
    if (target?.role === 'owner') {
      Alert.alert('Cannot Remove Owner', 'At least one Family Owner must remain.');
      return;
    }
    const nextMembers = profile.members.filter((m) => m.id !== memberId);
    const saved = await saveFamilyProfileDB(customerKey, { ...profile, members: nextMembers });
    setProfile(saved);
    if (activeMemberId === memberId) setActiveMemberId(nextMembers[0].id);
  };

  const handleCreateList = async () => {
    if (!canEdit) {
      Alert.alert('Viewer Role', 'Viewers cannot create or modify shopping lists.');
      return;
    }
    const tplMeta = FAMILY_LIST_TEMPLATES.find((t) => t.id === newListTemplate);
    const name = newListName.trim() || tplMeta?.label || 'Family List';
    const budget = Math.max(0, parseFloat(newListBudget) || 0);
    const seedItems = buildTemplateFamilyListItems(newListTemplate, products, activeMember);

    const created: FamilyShoppingList = {
      id: `flist-${Date.now()}`,
      customerId: customerKey,
      name,
      templateId: newListTemplate,
      budgetRupees: budget,
      items: seedItems,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const nextLists = await saveFamilyListsDB(customerKey, [created, ...lists]);
    setLists(nextLists);
    setSelectedListId(created.id);
    setNewListName('');
    setCreateListModalOpen(false);
    showToast(`Created "${name}" (${seedItems.length} items)`);
  };

  const updateCurrentList = async (updater: (l: FamilyShoppingList) => FamilyShoppingList) => {
    if (!currentList) return;
    const nextLists = lists.map((l) =>
      l.id === currentList.id ? { ...updater(l), updatedAt: new Date().toISOString() } : l
    );
    const saved = await saveFamilyListsDB(customerKey, nextLists);
    setLists(saved);
  };

  const handleAddCatalogProduct = async (prod: Product) => {
    if (!canEdit || !currentList) return;
    const { items, merged } = addOrMergeFamilyListItem(currentList.items, {
      productId: prod.id,
      name: prod.name,
      weightOrSize: prod.weightOrSize,
      unitPriceRupees: prod.price,
      quantity: 1,
      requestedByMemberId: activeMember.id,
      requestedByMemberName: activeMember.name,
    });
    await updateCurrentList((l) => ({ ...l, items }));
    showToast(merged ? `Merged quantity for ${prod.name}` : `Added ${prod.name}`);
  };

  const handleAddCustomItem = async () => {
    if (!canEdit || !currentList) return;
    const trimmed = customItemName.trim();
    if (!trimmed) return;
    const price = Math.max(0, parseFloat(customItemPrice) || 0);
    const { items, merged } = addOrMergeFamilyListItem(currentList.items, {
      name: trimmed,
      unitPriceRupees: price,
      quantity: 1,
      requestedByMemberId: activeMember.id,
      requestedByMemberName: activeMember.name,
    });
    await updateCurrentList((l) => ({ ...l, items }));
    setCustomItemName('');
    setCustomItemPrice('');
    showToast(merged ? `Merged duplicate "${trimmed}"` : `Added "${trimmed}"`);
  };

  const handleTogglePurchased = async (itemId: string) => {
    if (!canEdit) return;
    await updateCurrentList((l) => ({
      ...l,
      items: l.items.map((it) => (it.id === itemId ? { ...it, purchased: !it.purchased } : it)),
    }));
  };

  const handleAdjustItemQty = async (itemId: string, delta: number) => {
    if (!canEdit) return;
    await updateCurrentList((l) => ({
      ...l,
      items: l.items
        .map((it) => (it.id === itemId ? { ...it, quantity: it.quantity + delta } : it))
        .filter((it) => it.quantity > 0),
    }));
  };

  const handleSendToFamilyCart = async () => {
    if (!currentList) return;
    const unpurchased = currentList.items.filter((i) => !i.purchased && i.productId);
    if (unpurchased.length === 0) {
      showToast('No catalogue items left to add to Family Cart');
      return;
    }
    let fCart = await getFamilyCartDB(customerKey);
    let added = 0;
    for (const item of unpurchased) {
      const prod = products.find((p) => p.id === item.productId);
      if (!prod) continue;
      const member =
        profile.members.find((m) => m.id === item.requestedByMemberId) || activeMember;
      const res = addOrMergeFamilyCartItem(fCart, {
        product: prod,
        quantity: item.quantity,
        member: member.role === 'viewer' ? profile.members[0] : member,
        requireApproval: true,
      });
      fCart = res.items;
      added += 1;
    }
    await saveFamilyCartDB(customerKey, fCart);
    showToast(`Sent ${added} item(s) to My Family Cart`);
    setActiveTab('family-cart');
  };

  const handleSendToPersonalCart = () => {
    if (!currentList) return;
    const unpurchased = currentList.items.filter((i) => !i.purchased && i.productId);
    let units = 0;
    for (const item of unpurchased) {
      const prod = products.find((p) => p.id === item.productId && p.inStock && p.stockCount > 0);
      if (!prod) continue;
      for (let i = 0; i < item.quantity; i += 1) {
        addToCart(prod);
        units += 1;
      }
    }
    if (units === 0) {
      showToast('No in-stock catalogue items found in this list');
      return;
    }
    showToast(`Added ${units} item(s) to your Cart`);
    setActiveTab('cart');
  };

  const totals = currentList ? computeFamilyListTotals(currentList) : null;

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity style={styles.backBtn} onPress={() => setActiveTab('profile')}>
          <Icon name="arrow-back" size={20} color="#0F172A" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Family Shopping Lists</Text>
          <Text style={styles.headerSub}>{profile.familyName} • {profile.members.length} local member(s)</Text>
        </View>
        <TouchableOpacity
          style={[styles.membersBtn, { marginRight: 4 }]}
          onPress={() => setImportModalOpen(true)}
        >
          <Icon name="clipboard-outline" size={14} color="#059669" />
          <Text style={styles.membersBtnText}>Import Text</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.membersBtn} onPress={() => setMembersModalOpen(true)}>
          <Icon name="person" size={14} color="#059669" />
          <Text style={styles.membersBtnText}>Members</Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Local Prototype Notice */}
        <View style={styles.protoBanner}>
          <Icon name="shield-checkmark" size={15} color="#065F46" />
          <Text style={styles.protoText}>
            Local Household Prototype — Family profiles and lists are stored locally on this device (no remote invitations or cross-device sync without a centralized backend).
          </Text>
        </View>

        {/* Active Household Member Switcher (for testing Owner/Member/Viewer roles) */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {profile.members.map((m) => {
            const active = m.id === activeMember?.id;
            return (
              <TouchableOpacity
                key={m.id}
                style={[styles.memberChip, active && styles.memberChipActive]}
                onPress={() => setActiveMemberId(m.id)}
              >
                <Text style={[styles.memberChipText, active && { color: '#FFFFFF' }]}>
                  {m.name} ({m.role})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* List Selector + New List Button */}
        <View style={styles.rowSpread}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {lists.map((l) => {
              const active = l.id === currentList?.id;
              return (
                <TouchableOpacity
                  key={l.id}
                  style={[styles.listTab, active && styles.listTabActive]}
                  onPress={() => setSelectedListId(l.id)}
                >
                  <Text style={[styles.listTabText, active && { color: '#FFFFFF' }]}>
                    {l.name} ({l.items.length})
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          {canEdit && (
            <TouchableOpacity style={styles.newListBtn} onPress={() => setCreateListModalOpen(true)}>
              <Icon name="add" size={15} color="#FFFFFF" />
              <Text style={styles.newListBtnText}>New List</Text>
            </TouchableOpacity>
          )}
        </View>

        {!currentList ? (
          <View style={styles.emptyBox}>
            <Icon name="clipboard-outline" size={34} color="#94A3B8" />
            <Text style={styles.emptyTitle}>No Family Shopping Lists Yet</Text>
            <Text style={styles.emptySub}>
              Create a shared household list from 8 ready templates (Daily Essentials, Weekly Groceries, Festival Shopping &amp; more).
            </Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={() => setCreateListModalOpen(true)}>
              <Text style={styles.primaryBtnText}>Create Family List</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* Budget & Totals Card */}
            {totals && (
              <View style={styles.summaryCard}>
                <View style={styles.rowSpread}>
                  <View>
                    <Text style={styles.summaryLbl}>Estimated Total</Text>
                    <Text style={styles.summaryVal}>{formatPaise(totals.estimatedTotalPaise)}</Text>
                  </View>
                  {totals.budgetPaise > 0 && (
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={styles.summaryLbl}>List Budget ({formatPaise(totals.budgetPaise)})</Text>
                      <Text
                        style={[
                          styles.summaryVal,
                          { color: totals.remainingBudgetPaise < 0 ? '#DC2626' : '#059669' },
                        ]}
                      >
                        {totals.remainingBudgetPaise < 0
                          ? `Over ${formatPaise(Math.abs(totals.remainingBudgetPaise))}`
                          : `${formatPaise(totals.remainingBudgetPaise)} left`}
                      </Text>
                    </View>
                  )}
                </View>

                <View style={styles.actionBtnRow}>
                  {canEdit && (
                    <TouchableOpacity style={styles.outlineBtn} onPress={() => setAddItemModalOpen(true)}>
                      <Text style={styles.outlineBtnText}>+ Add Item</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity style={styles.solidBtn} onPress={handleSendToFamilyCart}>
                    <Text style={styles.solidBtnText}>To Family Cart</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.outlineBtn} onPress={handleSendToPersonalCart}>
                    <Text style={styles.outlineBtnText}>To My Cart</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* List Items */}
            {currentList.items.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>List is empty</Text>
                <Text style={styles.emptySub}>Tap "+ Add Item" to add QuickMart products or custom items.</Text>
              </View>
            ) : (
              currentList.items.map((item) => (
                <View key={item.id} style={[styles.itemCard, item.purchased && { opacity: 0.6 }]}>
                  <TouchableOpacity onPress={() => handleTogglePurchased(item.id)}>
                    <Icon
                      name={item.purchased ? 'checkmark-circle' : 'ellipse-outline'}
                      size={22}
                      color={item.purchased ? '#059669' : '#94A3B8'}
                    />
                  </TouchableOpacity>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.itemName,
                        item.purchased && { textDecorationLine: 'line-through', color: '#64748B' },
                      ]}
                      numberOfLines={1}
                    >
                      {item.name}
                    </Text>
                    <Text style={styles.itemMeta}>
                      Requested by {item.requestedByMemberName}
                      {item.weightOrSize ? ` • ${item.weightOrSize}` : ''}
                      {item.unitPriceRupees > 0 ? ` • ₹${item.unitPriceRupees * item.quantity}` : ''}
                    </Text>
                  </View>
                  {canEdit && (
                    <View style={styles.qtyStepper}>
                      <TouchableOpacity onPress={() => handleAdjustItemQty(item.id, -1)} style={styles.qtyBtn}>
                        <Icon name="remove" size={13} color="#059669" />
                      </TouchableOpacity>
                      <Text style={styles.qtyVal}>{item.quantity}</Text>
                      <TouchableOpacity onPress={() => handleAdjustItemQty(item.id, 1)} style={styles.qtyBtn}>
                        <Icon name="add" size={13} color="#059669" />
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              ))
            )}
          </>
        )}
        <View style={{ height: 32 }} />
      </ScrollView>

      {/* MANAGE MEMBERS MODAL */}
      <Modal visible={membersModalOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Manage Household Members</Text>
              <TouchableOpacity onPress={() => setMembersModalOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
              <TextInput
                style={[styles.formInput, { flex: 1 }]}
                value={familyNameInput}
                onChangeText={setFamilyNameInput}
                placeholder="Household name"
              />
              <TouchableOpacity style={styles.smallSolidBtn} onPress={handleSaveFamilyName}>
                <Text style={styles.solidBtnText}>Save</Text>
              </TouchableOpacity>
            </View>
            <View style={{ gap: 8, marginBottom: 12 }}>
              <TextInput
                style={styles.formInput}
                value={newMemberName}
                onChangeText={setNewMemberName}
                placeholder="New member name (e.g. Mom, Dad, Alex)"
                placeholderTextColor="#94A3B8"
              />
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {(['member', 'viewer', 'owner'] as FamilyMemberRole[]).map((r) => (
                  <TouchableOpacity
                    key={r}
                    style={[styles.memberChip, newMemberRole === r && styles.memberChipActive]}
                    onPress={() => setNewMemberRole(r)}
                  >
                    <Text style={[styles.memberChipText, newMemberRole === r && { color: '#FFFFFF' }]}>
                      {r.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity style={[styles.smallSolidBtn, { marginLeft: 'auto' }]} onPress={handleAddMember}>
                  <Text style={styles.solidBtnText}>+ Add</Text>
                </TouchableOpacity>
              </View>
            </View>
            <ScrollView style={{ maxHeight: 220 }}>
              {profile.members.map((m) => (
                <View key={m.id} style={styles.memberRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName}>{m.name}</Text>
                    <Text style={styles.itemMeta}>Role: {m.role} (Local profile)</Text>
                  </View>
                  {m.role !== 'owner' && (
                    <TouchableOpacity onPress={() => handleRemoveMember(m.id)}>
                      <Text style={{ color: '#DC2626', fontWeight: '700', fontSize: 12 }}>Remove</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* CREATE LIST MODAL */}
      <Modal visible={createListModalOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Create Family List</Text>
              <TouchableOpacity onPress={() => setCreateListModalOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            <TextInput
              style={[styles.formInput, { marginBottom: 8 }]}
              value={newListName}
              onChangeText={setNewListName}
              placeholder="List Name (optional — defaults to template)"
              placeholderTextColor="#94A3B8"
            />
            <TextInput
              style={[styles.formInput, { marginBottom: 10 }]}
              value={newListBudget}
              onChangeText={(t) => setNewListBudget(t.replace(/[^0-9]/g, ''))}
              keyboardType="numeric"
              placeholder="List Budget ₹ (e.g. 1500)"
              placeholderTextColor="#94A3B8"
            />
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 }}>
              Choose Template (8 options)
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginBottom: 14 }}>
              {FAMILY_LIST_TEMPLATES.map((t) => (
                <TouchableOpacity
                  key={t.id}
                  style={[styles.memberChip, newListTemplate === t.id && styles.memberChipActive]}
                  onPress={() => setNewListTemplate(t.id)}
                >
                  <Text style={[styles.memberChipText, newListTemplate === t.id && { color: '#FFFFFF' }]}>
                    {t.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity style={styles.primaryBtnFull} onPress={handleCreateList}>
              <Text style={styles.primaryBtnText}>Create List</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ADD ITEM MODAL */}
      <Modal visible={addItemModalOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Add Item as {activeMember?.name}</Text>
              <TouchableOpacity onPress={() => setAddItemModalOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', gap: 6, marginBottom: 10 }}>
              <TextInput
                style={[styles.formInput, { flex: 1 }]}
                value={customItemName}
                onChangeText={setCustomItemName}
                placeholder="Custom item name..."
                placeholderTextColor="#94A3B8"
              />
              <TextInput
                style={[styles.formInput, { width: 74 }]}
                value={customItemPrice}
                onChangeText={(t) => setCustomItemPrice(t.replace(/[^0-9]/g, ''))}
                keyboardType="numeric"
                placeholder="₹ Est."
                placeholderTextColor="#94A3B8"
              />
              <TouchableOpacity style={styles.smallSolidBtn} onPress={handleAddCustomItem}>
                <Text style={styles.solidBtnText}>Add</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={[styles.formInput, { marginBottom: 8 }]}
              value={catalogQuery}
              onChangeText={setCatalogQuery}
              placeholder="Or search QuickMart catalogue..."
              placeholderTextColor="#94A3B8"
            />
            <ScrollView style={{ maxHeight: 240 }}>
              {catalogMatches.map((p) => (
                <View key={p.id} style={styles.memberRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName} numberOfLines={1}>{p.name}</Text>
                    <Text style={styles.itemMeta}>{p.weightOrSize} • ₹{p.price}</Text>
                  </View>
                  <TouchableOpacity style={styles.outlineBtn} onPress={() => handleAddCatalogProduct(p)}>
                    <Text style={styles.outlineBtnText}>+ Add</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* PHASE 11A: PASTE SHOPPING LIST IMPORT MODAL */}
      <Modal visible={importModalOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { maxHeight: '88%' }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Import Shopping List Text</Text>
              <TouchableOpacity onPress={() => setImportModalOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 11, color: '#475569', marginBottom: 8 }}>
              Paste items from WhatsApp, Notes, or SMS manually (QuickMart never accesses other apps or reads your clipboard automatically).
            </Text>
            <TextInput
              style={[styles.formInput, { minHeight: 84, height: undefined, paddingVertical: 8, textAlignVertical: 'top' }]}
              multiline
              value={importText}
              onChangeText={setImportText}
              placeholder={'Rice 5 kg\nMilk 2 litres\nTomatoes 1 kg\nToor Dal 500 g'}
              placeholderTextColor="#94A3B8"
            />
            <TouchableOpacity
              style={[styles.primaryBtnFull, { marginTop: 8, marginBottom: 10 }]}
              onPress={() => {
                const res = parseMultilineShoppingList(importText, products);
                setParsedImport(res);
                const picks: Record<string, Product> = {};
                const qtys: Record<string, number> = {};
                res.matchedItems.forEach((m) => {
                  picks[m.id] = m.product;
                  qtys[m.id] = m.quantity;
                });
                setSelectedImportProducts(picks);
                setImportQtyMap(qtys);
                setSkippedImportIds({});
              }}
            >
              <Text style={styles.primaryBtnText}>Parse &amp; Match Catalogue</Text>
            </TouchableOpacity>

            {parsedImport && (() => {
              const activeMatched = parsedImport.matchedItems.filter((m) => !skippedImportIds[m.id]);
              const estimatedPaise = activeMatched.reduce((sum, m) => {
                const p = selectedImportProducts[m.id] || m.product;
                const q = importQtyMap[m.id] || m.quantity;
                return sum + (p.inStock ? Math.round(p.price * 100) * q : 0);
              }, 0);

              const handleConfirmSaveToList = async () => {
                if (!currentList) {
                  showToast('Create or select a shopping list first');
                  return;
                }
                let updated = currentList.items;
                for (const m of activeMatched) {
                  const p = selectedImportProducts[m.id] || m.product;
                  const q = importQtyMap[m.id] || m.quantity;
                  updated = addOrMergeFamilyListItem(updated, {
                    productId: p.id,
                    name: `${p.name} (${p.weightOrSize})`,
                    weightOrSize: p.weightOrSize,
                    quantity: q,
                    unitPriceRupees: p.price,
                    requestedByMemberId: activeMember?.id || 'owner',
                    requestedByMemberName: activeMember?.name || 'Member',
                  }).items;
                }
                for (const u of parsedImport.unmatchedItems) {
                  updated = addOrMergeFamilyListItem(updated, {
                    name: `${u.normalizedLabel} (${u.unit})`,
                    quantity: u.quantity,
                    unitPriceRupees: 0,
                    requestedByMemberId: activeMember?.id || 'owner',
                    requestedByMemberName: activeMember?.name || 'Member',
                  }).items;
                }
                await updateCurrentList((l) => ({ ...l, items: updated }));
                setImportModalOpen(false);
                showToast(
                  `Imported ${activeMatched.length} matched & ${parsedImport.unmatchedItems.length} custom item(s) to "${currentList.name}"`
                );
              };

              const handleConfirmImportToCart = () => {
                let count = 0;
                activeMatched.forEach((m) => {
                  const p = selectedImportProducts[m.id] || m.product;
                  const q = Math.max(1, Math.min(importQtyMap[m.id] || m.quantity, p.stockCount || 1));
                  if (p.inStock && (p.stockCount ?? 0) > 0) {
                    for (let i = 0; i < q; i += 1) {
                      addToCart(p);
                      count += 1;
                    }
                  }
                });
                setImportModalOpen(false);
                if (count > 0) {
                  showToast(`Added ${count} imported item(s) to Cart`);
                  setActiveTab('cart');
                } else {
                  showToast('No in-stock matched items selected');
                }
              };

              return (
                <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#065F46', marginBottom: 6 }}>
                    Matched ({activeMatched.length}) • Unmatched ({parsedImport.unmatchedItems.length}) • Est. {formatPaise(estimatedPaise)}
                  </Text>

                  {parsedImport.matchedItems.map((m) => {
                    const skipped = Boolean(skippedImportIds[m.id]);
                    const chosen = selectedImportProducts[m.id] || m.product;
                    const q = importQtyMap[m.id] || m.quantity;
                    return (
                      <View
                        key={m.id}
                        style={{
                          paddingVertical: 8,
                          borderTopWidth: 1,
                          borderTopColor: '#F1F5F9',
                          opacity: skipped ? 0.45 : 1,
                        }}
                      >
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }}>
                              {chosen.name} ({chosen.weightOrSize}) • ₹{chosen.price}
                            </Text>
                            <Text style={{ fontSize: 10.5, color: '#64748B' }}>
                              Input: "{m.sourceLines[0]}" • {m.hasMultipleMatches ? 'Multiple possible matches — pick below' : m.confidence === 'exact' ? 'Exact match' : 'Approximate match'}
                            </Text>
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <TouchableOpacity
                              style={styles.qtyBtn}
                              onPress={() => setImportQtyMap((prev) => ({ ...prev, [m.id]: Math.max(1, q - 1) }))}
                            >
                              <Text style={{ fontWeight: '900' }}>−</Text>
                            </TouchableOpacity>
                            <Text style={styles.qtyVal}>{q}</Text>
                            <TouchableOpacity
                              style={styles.qtyBtn}
                              onPress={() => setImportQtyMap((prev) => ({ ...prev, [m.id]: Math.min(20, q + 1) }))}
                            >
                              <Text style={{ fontWeight: '900' }}>+</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => setSkippedImportIds((prev) => ({ ...prev, [m.id]: !skipped }))}
                            >
                              <Text style={{ fontSize: 10.5, fontWeight: '700', color: skipped ? '#059669' : '#DC2626' }}>
                                {skipped ? 'Keep' : 'Skip'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                        {m.candidateOptions && m.candidateOptions.length > 1 && !skipped && (
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginTop: 6 }}>
                            {m.candidateOptions.map((cand) => {
                              const active = chosen.id === cand.id;
                              return (
                                <TouchableOpacity
                                  key={cand.id}
                                  style={[styles.memberChip, active && styles.memberChipActive]}
                                  onPress={() => setSelectedImportProducts((prev) => ({ ...prev, [m.id]: cand }))}
                                >
                                  <Text style={[styles.memberChipText, { fontSize: 10.5 }, active && { color: '#FFFFFF' }]}>
                                    {cand.name} ({cand.weightOrSize}) ₹{cand.price}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </ScrollView>
                        )}
                      </View>
                    );
                  })}

                  {parsedImport.unmatchedItems.length > 0 && (
                    <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#FDE68A' }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#92400E', marginBottom: 4 }}>
                        Unmatched Items ({parsedImport.unmatchedItems.length})
                      </Text>
                      {parsedImport.unmatchedItems.map((u) => (
                        <Text key={u.id} style={{ fontSize: 11, color: '#78350F', marginBottom: 2 }}>
                          • {u.rawLine} ({u.quantity} {u.unit}) — {u.reason}
                        </Text>
                      ))}
                    </View>
                  )}

                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                    <TouchableOpacity style={[styles.outlineBtn, { paddingVertical: 10 }]} onPress={handleConfirmSaveToList}>
                      <Text style={styles.outlineBtnText}>Confirm Save to List</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.solidBtn, { paddingVertical: 10 }]} onPress={handleConfirmImportToCart}>
                      <Text style={styles.solidBtnText}>Add Selected to Cart</Text>
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              );
            })()}
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F8FAFC' },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'ios' ? 10 : 12,
    paddingBottom: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    gap: 10,
  },
  backBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#F1F5F9', justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  membersBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  membersBtnText: { fontSize: 12, fontWeight: '800', color: '#059669' },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 10 },
  protoBanner: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 10, gap: 8 },
  protoText: { flex: 1, fontSize: 11, color: '#065F46', lineHeight: 16 },
  memberChip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0' },
  memberChipActive: { backgroundColor: '#059669', borderColor: '#059669' },
  memberChipText: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  rowSpread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  listTab: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0' },
  listTabActive: { backgroundColor: '#065F46', borderColor: '#065F46' },
  listTabText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  newListBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#059669', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, gap: 3 },
  newListBtnText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  summaryCard: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 14, borderWidth: 1, borderColor: '#E5E7EB', gap: 10 },
  summaryLbl: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  summaryVal: { fontSize: 17, fontWeight: '900', color: '#0F172A', marginTop: 2 },
  actionBtnRow: { flexDirection: 'row', gap: 8 },
  outlineBtn: { flex: 1, borderWidth: 1, borderColor: '#059669', backgroundColor: '#ECFDF5', paddingVertical: 8, paddingHorizontal: 10, borderRadius: 9, alignItems: 'center' },
  outlineBtnText: { fontSize: 11.5, fontWeight: '800', color: '#059669' },
  solidBtn: { flex: 1, backgroundColor: '#059669', paddingVertical: 8, paddingHorizontal: 10, borderRadius: 9, alignItems: 'center' },
  smallSolidBtn: { backgroundColor: '#059669', paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  solidBtnText: { fontSize: 11.5, fontWeight: '800', color: '#FFFFFF' },
  itemCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E5E7EB', gap: 10 },
  itemName: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  itemMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  qtyStepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#A7F3D0', backgroundColor: '#F0FDF4', borderRadius: 8, paddingHorizontal: 4, paddingVertical: 2, gap: 6 },
  qtyBtn: { padding: 2 },
  qtyVal: { fontSize: 12, fontWeight: '800', color: '#059669', minWidth: 14, textAlign: 'center' },
  emptyBox: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 24, alignItems: 'center', borderWidth: 1, borderColor: '#E5E7EB', gap: 8 },
  emptyTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center', lineHeight: 17 },
  primaryBtn: { backgroundColor: '#059669', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 999, marginTop: 4 },
  primaryBtnFull: { backgroundColor: '#059669', paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: Platform.OS === 'ios' ? 28 : 18 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  formInput: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingHorizontal: 12, height: 42, fontSize: 13, color: '#0F172A' },
  memberRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#F1F5F9', gap: 8 },
});
