import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PAYMENT_METHODS,
  cancelOrderItem,
  createOrder,
  estimateOrderTime,
  fetchMenu,
  fetchOrders,
  fetchTickets,
  formatPaymentSummary,
  formatRupiah,
  formatTableLabel,
  formatTime,
  markAllTicketsServed,
  markTicketServed,
  parseOrderText,
  updateOrderTabStatus,
} from '../api';
import { createRoomSocket } from '../socket';
import { useToast } from '../components/ToastProvider';
import { useConfirm } from '../components/ConfirmProvider';

const QUICK_TABLES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Takeaway'];
const PACKAGE_DRINKS = ['Es Teh Manis', 'Teh Manis', 'Es Teh Tawar', 'Teh Tawar'];

export default function OrderPage() {
  const { showToast } = useToast();
  const { confirm } = useConfirm();
  const [menu, setMenu] = useState([]);
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [menuError, setMenuError] = useState('');

  const [tableNumber, setTableNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Semua');
  const [cart, setCart] = useState({});
  const [itemNotes, setItemNotes] = useState({});
  const [openNoteIds, setOpenNoteIds] = useState({});

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const [estimateInfo, setEstimateInfo] = useState(null);
  const [estimating, setEstimating] = useState(false);
  const [aiOrderText, setAiOrderText] = useState('');
  const [parsingAi, setParsingAi] = useState(false);
  const [aiParseFeedback, setAiParseFeedback] = useState(null); // { type, message }

  const [readyKitchenTickets, setReadyKitchenTickets] = useState([]);
  const [socketConnected, setSocketConnected] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const knownReadyIdsRef = useRef(null);

  const [ordersTabList, setOrdersTabList] = useState([]);
  const [activeView, setActiveView] = useState('order'); // 'order' | 'tabs'
  const [tabFilter, setTabFilter] = useState('open'); // 'open' | 'closed'
  const [activeTabOrder, setActiveTabOrder] = useState(null); // jika sedang menambah ke Open Tab
  const [updatingTabId, setUpdatingTabId] = useState(null);
  const [cancellingItemId, setCancellingItemId] = useState(null);
  const [tabError, setTabError] = useState('');
  const [variantModalPkg, setVariantModalPkg] = useState(null); // { pkgItem, choices, selectedDrink }
  const [paymentModal, setPaymentModal] = useState(null); // { order, method, mixedAmounts, error }

  useEffect(() => {
    if (!mobileCartOpen && !variantModalPkg && !paymentModal) return;
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        setMobileCartOpen(false);
        setVariantModalPkg(null);
        setPaymentModal(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileCartOpen, variantModalPkg, paymentModal]);

  const loadReadyKitchenTickets = useCallback(async () => {
    try {
      const tickets = await fetchTickets();
      const ready = tickets.filter(
        (t) => t.status === 'Ready to Serve' && t.tab_status !== 'closed' && t.tab_status !== 'cancelled' && !t.served_at
      );
      if (knownReadyIdsRef.current === null) {
        knownReadyIdsRef.current = new Set(ready.map((t) => t.id));
      } else {
        const newlyReady = ready.filter((t) => !knownReadyIdsRef.current.has(t.id));
        if (newlyReady.length > 0) {
          newlyReady.forEach((t) => knownReadyIdsRef.current.add(t.id));
          const first = newlyReady[0];
          showToast({
            type: 'success',
            title: `Siap Antar (${first.station === 'kitchen' ? 'Kitchen' : 'Bar'})`,
            message: `${formatTableLabel(first.table_number)} - Tiket #${first.id} siap diantar.`,
            sound: true,
          });
        }
      }
      setReadyKitchenTickets(ready);
    } catch {
      // Abaikan sementara jika gagal muat notif awal
    }
  }, [showToast]);

  const loadOrderTabs = useCallback(async () => {
    try {
      const data = await fetchOrders();
      setOrdersTabList(data);
      setTabError('');
    } catch (err) {
      setTabError(err.message);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchMenu()
      .then((data) => {
        if (!active) return;
        setMenu(data);
        setMenuError('');
      })
      .catch((err) => {
        if (!active) return;
        setMenuError(err.message);
      })
      .finally(() => {
        if (active) setLoadingMenu(false);
      });

    loadReadyKitchenTickets();
    loadOrderTabs();

    const socket = createRoomSocket('waiter');
    socket.on('connect', () => setConnectedAndRefresh());
    socket.on('disconnect', () => setSocketConnected(false));

    function setConnectedAndRefresh() {
      setSocketConnected(true);
      loadReadyKitchenTickets();
      loadOrderTabs();
    }

    // Tampilkan notifikasi Ready to Serve dari Kitchen maupun Bar (selama belum served_at)
    socket.on('ticket:updated', (ticket) => {
      loadOrderTabs();
      if (ticket.served_at) {
        setReadyKitchenTickets((prev) => prev.filter((t) => t.id !== ticket.id));
        return;
      }
      if (ticket.status !== 'Ready to Serve') {
        return;
      }
      setReadyKitchenTickets((prev) => {
        const exists = prev.some((t) => t.id === ticket.id);
        if (!exists) {
          showToast({
            type: 'success',
            title: `Siap Antar (${ticket.station === 'kitchen' ? 'Kitchen' : 'Bar'})`,
            message: `${formatTableLabel(ticket.table_number)} - Tiket #${ticket.id} siap diantar.`,
            sound: true,
          });
        }
        if (exists) {
          return prev.map((t) => (t.id === ticket.id ? ticket : t));
        }
        return [ticket, ...prev];
      });
    });

    socket.on('order:new', () => loadOrderTabs());
    socket.on('order:updated', () => loadOrderTabs());
    socket.on('order:tab_updated', () => {
      loadOrderTabs();
      loadReadyKitchenTickets();
    });

    const interval = setInterval(() => {
      if (!socket.connected) {
        loadReadyKitchenTickets();
        loadOrderTabs();
      }
    }, 3000);

    return () => {
      active = false;
      clearInterval(interval);
      socket.disconnect();
    };
  }, [loadReadyKitchenTickets, loadOrderTabs]);

  const visibleReadyAlerts = readyKitchenTickets;

  async function dismissTicket(ticket) {
    setReadyKitchenTickets((prev) => prev.filter((t) => t.id !== ticket.id));
    try {
      await markTicketServed(ticket.id);
      loadOrderTabs();
    } catch (err) {
      showToast({ type: 'error', title: 'Gagal Memperbarui', message: err.message, sound: true });
      loadReadyKitchenTickets();
    }
  }

  async function dismissAllTickets() {
    setReadyKitchenTickets([]);
    try {
      await markAllTicketsServed();
      loadOrderTabs();
    } catch (err) {
      showToast({ type: 'error', title: 'Gagal Memperbarui', message: err.message, sound: true });
      loadReadyKitchenTickets();
    }
  }

  const categories = useMemo(() => {
    const unique = Array.from(new Set(menu.map((m) => m.category)));
    return ['Semua', ...unique];
  }, [menu]);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menu.filter((item) => {
      const matchCat = selectedCategory === 'Semua' || item.category === selectedCategory;
      const matchSearch = !q || item.name.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [menu, selectedCategory, search]);

  const cartItems = useMemo(() => {
    return Object.entries(cart)
      .filter(([, entry]) => entry && entry.quantity > 0)
      .map(([cartKey, entry]) => {
        const item = menu.find((m) => m.id === entry.menuItemId);
        if (!item) return null;
        const effectivePrice = item.discount_active ? Number(item.effective_price) : item.price;
        return {
          ...item,
          effectivePrice,
          cartKey,
          selectedMenuItemId: entry.selectedMenuItemId || null,
          selectedName: entry.selectedName || null,
          selectedDrink: entry.selectedDrink || null,
          displayName: [
            item.name,
            entry.selectedName ? `(${entry.selectedName})` : null,
            entry.selectedDrink ? `• ${entry.selectedDrink}` : null,
          ]
            .filter(Boolean)
            .join(' '),
          quantity: entry.quantity,
        };
      })
      .filter(Boolean);
  }, [cart, menu]);

  const totalOriginalPrice = useMemo(
    () => cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0),
    [cartItems]
  );

  const totalPrice = useMemo(
    () => cartItems.reduce((sum, item) => sum + item.effectivePrice * item.quantity, 0),
    [cartItems]
  );

  const totalPromoDiscount = Math.max(0, totalOriginalPrice - totalPrice);

  function getPackageChoices(pkgName) {
    if (pkgName === 'OBOX 2') {
      return menu.filter((m) =>
        ['Nasi Goreng Telur', 'Nasi Goreng Hijau', 'Nasi Goreng Ayam'].includes(m.name)
      );
    }
    if (pkgName === 'OBOX 3') {
      return menu.filter((m) => m.category === 'Camilan' && m.price === 15000);
    }
    return [];
  }

  function updateCartKeyQty(cartKey, menuItemId, delta, selectedItem = null, selectedDrink = null) {
    setCart((prev) => {
      const existing = prev[cartKey];
      const nextQty = Math.max(0, (existing?.quantity || 0) + delta);
      const next = { ...prev };
      if (nextQty === 0) {
        delete next[cartKey];
      } else {
        next[cartKey] = {
          menuItemId,
          selectedMenuItemId: selectedItem ? selectedItem.id : existing?.selectedMenuItemId || null,
          selectedName: selectedItem ? selectedItem.name : existing?.selectedName || null,
          selectedDrink: selectedDrink || existing?.selectedDrink || null,
          quantity: nextQty,
        };
      }
      return next;
    });
    setEstimateInfo(null);
  }

  function handleMenuPlus(item) {
    if (item.category === 'Menu Paket') {
      const choices = getPackageChoices(item.name);
      setVariantModalPkg({ pkgItem: item, choices, selectedDrink: 'Es Teh Manis' });
      return;
    }
    updateCartKeyQty(String(item.id), item.id, 1);
  }

  function handleMenuMinus(item) {
    const matchingKeys = Object.keys(cart).filter((k) => cart[k]?.menuItemId === item.id);
    if (matchingKeys.length === 0) return;
    const lastKey = matchingKeys[matchingKeys.length - 1];
    updateCartKeyQty(lastKey, item.id, -1);
  }

  function getMenuTotalQty(menuId) {
    return Object.values(cart).reduce(
      (sum, entry) => sum + (entry?.menuItemId === menuId ? entry.quantity : 0),
      0
    );
  }

  async function handleEstimate() {
    if (cartItems.length === 0) return;
    setEstimating(true);
    try {
      const res = await estimateOrderTime(
        cartItems.map((i) => ({ menu_item_id: i.id, name: i.name, quantity: i.quantity }))
      );
      setEstimateInfo(res);
    } catch {
      setEstimateInfo(null);
    } finally {
      setEstimating(false);
    }
  }

  async function handleParseAiOrder() {
    const trimmed = aiOrderText.trim();
    if (trimmed.length < 2) {
      setAiParseFeedback({ type: 'error', message: 'Ketik catatan pesanan terlebih dahulu (misal: Meja 5 pesan 2 nasi goreng telur 1 es teh).' });
      return;
    }

    setParsingAi(true);
    setAiParseFeedback(null);
    try {
      const res = await parseOrderText(trimmed);
      const parsedItems = Array.isArray(res.items) ? res.items : [];

      if (res.table_number && !activeTabOrder) {
        setTableNumber(String(res.table_number));
      }

      if (parsedItems.length === 0) {
        const unmatchedNote = res.unmatched_text?.length
          ? ` Tidak dikenali: ${res.unmatched_text.join(', ')}.`
          : '';
        setAiParseFeedback({
          type: 'error',
          message: `Tidak ada menu yang cocok ditemukan.${unmatchedNote}`,
        });
        return;
      }

      setCart((prev) => {
        const next = { ...prev };
        for (const it of parsedItems) {
          const key = String(it.menu_item_id);
          const existing = next[key];
          next[key] = {
            menuItemId: it.menu_item_id,
            selectedMenuItemId: existing?.selectedMenuItemId || null,
            selectedName: existing?.selectedName || null,
            selectedDrink: existing?.selectedDrink || null,
            quantity: (existing?.quantity || 0) + (Number(it.quantity) || 1),
          };
        }
        return next;
      });
      setEstimateInfo(null);

      const summary = parsedItems.map((it) => `${it.name} x${it.quantity}`).join(', ');
      const tableNote = res.table_number && !activeTabOrder ? `Meja ${res.table_number} • ` : '';
      const unmatchedNote = res.unmatched_text?.length
        ? ` | Belum cocok: ${res.unmatched_text.join(', ')}`
        : '';
      const msg = `${tableNote}Ditambahkan (${res.source === 'gemini' ? 'Gemini AI' : 'Parser'}): ${summary}${unmatchedNote}`;

      setAiParseFeedback({ type: 'success', message: msg });
      showToast({ type: 'success', title: 'Ekstrak Pesanan AI', message: msg });
      setAiOrderText('');
    } catch (err) {
      setAiParseFeedback({ type: 'error', message: err.message });
      showToast({ type: 'error', title: 'Gagal Ekstrak AI', message: err.message, sound: true });
    } finally {
      setParsingAi(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitError('');
    setSubmitSuccess('');

    if (!activeTabOrder && !tableNumber.trim()) {
      const msg = 'Nomor meja wajib diisi sebelum mengirim pesanan.';
      setSubmitError(msg);
      showToast({ type: 'error', title: 'Validasi Pesanan', message: msg, sound: true });
      return;
    }
    if (cartItems.length === 0) {
      const msg = 'Pilih minimal 1 menu terlebih dahulu.';
      setSubmitError(msg);
      showToast({ type: 'error', title: 'Keranjang Kosong', message: msg, sound: true });
      return;
    }

    setSubmitting(true);
    try {
      const result = await createOrder({
        order_id: activeTabOrder ? activeTabOrder.id : undefined,
        table_number: activeTabOrder ? activeTabOrder.table_number : tableNumber.trim(),
        customer_name: activeTabOrder ? activeTabOrder.customer_name : customerName.trim() || null,
        estimated_minutes: estimateInfo?.source === 'ai' ? estimateInfo.estimated_minutes : undefined,
        items: cartItems.map((i) => ({
          menu_item_id: i.id,
          selected_menu_item_id: i.selectedMenuItemId || undefined,
          selected_drink: i.selectedDrink || undefined,
          quantity: i.quantity,
          notes: itemNotes[i.cartKey]?.trim() || null,
        })),
      });

      const ticketSummary = (result.tickets || [])
        .map((t) => `${t.station === 'kitchen' ? 'Kitchen' : 'Bar'} #${t.id}`)
        .join(' & ');

      const successText = activeTabOrder
        ? `Tambahan item untuk ${formatTableLabel(result.table_number)} (Order #${result.daily_number || result.id}) terkirim (${ticketSummary}).`
        : `Pesanan baru ${formatTableLabel(result.table_number)} (Order #${result.daily_number || result.id}) terkirim (${ticketSummary}).`;

      setSubmitSuccess(successText);
      showToast({ type: 'success', title: 'Pesanan Terkirim', message: successText });
      setCart({});
      setItemNotes({});
      setOpenNoteIds({});
      setActiveTabOrder(null);
      setCustomerName('');
      setTableNumber('');
      setEstimateInfo(null);
      setMobileCartOpen(false);
      loadOrderTabs();
    } catch (err) {
      setSubmitError(err.message);
      showToast({ type: 'error', title: 'Gagal Mengirim Pesanan', message: err.message, sound: true });
    } finally {
      setSubmitting(false);
    }
  }

  function computeTabDiscount(subtotal, discountType, rawValue) {
    if (discountType === 'none') {
      return { discountAmount: 0, finalTotal: subtotal, error: '' };
    }
    const val = parseInt(String(rawValue || '').replace(/\D/g, ''), 10) || 0;
    if (val <= 0) {
      return {
        discountAmount: 0,
        finalTotal: subtotal,
        error: 'Masukkan nominal/persen diskon lebih dari 0, atau pilih Tanpa Diskon.',
      };
    }
    if (discountType === 'percent') {
      if (val > 100) {
        return {
          discountAmount: subtotal,
          finalTotal: 0,
          error: 'Diskon persen maksimal 100%.',
        };
      }
      const discountAmount = Math.round((subtotal * val) / 100);
      return { discountAmount, finalTotal: Math.max(0, subtotal - discountAmount), error: '' };
    }
    const discountAmount = Math.min(subtotal, val);
    return { discountAmount, finalTotal: Math.max(0, subtotal - discountAmount), error: '' };
  }

  function openPaymentModal(order) {
    setPaymentModal({
      order,
      method: 'qris',
      discountType: 'none',
      discountValue: '',
      mixedAmounts: { qris: '', debit: '', cash: '', gopay: '', shopeepay: '' },
      error: '',
    });
  }

  async function handleConfirmPayment(e) {
    e.preventDefault();
    if (!paymentModal) return;
    const { order, method, discountType, discountValue, mixedAmounts } = paymentModal;
    const subtotal = Number(order.subtotal ?? order.total_price ?? 0);
    const { finalTotal, error: discountErr } = computeTabDiscount(subtotal, discountType, discountValue);

    if (discountErr) {
      setPaymentModal((prev) => ({ ...prev, error: discountErr }));
      return;
    }

    const parsedDiscVal =
      discountType === 'none' ? 0 : parseInt(String(discountValue || '').replace(/\D/g, ''), 10) || 0;

    let paymentPayload = {
      payment_method: method,
      discount_type: discountType,
      discount_value: parsedDiscVal,
    };

    if (method === 'mixed') {
      const breakdown = PAYMENT_METHODS.map((m) => ({
        method: m.key,
        amount: parseInt(String(mixedAmounts[m.key] || '').replace(/\D/g, ''), 10) || 0,
      })).filter((entry) => entry.amount > 0);

      if (breakdown.length < 2) {
        setPaymentModal((prev) => ({
          ...prev,
          error: 'Isi minimal 2 metode pembayaran untuk pembayaran Mixed.',
        }));
        return;
      }

      const sum = breakdown.reduce((acc, item) => acc + item.amount, 0);
      if (sum !== finalTotal) {
        setPaymentModal((prev) => ({
          ...prev,
          error: `Total rincian (${formatRupiah(sum)}) harus sama dengan total akhir (${formatRupiah(finalTotal)}).`,
        }));
        return;
      }
      paymentPayload = {
        ...paymentPayload,
        payment_method: 'mixed',
        payment_breakdown: breakdown,
      };
    }

    const ok = await handleToggleTab(order, 'closed', paymentPayload);
    if (ok) {
      setPaymentModal(null);
    }
  }

  async function handleToggleTab(order, nextTabStatus, paymentPayload = null) {
    if (nextTabStatus === 'cancelled') {
      const ok = await confirm({
        title: 'Batalkan Seluruh Pesanan?',
        message: `Seluruh pesanan pada ${formatTableLabel(order.table_number)} (Order #${order.daily_number || order.id}) akan dibatalkan.`,
        confirmLabel: 'Ya, Batalkan Tab',
        tone: 'danger',
      });
      if (!ok) return false;
    }
    setUpdatingTabId(order.id);
    setTabError('');
    try {
      const updated = await updateOrderTabStatus(order.id, nextTabStatus, paymentPayload);
      if (activeTabOrder?.id === order.id && nextTabStatus !== 'open') {
        setActiveTabOrder(null);
      }
      const payText = formatPaymentSummary(updated);
      const msg =
        nextTabStatus === 'cancelled'
          ? `Pesanan ${formatTableLabel(order.table_number)} dibatalkan.`
          : nextTabStatus === 'closed'
          ? `Tab ${formatTableLabel(order.table_number)} ditutup (Lunas${payText ? ` • ${payText}` : ''}).`
          : `Tab ${formatTableLabel(order.table_number)} dibuka kembali.`;
      showToast({ type: nextTabStatus === 'cancelled' ? 'info' : 'success', title: 'Status Tab Diperbarui', message: msg });
      await loadOrderTabs();
      await loadReadyKitchenTickets();
      return true;
    } catch (err) {
      setTabError(err.message);
      if (paymentModal?.order?.id === order.id) {
        setPaymentModal((prev) => (prev ? { ...prev, error: err.message } : null));
      }
      showToast({ type: 'error', title: 'Gagal Mengubah Tab', message: err.message, sound: true });
      return false;
    } finally {
      setUpdatingTabId(null);
    }
  }

  async function handleCancelItem(order, item) {
    const cancelQty = 1;
    const promptText =
      item.quantity > 1
        ? `Batalkan 1 porsi "${item.name}" dari ${formatTableLabel(order.table_number)} (sisa menjadi ${item.quantity - 1})?`
        : `Batalkan item "${item.name}" dari ${formatTableLabel(order.table_number)}?`;
    const ok = await confirm({
      title: 'Batalkan Item Pesanan?',
      message: promptText,
      confirmLabel: item.quantity > 1 ? 'Ya, Kurangi 1' : 'Ya, Batalkan Item',
      tone: 'warning',
    });
    if (!ok) {
      return;
    }

    setCancellingItemId(item.id);
    setTabError('');
    try {
      const res = await cancelOrderItem(order.id, item.id, cancelQty);
      const msg = res.order_cancelled
        ? `"${item.name}" dibatalkan. Semua item kosong sehingga Tab ${formatTableLabel(order.table_number)} ikut dibatalkan.`
        : res.deleted_item
        ? `Item "${item.name}" pada ${formatTableLabel(order.table_number)} dibatalkan.`
        : `1x "${item.name}" dibatalkan (sisa ${res.remaining_quantity}x).`;
      showToast({ type: 'info', title: 'Item Dibatalkan', message: msg });
      if (res.order_cancelled && activeTabOrder?.id === order.id) {
        setActiveTabOrder(null);
      }
      await loadOrderTabs();
      await loadReadyKitchenTickets();
    } catch (err) {
      setTabError(err.message);
      showToast({ type: 'error', title: 'Gagal Membatalkan Item', message: err.message, sound: true });
    } finally {
      setCancellingItemId(null);
    }
  }

  const filteredTabs = useMemo(
    () => ordersTabList.filter((o) => o.tab_status === tabFilter),
    [ordersTabList, tabFilter]
  );

  return (
    <div className="container has-mobile-bar">
      <div className="page-header">
        <div>
          <h1 style={{ margin: 0, fontSize: '1.35rem' }}>Kasir &amp; Waiter: Input Pesanan</h1>
          <div className="hide-on-mobile" style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
            Pesanan makanan otomatis ke Kitchen, minuman dan roti bakar ke Bar.
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <div className="table-chips" style={{ marginBottom: 0 }}>
            <button
              type="button"
              className={`chip ${activeView === 'order' ? 'selected' : ''}`}
              onClick={() => setActiveView('order')}
            >
              Input Pesanan
            </button>
            <button
              type="button"
              className={`chip ${activeView === 'tabs' ? 'selected' : ''}`}
              onClick={() => {
                setActiveView('tabs');
                loadOrderTabs();
              }}
            >
              Open &amp; Closed Tab ({ordersTabList.filter((o) => o.tab_status === 'open').length})
            </button>
          </div>
          <span className={`conn-pill ${socketConnected ? 'online' : 'offline'}`}>
            {socketConnected ? 'Real-time Aktif' : 'Mode Polling'}
          </span>
        </div>
      </div>

      {/* Panel Khusus Pesanan Siap Antar (Kitchen & Bar) */}
      <section className="ready-panel">
        <div className="ready-panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span className="ready-dot" />
            <strong>Siap Antar (Kitchen &amp; Bar)</strong>
            <span className="badge badge-Ready">{visibleReadyAlerts.length}</span>
          </div>
          {visibleReadyAlerts.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: '0.25rem 0.65rem', fontSize: '0.78rem' }}
              onClick={dismissAllTickets}
            >
              Tandai Semua Diantar
            </button>
          )}
        </div>

        {visibleReadyAlerts.length === 0 ? (
          <div style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>
            Belum ada pesanan dari Kitchen atau Bar yang berstatus Ready to Serve.
          </div>
        ) : (
          <div className="ready-list">
            {visibleReadyAlerts.map((ticket) => (
              <div key={ticket.id} className="ready-item">
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <span className={`badge ${ticket.station === 'kitchen' ? 'badge-kitchen' : 'badge-bar'}`}>
                      {ticket.station === 'kitchen' ? 'Kitchen' : 'Bar'}
                    </span>
                    <span>
                      {formatTableLabel(ticket.table_number)}
                      {ticket.customer_name ? ` (${ticket.customer_name})` : ''}
                    </span>
                    <span className="mono-num" style={{ fontWeight: 400, color: 'var(--muted)', fontSize: '0.8rem' }}>
                      Tiket #{ticket.id} &bull; {formatTime(ticket.created_at)}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.85rem', color: '#065f46', marginTop: '0.15rem' }}>
                    {(ticket.items || []).map((i) => `${i.name} x${i.quantity}`).join(', ')}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-ready"
                  style={{ padding: '0.35rem 0.75rem', fontSize: '0.82rem', whiteSpace: 'nowrap' }}
                  onClick={() => dismissTicket(ticket)}
                >
                  Sudah Diantar
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {activeView === 'order' && (
        <div className="grid-order">
        {/* Kiri: Daftar Menu */}
        <div className="card menu-panel">
          {/* Input Cepat AI (Gemini / Parser) */}
          <div
            style={{
              background: '#fff7ed',
              border: '1px solid #fed7aa',
              borderRadius: '10px',
              padding: '0.65rem 0.75rem',
              marginBottom: '0.75rem',
            }}
          >
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--primary-ink)', marginBottom: '0.35rem' }}>
              Input Cepat AI (Teks Bebas)
            </div>
            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
              <input
                type="text"
                className="input"
                style={{ flex: 1, minWidth: '180px', background: '#ffffff' }}
                placeholder="Contoh: Meja 5 pesan 2 nasi goreng telur sama 1 es teh"
                value={aiOrderText}
                onChange={(e) => setAiOrderText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleParseAiOrder();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-primary btn-compact"
                disabled={parsingAi || aiOrderText.trim().length < 2}
                onClick={handleParseAiOrder}
              >
                {parsingAi ? 'Memproses...' : 'Ekstrak AI'}
              </button>
            </div>
            {aiParseFeedback && (
              <div
                style={{
                  marginTop: '0.4rem',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  color: aiParseFeedback.type === 'error' ? '#b91c1c' : '#065f46',
                }}
              >
                {aiParseFeedback.message}
              </div>
            )}
          </div>

          <label htmlFor="menu-search" className="sr-only">
            Cari menu
          </label>
          <input
            id="menu-search"
            type="text"
            className="input"
            placeholder="Cari menu (contoh: Nasi Goreng, Roti Bakar, Kopi)..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ marginBottom: '0.75rem' }}
          />

          <div className="table-chips category-scroll">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`chip ${selectedCategory === cat ? 'selected' : ''}`}
                onClick={() => setSelectedCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          {menuError && <div className="alert alert-error">{menuError}</div>}

          {loadingMenu ? (
            <p style={{ color: 'var(--muted)' }}>Memuat daftar menu...</p>
          ) : (
            <div className="menu-grid-scroll">
              <div className="menu-grid">
              {filteredMenu.map((item) => {
                const qty = getMenuTotalQty(item.id);
                return (
                  <div
                    key={item.id}
                    className="menu-card"
                    style={{
                      borderColor: qty > 0 ? 'var(--primary)' : 'var(--border)',
                      background: qty > 0 ? '#fffaf5' : 'var(--surface)',
                    }}
                  >
                    <div>
                      {item.image_url ? (
                        <img
                          src={item.image_url}
                          alt={item.name}
                          width="320"
                          height="200"
                          className="menu-thumb"
                        />
                      ) : (
                        <div className="menu-thumb-placeholder" aria-hidden="true">
                          <img
                            src="/logo-orangebox.png"
                            alt=""
                            width="76"
                            height="60"
                            className="menu-placeholder-logo"
                          />
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.25rem' }}>
                        <span className={`badge ${item.station === 'kitchen' ? 'badge-kitchen' : 'badge-bar'}`}>
                          {item.station === 'kitchen' ? 'Kitchen' : 'Bar'}
                        </span>
                        <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>{item.category}</span>
                      </div>
                      <div style={{ fontWeight: 700, marginTop: '0.35rem', fontSize: '0.94rem' }}>{item.name}</div>
                      {item.discount_active ? (
                        <div style={{ marginTop: '0.15rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '0.78rem', color: 'var(--muted)', textDecoration: 'line-through' }}>
                              {formatRupiah(item.price)}
                            </span>
                            <span style={{ fontSize: '0.9rem', color: '#dc2626', fontWeight: 800 }}>
                              {formatRupiah(item.effective_price)}
                            </span>
                          </div>
                          <div style={{ marginTop: '0.2rem' }}>
                            <span className="badge badge-Cancelled" style={{ fontSize: '0.68rem', padding: '0.12rem 0.4rem' }}>
                              {item.promo_name || 'Promo'} ({item.discount_type === 'percent' ? `-${item.discount_value}%` : `-${formatRupiah(item.discount_value)}`})
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div style={{ fontSize: '0.88rem', color: 'var(--primary-ink)', fontWeight: 700, marginTop: '0.15rem' }}>
                          {formatRupiah(item.price)}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '0.5rem' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-compact"
                        aria-label={`Kurangi ${item.name}`}
                        onClick={() => handleMenuMinus(item)}
                        disabled={qty === 0}
                      >
                        -
                      </button>
                      <span className="mono-num" style={{ fontWeight: 700, minWidth: '1.5rem', textAlign: 'center' }}>{qty}</span>
                      <button
                        type="button"
                        className="btn btn-primary btn-compact"
                        aria-label={`Tambah ${item.name}`}
                        onClick={() => handleMenuPlus(item)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          )}
        </div>

        {/* Kanan: Form Meja & Keranjang (Floating Drawer di HP, Sticky di Desktop) */}
        <div
          className={`order-cart-desktop order-cart-sticky ${mobileCartOpen ? 'mobile-open' : ''}`}
          onClick={() => mobileCartOpen && setMobileCartOpen(false)}
        >
          <form
            className="card order-cart-card"
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Detail Pesanan</h2>
              <button
                type="button"
                className="btn btn-secondary btn-compact mobile-drawer-close"
                onClick={() => setMobileCartOpen(false)}
              >
                Tutup
              </button>
            </div>

          {submitError && <div className="alert alert-error">{submitError}</div>}
          {submitSuccess && <div className="alert alert-success">{submitSuccess}</div>}

          {activeTabOrder && (
            <div className="alert alert-info" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <span>
                Menambah ke Open Tab: <strong>{formatTableLabel(activeTabOrder.table_number)}</strong> (Order #{activeTabOrder.daily_number || activeTabOrder.id})
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => setActiveTabOrder(null)}
              >
                Batal
              </button>
            </div>
          )}

          {!activeTabOrder && (
            <>
              <label
                htmlFor="order-table-number"
                style={{ display: 'block', fontWeight: 600, fontSize: '0.88rem', marginBottom: '0.35rem' }}
              >
                Nomor Meja *
              </label>
              <div className="table-chips">
                {QUICK_TABLES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`chip ${tableNumber === t ? 'selected' : ''}`}
                    onClick={() => setTableNumber(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <input
                id="order-table-number"
                type="text"
                className="input"
                placeholder="Atau ketik nomor meja (misal: VIP-1)"
                value={tableNumber}
                onChange={(e) => setTableNumber(e.target.value)}
                style={{ marginBottom: '0.85rem' }}
              />

              <label
                htmlFor="order-customer-name"
                style={{ display: 'block', fontWeight: 600, fontSize: '0.88rem', marginBottom: '0.35rem' }}
              >
                Nama Pelanggan (Opsional)
              </label>
              <input
                id="order-customer-name"
                type="text"
                className="input"
                placeholder="Contoh: Budi"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                style={{ marginBottom: '1rem' }}
              />
            </>
          )}

          <h3 style={{ fontSize: '0.95rem', margin: '0 0 0.5rem 0' }}>
            Keranjang ({cartItems.length} item)
          </h3>

          {cartItems.length === 0 ? (
            <p style={{ color: 'var(--muted)', fontSize: '0.86rem', margin: '0 0 1rem 0' }}>
              Belum ada item dipilih. Klik + pada daftar menu.
            </p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 1rem 0', maxHeight: '260px', overflowY: 'auto' }}>
              {cartItems.map((item) => {
                const noteVal = itemNotes[item.cartKey] || '';
                const isNoteOpen = Boolean(openNoteIds[item.cartKey] || noteVal);
                return (
                  <li
                    key={item.cartKey}
                    style={{
                      padding: '0.5rem 0',
                      borderBottom: '1px solid var(--border)',
                      fontSize: '0.88rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{item.displayName}</div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                          {item.quantity} x{' '}
                          {item.discount_active ? (
                            <>
                              <span style={{ textDecoration: 'line-through' }}>{formatRupiah(item.price)}</span>{' '}
                              <strong style={{ color: '#dc2626' }}>{formatRupiah(item.effectivePrice)}</strong>
                            </>
                          ) : (
                            formatRupiah(item.price)
                          )}{' '}
                          &bull; {item.category === 'Menu Paket' ? 'Kitchen + Bar' : item.station === 'kitchen' ? 'Kitchen' : 'Bar'}
                        </div>
                        {item.discount_active && (
                          <div style={{ fontSize: '0.74rem', color: '#dc2626', fontWeight: 600, marginTop: '0.12rem' }}>
                            Potongan {item.promo_name || 'Promo'}: -{formatRupiah((item.price - item.effectivePrice) * item.quantity)}
                          </div>
                        )}
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        {item.discount_active && (
                          <div style={{ fontSize: '0.74rem', color: 'var(--muted)', textDecoration: 'line-through' }}>
                            {formatRupiah(item.price * item.quantity)}
                          </div>
                        )}
                        <strong style={{ color: item.discount_active ? '#dc2626' : 'inherit' }}>
                          {formatRupiah(item.effectivePrice * item.quantity)}
                        </strong>
                        <div style={{ display: 'flex', gap: '0.25rem', justifyContent: 'flex-end', marginTop: '0.2rem' }}>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '0.15rem 0.45rem', fontSize: '0.72rem', minHeight: '28px' }}
                            onClick={() => updateCartKeyQty(item.cartKey, item.id, -1)}
                          >
                            -
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '0.15rem 0.45rem', fontSize: '0.72rem', minHeight: '28px' }}
                            onClick={() =>
                              setOpenNoteIds((prev) => ({ ...prev, [item.cartKey]: !isNoteOpen }))
                            }
                          >
                            {isNoteOpen ? 'Tutup' : '+ Catatan'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {isNoteOpen && (
                      <>
                        <label htmlFor={`note-${item.cartKey}`} className="sr-only">
                          Catatan untuk {item.displayName}
                        </label>
                        <input
                          id={`note-${item.cartKey}`}
                          type="text"
                          className="input"
                          placeholder="Catatan (misal: sambal pisah, tidak pedas)..."
                          value={noteVal}
                          maxLength={250}
                          onChange={(e) =>
                            setItemNotes((prev) => ({ ...prev, [item.cartKey]: e.target.value }))
                          }
                          style={{ marginTop: '0.4rem', fontSize: '0.82rem', minHeight: '36px', padding: '0.35rem 0.55rem' }}
                        />
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {totalPromoDiscount > 0 && (
            <div style={{ fontSize: '0.84rem', marginBottom: '0.45rem', paddingBottom: '0.45rem', borderBottom: '1px dashed var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--muted)' }}>
                <span>Subtotal Harga Asli</span>
                <span className="mono-num">{formatRupiah(totalOriginalPrice)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#dc2626', fontWeight: 700 }}>
                <span>Potongan Promo Item</span>
                <span className="mono-num">-{formatRupiah(totalPromoDiscount)}</span>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: '1.05rem', marginBottom: '0.75rem' }}>
            <span>Total</span>
            <span>{formatRupiah(totalPrice)}</span>
          </div>

          {estimateInfo !== null && (
            <div className="alert alert-info" style={{ marginBottom: '0.75rem', padding: '0.55rem 0.75rem', fontSize: '0.84rem' }}>
              {estimateInfo.source === 'ai' ? (
                <>
                  <div>
                    Estimasi AI: <strong>~{estimateInfo.estimated_minutes} menit</strong>
                    {estimateInfo.estimated_range
                      ? ` (${estimateInfo.estimated_range.min}–${estimateInfo.estimated_range.max} mnt)`
                      : ''}
                  </div>
                  <div style={{ fontSize: '0.75rem', opacity: 0.85, marginTop: '0.15rem' }}>
                    Model: {estimateInfo.model_used} &bull; Antrean aktif: {estimateInfo.current_queue} tiket
                  </div>
                </>
              ) : (
                <>
                  Estimasi cadangan: <strong>~{estimateInfo.estimated_minutes} menit</strong>
                  <div style={{ fontSize: '0.74rem', opacity: 0.85, marginTop: '0.1rem' }}>
                    (Layanan AI belum aktif di server)
                  </div>
                </>
              )}
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={cartItems.length === 0 || estimating}
              onClick={handleEstimate}
            >
              {estimating ? 'Hitung...' : 'Estimasi'}
            </button>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={submitting}
            >
              {submitting ? 'Mengirim...' : 'Kirim Pesanan'}
            </button>
          </div>
          </form>
        </div>
      </div>
      )}

      {/* Tampilan Daftar Open Tab & Closed Tab */}
      {activeView === 'tabs' && (
      <section style={{ marginTop: '0.5rem' }}>
        <div className="page-header">
          <div>
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Kelola Tab Pelanggan (Open / Closed Tab)</h2>
            <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
              Open Tab bisa ditambah pesanan kapan saja. Tutup Tab saat sudah bayar agar masuk ke rekap penjualan.
            </div>
          </div>
          <div className="table-chips category-scroll" style={{ marginBottom: 0 }}>
            <button
              type="button"
              className={`chip ${tabFilter === 'open' ? 'selected' : ''}`}
              onClick={() => setTabFilter('open')}
            >
              Open Tab ({ordersTabList.filter((o) => o.tab_status === 'open').length})
            </button>
            <button
              type="button"
              className={`chip ${tabFilter === 'closed' ? 'selected' : ''}`}
              onClick={() => setTabFilter('closed')}
            >
              Closed Tab Hari Ini ({ordersTabList.filter((o) => o.tab_status === 'closed').length})
            </button>
            <button
              type="button"
              className={`chip ${tabFilter === 'cancelled' ? 'selected' : ''}`}
              onClick={() => setTabFilter('cancelled')}
            >
              Dibatalkan Hari Ini ({ordersTabList.filter((o) => o.tab_status === 'cancelled').length})
            </button>
          </div>
        </div>

        {tabError && <div className="alert alert-error">{tabError}</div>}

        {filteredTabs.length === 0 ? (
          <div className="card" style={{ color: 'var(--muted)', textAlign: 'center', padding: '1.5rem' }}>
            {tabFilter === 'open'
              ? 'Belum ada Open Tab yang sedang berjalan.'
              : tabFilter === 'closed'
              ? 'Belum ada Closed Tab hari ini.'
              : 'Belum ada pesanan yang dibatalkan hari ini.'}
          </div>
        ) : (
          <div className="grid-tickets">
            {filteredTabs.map((order) => (
              <div key={order.id} className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.75rem' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.3rem' }}>
                    <strong style={{ fontSize: '1.05rem' }}>{formatTableLabel(order.table_number)}</strong>
                    <span
                      className={`badge ${
                        order.tab_status === 'open'
                          ? 'badge-Cooking'
                          : order.tab_status === 'closed'
                          ? 'badge-Ready'
                          : 'badge-Cancelled'
                      }`}
                    >
                      {order.tab_status === 'open'
                        ? 'Open Tab'
                        : order.tab_status === 'closed'
                        ? 'Closed (Lunas)'
                        : 'Dibatalkan'}
                    </span>
                  </div>
                  <div className="mono-num" style={{ fontSize: '0.8rem', color: 'var(--muted)', marginBottom: '0.5rem' }}>
                    Order #{order.daily_number || order.id} &bull; {order.customer_name || 'Tanpa Nama'} &bull; {formatTime(order.created_at)}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.6rem' }}>
                    {(order.tickets || []).map((t) => (
                      <div key={t.id} style={{ fontSize: '0.84rem', borderTop: '1px solid var(--border)', paddingTop: '0.35rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
                          <span className={`badge ${t.station === 'kitchen' ? 'badge-kitchen' : 'badge-bar'}`}>
                            {t.station === 'kitchen' ? 'Kitchen' : 'Bar'} #{t.id}
                          </span>
                          <span
                            className={`badge ${
                              t.served_at
                                ? 'badge-Ready'
                                : t.status === 'Pending'
                                ? 'badge-Pending'
                                : t.status === 'Cooking'
                                ? 'badge-Cooking'
                                : 'badge-Ready'
                            }`}
                          >
                            {t.served_at ? 'Sudah Diantar' : t.status}
                          </span>
                        </div>
                        <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.28rem' }}>
                          {(t.items || []).map((it) => (
                            <li key={it.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                              <span>
                                {it.name} x{it.quantity}
                                {it.original_price && it.original_price > it.price && (
                                  <span style={{ display: 'block', fontSize: '0.75rem', color: '#dc2626', fontWeight: 600 }}>
                                    {it.promo_name || 'Promo'}:{' '}
                                    <span style={{ textDecoration: 'line-through', color: 'var(--muted)', fontWeight: 400 }}>
                                      {formatRupiah(it.original_price)}
                                    </span>{' '}
                                    &rarr; {formatRupiah(it.price)} (hemat {formatRupiah((it.original_price - it.price) * it.quantity)})
                                  </span>
                                )}
                                {it.notes && (
                                  <span style={{ display: 'block', fontSize: '0.76rem', color: 'var(--muted)' }}>
                                    Catatan: {it.notes}
                                  </span>
                                )}
                              </span>
                              {order.tab_status === 'open' && (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-compact"
                                  style={{ padding: '0.18rem 0.45rem', fontSize: '0.74rem', minHeight: 'unset' }}
                                  disabled={cancellingItemId === it.id || updatingTabId === order.id}
                                  onClick={() => handleCancelItem(order, it)}
                                  title={it.quantity > 1 ? 'Kurangi / batalkan 1 porsi' : 'Batalkan item ini'}
                                >
                                  {cancellingItemId === it.id ? '...' : it.quantity > 1 ? 'Batal 1' : 'Batal'}
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  {order.discount_amount > 0 && (
                    <div style={{ fontSize: '0.82rem', color: 'var(--muted)', borderTop: '1px solid var(--border)', paddingTop: '0.45rem', marginBottom: '0.25rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>Subtotal</span>
                        <span className="mono-num">{formatRupiah(order.subtotal ?? order.total_price + order.discount_amount)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: '#dc2626', fontWeight: 600 }}>
                        <span>
                          Diskon ({order.discount_type === 'percent' ? `${order.discount_value}%` : 'Nominal'})
                        </span>
                        <span className="mono-num">-{formatRupiah(order.discount_amount)}</span>
                      </div>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, marginBottom: order.payment_method ? '0.35rem' : '0.65rem', borderTop: order.discount_amount > 0 ? 'none' : '1px solid var(--border)', paddingTop: order.discount_amount > 0 ? 0 : '0.5rem' }}>
                    <span>Total Tagihan</span>
                    <span className="mono-num">{formatRupiah(order.total_price)}</span>
                  </div>

                  {order.payment_method && (
                    <div style={{ fontSize: '0.82rem', color: '#065f46', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '6px', padding: '0.35rem 0.55rem', marginBottom: '0.65rem' }}>
                      Pembayaran: <strong>{formatPaymentSummary(order)}</strong>
                    </div>
                  )}

                  {order.tab_status === 'open' ? (
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ flex: 1 }}
                        onClick={() => {
                          setActiveTabOrder(order);
                          setActiveView('order');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      >
                        + Tambah
                      </button>
                      <button
                        type="button"
                        className="btn btn-ready"
                        disabled={updatingTabId === order.id}
                        onClick={() => openPaymentModal(order)}
                      >
                        {updatingTabId === order.id ? '...' : 'Tutup Tab'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={updatingTabId === order.id}
                        onClick={() => handleToggleTab(order, 'cancelled')}
                      >
                        Batalkan
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ width: '100%' }}
                      disabled={updatingTabId === order.id}
                      onClick={() => handleToggleTab(order, 'open')}
                    >
                      {updatingTabId === order.id ? 'Membuka...' : order.tab_status === 'cancelled' ? 'Pulihkan (Open Tab)' : 'Buka Lagi (Open Tab)'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      )}

      {/* Floating Bottom Bar khusus HP/Tablet (<= 900px) */}
      {activeView === 'order' && (
      <div className="mobile-cart-bar">
        <div>
          <div className="mono-num" style={{ fontWeight: 800, fontSize: '0.98rem' }}>
            {cartItems.length} item &bull; {formatRupiah(totalPrice)}
          </div>
          <div style={{ fontSize: '0.76rem', color: '#cbd5e1' }}>
            {activeTabOrder
              ? `Open Tab: ${formatTableLabel(activeTabOrder.table_number)}`
              : tableNumber
              ? formatTableLabel(tableNumber)
              : 'Meja belum dipilih'}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setMobileCartOpen(true)}
        >
          Detail Pesanan
        </button>
      </div>
      )}
      {/* Modal Pilihan Varian & Minuman untuk Menu Paket */}
      {variantModalPkg && (
        <div
          className="modal-backdrop"
          onClick={() => setVariantModalPkg(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="variant-modal-title"
        >
          <div className="modal-box card-elevated" onClick={(e) => e.stopPropagation()}>
            <h2 id="variant-modal-title" style={{ marginTop: 0, fontSize: '1.15rem' }}>
              Pilih Opsi {variantModalPkg.pkgItem.name}
            </h2>

            <div style={{ marginBottom: '1rem' }}>
              <div style={{ fontWeight: 700, fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                1. Pilih Minuman Teh:
              </div>
              <div className="table-chips" style={{ marginBottom: 0 }}>
                {PACKAGE_DRINKS.map((drink) => (
                  <button
                    key={drink}
                    type="button"
                    className={`chip ${variantModalPkg.selectedDrink === drink ? 'selected' : ''}`}
                    onClick={() =>
                      setVariantModalPkg((prev) => ({ ...prev, selectedDrink: drink }))
                    }
                  >
                    {drink}
                  </button>
                ))}
              </div>
            </div>

            {variantModalPkg.choices.length > 0 ? (
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                  2. {variantModalPkg.pkgItem.name === 'OBOX 3'
                    ? 'Pilih Camilan Rp 15.000:'
                    : 'Pilih Varian Nasi Goreng:'}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '0.5rem' }}>
                  {variantModalPkg.choices.map((choice) => (
                    <button
                      key={choice.id}
                      type="button"
                      className="btn btn-secondary"
                      style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                      onClick={() => {
                        const drink = variantModalPkg.selectedDrink;
                        const key = `${variantModalPkg.pkgItem.id}:${choice.id}:${drink}`;
                        updateCartKeyQty(key, variantModalPkg.pkgItem.id, 1, choice, drink);
                        setVariantModalPkg(null);
                      }}
                    >
                      {choice.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                onClick={() => {
                  const drink = variantModalPkg.selectedDrink;
                  const key = `${variantModalPkg.pkgItem.id}:fixed:${drink}`;
                  updateCartKeyQty(key, variantModalPkg.pkgItem.id, 1, null, drink);
                  setVariantModalPkg(null);
                }}
              >
                Tambahkan {variantModalPkg.pkgItem.name} ({variantModalPkg.selectedDrink})
              </button>
            )}

            <div style={{ textAlign: 'right', marginTop: '1rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setVariantModalPkg(null)}
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal Pilih Metode Pembayaran (Tutup Tab) */}
      {paymentModal && (() => {
        const order = paymentModal.order;
        const subtotal = Number(order.subtotal ?? order.total_price ?? 0);
        const { discountAmount, finalTotal } = computeTabDiscount(
          subtotal,
          paymentModal.discountType,
          paymentModal.discountValue
        );
        const parsedAmounts = PAYMENT_METHODS.map((m) => ({
          ...m,
          amount: parseInt(String(paymentModal.mixedAmounts[m.key] || '').replace(/\D/g, ''), 10) || 0,
        }));
        const mixedTotal = parsedAmounts.reduce((acc, item) => acc + item.amount, 0);
        const mixedDiff = finalTotal - mixedTotal;
        const filledCount = parsedAmounts.filter((item) => item.amount > 0).length;
        const isMixedReady = paymentModal.method !== 'mixed' || (filledCount >= 2 && mixedDiff === 0);

        return (
          <div
            className="modal-backdrop"
            onClick={() => !updatingTabId && setPaymentModal(null)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-modal-title"
          >
            <form
              className="modal-box card-elevated"
              onSubmit={handleConfirmPayment}
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="payment-modal-title" style={{ margin: '0 0 0.25rem 0', fontSize: '1.15rem' }}>
                Pilih Metode Pembayaran
              </h2>
              <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginBottom: '0.85rem' }}>
                {formatTableLabel(order.table_number)} &bull; Order #{order.daily_number || order.id}
                {order.customer_name ? ` • ${order.customer_name}` : ''}
              </div>

              <div style={{ fontWeight: 700, fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                Diskon Tutup Tab (Opsional - pilih salah satu):
              </div>
              <div className="table-chips" style={{ marginBottom: paymentModal.discountType === 'none' ? '0.85rem' : '0.5rem' }}>
                {[
                  { key: 'none', label: 'Tanpa Diskon' },
                  { key: 'percent', label: 'Diskon (%)' },
                  { key: 'nominal', label: 'Diskon (Rp)' },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`chip ${paymentModal.discountType === opt.key ? 'selected' : ''}`}
                    onClick={() =>
                      setPaymentModal((prev) => ({
                        ...prev,
                        discountType: opt.key,
                        discountValue: opt.key === 'none' ? '' : prev.discountValue,
                        error: '',
                      }))
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {paymentModal.discountType !== 'none' && (
                <div style={{ marginBottom: '0.85rem' }}>
                  <label htmlFor="tab-discount-input" className="sr-only">
                    Nilai diskon
                  </label>
                  <input
                    id="tab-discount-input"
                    type="number"
                    min="1"
                    max={paymentModal.discountType === 'percent' ? 100 : undefined}
                    className="input mono-num"
                    placeholder={
                      paymentModal.discountType === 'percent'
                        ? 'Masukkan persen diskon (contoh: 10)'
                        : 'Masukkan nominal diskon Rp (contoh: 10000)'
                    }
                    value={paymentModal.discountValue}
                    onChange={(e) =>
                      setPaymentModal((prev) => ({
                        ...prev,
                        discountValue: e.target.value,
                        error: '',
                      }))
                    }
                  />
                </div>
              )}

              <div
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  padding: '0.65rem 0.85rem',
                  marginBottom: '1rem',
                }}
              >
                {discountAmount > 0 && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', color: 'var(--muted)', marginBottom: '0.2rem' }}>
                      <span>Subtotal</span>
                      <span className="mono-num">{formatRupiah(subtotal)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', color: '#dc2626', fontWeight: 600, marginBottom: '0.35rem' }}>
                      <span>Potongan Diskon</span>
                      <span className="mono-num">-{formatRupiah(discountAmount)}</span>
                    </div>
                  </>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>Total Tagihan</span>
                  <strong className="mono-num" style={{ fontSize: '1.2rem', color: 'var(--primary-ink)' }}>
                    {formatRupiah(finalTotal)}
                  </strong>
                </div>
              </div>

              <div style={{ fontWeight: 700, fontSize: '0.88rem', marginBottom: '0.45rem' }}>
                Metode Pembayaran:
              </div>
              <div className="table-chips" style={{ marginBottom: '1rem' }}>
                {[...PAYMENT_METHODS, { key: 'mixed', label: 'Mixed (Split)' }].map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    className={`chip ${paymentModal.method === m.key ? 'selected' : ''}`}
                    onClick={() =>
                      setPaymentModal((prev) => ({ ...prev, method: m.key, error: '' }))
                    }
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {paymentModal.method === 'mixed' && (
                <div
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    padding: '0.75rem',
                    marginBottom: '0.9rem',
                  }}
                >
                  <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginBottom: '0.6rem' }}>
                    Masukkan nominal untuk minimal 2 metode (total harus pas {formatRupiah(order.total_price)}):
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {parsedAmounts.map((m) => {
                      const otherSum = mixedTotal - m.amount;
                      const remainingForThis = Math.max(0, order.total_price - otherSum);
                      return (
                        <div
                          key={m.key}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                          }}
                        >
                          <label
                            htmlFor={`mixed-${m.key}`}
                            style={{ width: '92px', fontWeight: 600, fontSize: '0.88rem', flexShrink: 0 }}
                          >
                            {m.label}
                          </label>
                          <input
                            id={`mixed-${m.key}`}
                            type="text"
                            inputMode="numeric"
                            className="input mono-num"
                            placeholder="0"
                            style={{ minHeight: '38px', padding: '0.35rem 0.6rem' }}
                            value={paymentModal.mixedAmounts[m.key]}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/\D/g, '');
                              setPaymentModal((prev) => ({
                                ...prev,
                                error: '',
                                mixedAmounts: { ...prev.mixedAmounts, [m.key]: digits },
                              }));
                            }}
                          />
                          <button
                            type="button"
                            className="btn btn-secondary btn-compact"
                            style={{ whiteSpace: 'nowrap', fontSize: '0.76rem' }}
                            disabled={remainingForThis <= 0 && m.amount === 0}
                            onClick={() =>
                              setPaymentModal((prev) => ({
                                ...prev,
                                error: '',
                                mixedAmounts: {
                                  ...prev.mixedAmounts,
                                  [m.key]: remainingForThis > 0 ? String(remainingForThis) : '',
                                },
                              }))
                            }
                          >
                            Isi Sisa
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginTop: '0.75rem',
                      paddingTop: '0.6rem',
                      borderTop: '1px solid var(--border)',
                      fontSize: '0.86rem',
                      fontWeight: 700,
                    }}
                  >
                    <span>Terisi: <span className="mono-num">{formatRupiah(mixedTotal)}</span></span>
                    <span
                      className="mono-num"
                      style={{
                        color: mixedDiff === 0 && filledCount >= 2
                          ? '#047857'
                          : mixedDiff < 0
                          ? '#b91c1c'
                          : '#b45309',
                      }}
                    >
                      {mixedDiff === 0
                        ? filledCount >= 2
                          ? 'Pas!'
                          : 'Pilih min. 2 metode'
                        : mixedDiff > 0
                        ? `Kurang ${formatRupiah(mixedDiff)}`
                        : `Lebih ${formatRupiah(Math.abs(mixedDiff))}`}
                    </span>
                  </div>
                </div>
              )}

              {paymentModal.error && (
                <div className="alert alert-error" style={{ marginBottom: '0.75rem' }}>
                  {paymentModal.error}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.75rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={updatingTabId === order.id}
                  onClick={() => setPaymentModal(null)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn btn-ready"
                  disabled={updatingTabId === order.id || !isMixedReady}
                >
                  {updatingTabId === order.id ? 'Menyimpan...' : 'Konfirmasi Tutup Tab'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}
