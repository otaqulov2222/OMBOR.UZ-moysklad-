import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
  Barcode,
  CreditCard,
  FileBarChart,
  History,
  Keyboard,
  Lock,
  Minus,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Smartphone,
  Split,
  Trash2,
  Unlock,
  UserPlus,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { calcLineTotal, d, formatCurrency, localizeStatus, localizeSystemName, localizeUnitShortName, PERMISSIONS } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, dictMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import {
  cachePosProducts,
  getCachedPosProducts,
  getOfflineQueue,
  getPosDeviceId,
  queueOfflineSale,
  syncOfflineSalesBatch,
  type CachedPosProduct,
  type OfflineSaleRecord,
} from '../lib/offlineSync';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

type PayMethod = 'CASH' | 'CARD' | 'QR' | 'PAYME' | 'CLICK' | 'UZUM' | 'LOYALTY' | 'BANK';

interface PosRegister {
  id: string;
  name: string;
  code?: string | null;
  warehouseId: string;
  receiptWidth: string;
  receiptHeader?: string | null;
  receiptFooter?: string | null;
  autoPrintReceipt: boolean;
  warehouse: { id: string; name: string };
  shifts: Array<{ id: string; shiftNumber?: string | null; status: string; openingCash: string; openedAt: string }>;
}

interface CategoryItem {
  id: string;
  name: string;
  nameUz?: string | null;
  nameRu?: string | null;
}

interface CustomerItem {
  id: string;
  name: string;
  phone?: string | null;
  loyaltyPoints?: string;
}

interface CartItem {
  product: CachedPosProduct;
  quantity: number;
  discountPercent: number;
}

interface PaymentLine {
  method: PayMethod;
  amount: string;
  reference: string;
}

interface ShiftReport {
  reportType?: string;
  shiftId: string;
  shiftNumber?: string | null;
  status: string;
  openedAt: string;
  closedAt?: string | null;
  openingCash: string;
  actualCash?: string | null;
  expectedCash: string;
  discrepancy?: string | null;
  grossSales: string;
  totalReturns: string;
  netSales: string;
  discountTotal: string;
  taxTotal: string;
  cashIns: string;
  cashOuts: string;
  voidedCount: number;
  transactionCount: number;
  averageTransaction: string;
  paymentBreakdown: Record<string, string>;
  register: { name: string };
  cashier?: { fullName: string } | null;
}

interface SaleRecord {
  id: string;
  receiptNumber: string;
  status: string;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  paidAmount: string;
  changeAmount: string;
  returnedAmount: string;
  isOffline: boolean;
  createdAt: string;
  customer?: { id: string; name: string; phone?: string | null } | null;
  items: Array<{
    id: string;
    productId: string;
    productName?: string | null;
    sku?: string | null;
    quantity: string;
    returnedQty: string;
    unitPrice: string;
    discount: string;
    lineTotal: string;
  }>;
  payments: Array<{ id: string; method: string; amount: string; status: string }>;
}

export function PosPage() {
  const { profile, t, tError, locale, hasPermission } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const searchInputRef = useRef<HTMLInputElement>(null);

  const [selectedRegisterId, setSelectedRegisterId] = useState<string>('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [orderDiscountPercent, setOrderDiscountPercent] = useState<number>(0);
  const [customerId, setCustomerId] = useState<string>('');
  const [customerSearch, setCustomerSearch] = useState<string>('');

  const [isOnline, setIsOnline] = useState<boolean>(() => navigator.onLine);
  const [offlineQueue, setOfflineQueue] = useState<OfflineSaleRecord[]>([]);
  const [cachedProducts, setCachedProducts] = useState<CachedPosProduct[]>([]);
  const [syncMessage, setSyncMessage] = useState<ReactiveMessage | null>(null);

  // Modals state
  const [openShiftModal, setOpenShiftModal] = useState(false);
  const [openingCash, setOpeningCash] = useState('0');
  const [shiftNotes, setShiftNotes] = useState('');

  const [checkoutModal, setCheckoutModal] = useState(false);
  const [paymentLines, setPaymentLines] = useState<PaymentLine[]>([]);
  const [checkoutError, setCheckoutError] = useState<ReactiveMessage | null>(null);

  const [cashIoModal, setCashIoModal] = useState<'CASH_IN' | 'CASH_OUT' | null>(null);
  const [cashIoAmount, setCashIoAmount] = useState('');
  const [cashIoReason, setCashIoReason] = useState('');
  const [cashIoError, setCashIoError] = useState<ReactiveMessage | null>(null);

  const [xReportModal, setXReportModal] = useState(false);
  const [xReportData, setXReportData] = useState<ShiftReport | null>(null);

  const [closeShiftModal, setCloseShiftModal] = useState(false);
  const [closingCash, setClosingCash] = useState('');
  const [discrepancyReason, setDiscrepancyReason] = useState('');
  const [zReportData, setZReportData] = useState<ShiftReport | null>(null);

  const [receiptSale, setReceiptSale] = useState<SaleRecord | null>(null);
  const [recentSalesModal, setRecentSalesModal] = useState(false);

  const [voidTarget, setVoidTarget] = useState<SaleRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const [returnTarget, setReturnTarget] = useState<SaleRecord | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<string, string>>({});
  const [returnReason, setReturnReason] = useState('');
  const [returnDisposition, setReturnDisposition] = useState<'RESTOCK' | 'WRITE_OFF'>('RESTOCK');
  const [returnMethod, setReturnMethod] = useState<PayMethod>('CASH');

  const [shortcutsModal, setShortcutsModal] = useState(false);
  const [quickCustomerModal, setQuickCustomerModal] = useState(false);
  const [quickCustomerName, setQuickCustomerName] = useState('');
  const [quickCustomerPhone, setQuickCustomerPhone] = useState('');

  const canDiscount = hasPermission(PERMISSIONS.POS_DISCOUNT);
  const canVoid = hasPermission(PERMISSIONS.POS_VOID);
  const canReturn = hasPermission(PERMISSIONS.POS_RETURN);
  const canRefundOverride = hasPermission(PERMISSIONS.POS_REFUND);
  const canCashIo = hasPermission(PERMISSIONS.POS_CASH_IO);
  const canXReport = hasPermission(PERMISSIONS.POS_X_REPORT);
  const canReceipt = hasPermission(PERMISSIONS.WAREHOUSE_RECEIPT);
  const canAddCustomer = hasPermission(PERMISSIONS.CRM_WRITE);
  const [pendingCheckoutKey, setPendingCheckoutKey] = useState<string>(() => crypto.randomUUID());

  const createQuickCustomerMutation = useMutation({
    mutationFn: () =>
      apiRequest<CustomerItem>('/customers', {
        method: 'POST',
        body: JSON.stringify({
          name: quickCustomerName.trim(),
          phone: quickCustomerPhone.trim() || undefined,
        }),
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['pos-customers'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      setCustomerId(created.id);
      setQuickCustomerModal(false);
      setQuickCustomerName('');
      setQuickCustomerPhone('');
    },
  });

  const refreshOfflineState = async () => {
    const [q, cached] = await Promise.all([getOfflineQueue(), getCachedPosProducts()]);
    setOfflineQueue(q);
    setCachedProducts(cached);
  };

  useEffect(() => {
    refreshOfflineState();
    const onOnline = async () => {
      setIsOnline(true);
      try {
        const res = await syncOfflineSalesBatch(apiRequest);
        if (res.syncedCount > 0 || res.failedCount > 0) {
          setSyncMessage(
            dictMessage((tr) =>
              res.failedCount === 0
                ? `${tr.pos.syncSuccess}: ${res.syncedCount}`
                : `${tr.pos.syncSuccess}: ${res.syncedCount}, ${tr.pos.syncFailed}: ${res.failedCount}`
            )
          );
          qc.invalidateQueries({ queryKey: ['pos-sales'] });
          qc.invalidateQueries({ queryKey: ['pos-products'] });
          qc.invalidateQueries({ queryKey: ['pos-registers'] });
        }
      } catch {
        // User can retry manually
      } finally {
        refreshOfflineState();
      }
    };
    const onOffline = () => {
      setIsOnline(false);
      refreshOfflineState();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [qc]);

  const { data: registers = [] } = useQuery({
    queryKey: ['pos-registers'],
    queryFn: () => apiRequest<PosRegister[]>('/pos/registers'),
  });

  const activeRegister = registers.find((r) => r.id === selectedRegisterId) ?? registers[0];
  const openShift = activeRegister?.shifts?.[0] ?? null;

  const { data: categories = [] } = useQuery({
    queryKey: ['pos-categories'],
    queryFn: () => apiRequest<CategoryItem[]>('/categories'),
  });

  const { data: customers = [] } = useQuery({
    queryKey: ['pos-customers'],
    queryFn: () => apiRequest<CustomerItem[]>('/customers'),
  });

  const { data: apiProducts = [] } = useQuery({
    queryKey: ['pos-products', activeRegister?.warehouseId ?? '', selectedCategoryId, search],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (selectedCategoryId) params.set('categoryId', selectedCategoryId);
      if (activeRegister?.warehouseId) params.set('warehouseId', activeRegister.warehouseId);
      const isFullCatalogFetch = !search.trim() && !selectedCategoryId;
      params.set('limit', isFullCatalogFetch ? '500' : '60');
      const items = await apiRequest<CachedPosProduct[]>(`/pos/lookup?${params.toString()}`);
      if (isFullCatalogFetch) {
        await cachePosProducts(items);
        setCachedProducts(items);
      }
      return items;
    },
    enabled: isOnline,
  });

  const products = useMemo(() => {
    if (isOnline && apiProducts.length > 0) return apiProducts;
    if (!isOnline) {
      const term = search.trim().toLowerCase();
      return cachedProducts.filter((p) => {
        if (selectedCategoryId && p.category?.id !== selectedCategoryId) return false;
        if (!term) return true;
        return (
          p.name.toLowerCase().includes(term) ||
          p.sku.toLowerCase().includes(term) ||
          (p.barcode ?? '').toLowerCase().includes(term)
        );
      });
    }
    return apiProducts;
  }, [isOnline, apiProducts, cachedProducts, search, selectedCategoryId]);

  const { data: recentSales = [] } = useQuery({
    queryKey: ['pos-sales', activeRegister?.id ?? ''],
    queryFn: () =>
      apiRequest<SaleRecord[]>(
        `/pos/sales?${activeRegister ? `registerId=${activeRegister.id}&` : ''}limit=40`
      ),
    enabled: recentSalesModal,
  });

  const getProductTitle = (p: { name: string; nameUz?: string | null; nameRu?: string | null }) =>
    locale === 'ru' ? p.nameRu || p.name : p.nameUz || p.name;

  const addToCart = (product: CachedPosProduct) => {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === product.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [...prev, { product, quantity: 1, discountPercent: 0 }];
    });
  };

  const handleBarcodeEnter = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = search.trim();
    if (!q) return;

    const exactLocal = products.find(
      (p) =>
        p.barcode?.toLowerCase() === q.toLowerCase() ||
        p.sku.toLowerCase() === q.toLowerCase() ||
        p.barcodes?.some((b) => b.barcode.toLowerCase() === q.toLowerCase())
    );
    if (exactLocal) {
      addToCart(exactLocal);
      setSearch('');
      return;
    }
    if (products.length === 1) {
      addToCart(products[0]);
      setSearch('');
      return;
    }
    if (isOnline) {
      try {
        const found = await apiRequest<CachedPosProduct[]>(
          `/pos/lookup?q=${encodeURIComponent(q)}${activeRegister?.warehouseId ? `&warehouseId=${activeRegister.warehouseId}` : ''}`
        );
        if (found.length >= 1) {
          addToCart(found[0]);
          setSearch('');
        }
      } catch {
        // Ignore transient search error
      }
    }
  };

  const cartTotals = useMemo(() => {
    let subtotal = d(0);
    let lineDiscount = d(0);
    const lines = cart.map((item) => {
      const gross = d(item.quantity).times(d(item.product.salePrice));
      const discAmt = gross.times(item.discountPercent || 0).div(100);
      const netAfterLine = gross.minus(discAmt);
      subtotal = subtotal.plus(gross);
      lineDiscount = lineDiscount.plus(discAmt);
      return { netAfterLine, taxPct: d(item.product.taxPercent || 0) };
    });

    const netBeforeOrder = subtotal.minus(lineDiscount);
    const orderDisc =
      orderDiscountPercent > 0 ? d(netBeforeOrder.times(orderDiscountPercent).div(100).toFixed(4)) : d(0);

    let taxTotal = d(0);
    let grandTotal = d(0);
    let remOrderDisc = orderDisc;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      let share = d(0);
      if (orderDisc.greaterThan(0) && netBeforeOrder.greaterThan(0)) {
        share = i === lines.length - 1 ? remOrderDisc : d(orderDisc.times(l.netAfterLine).div(netBeforeOrder).toFixed(4));
        if (share.greaterThan(remOrderDisc)) share = remOrderDisc;
        remOrderDisc = remOrderDisc.minus(share);
      }
      const net = l.netAfterLine.minus(share);
      const tax = net.times(l.taxPct).div(100);
      taxTotal = taxTotal.plus(tax);
      grandTotal = grandTotal.plus(net).plus(tax);
    }

    const totalDiscount = lineDiscount.plus(orderDisc);
    return {
      subtotal: subtotal.toFixed(2),
      discount: totalDiscount.toFixed(2),
      tax: taxTotal.toFixed(2),
      total: grandTotal.toFixed(2),
    };
  }, [cart, orderDiscountPercent]);

  // Payment calculations inside Checkout Modal
  const paymentSummary = useMemo(() => {
    const total = d(cartTotals.total);
    let paid = d(0);
    for (const line of paymentLines) {
      const val = Number(line.amount);
      if (Number.isFinite(val) && val > 0) paid = paid.plus(val);
    }
    const remaining = total.greaterThan(paid) ? total.minus(paid) : d(0);
    const change = paid.greaterThan(total) ? paid.minus(total) : d(0);
    return {
      paid: paid.toFixed(2),
      remaining: remaining.toFixed(2),
      change: change.toFixed(2),
      isEnough: paid.greaterThanOrEqualTo(total.minus('0.01')),
    };
  }, [cartTotals.total, paymentLines]);

  const openCheckoutWithMethod = (method: PayMethod) => {
    if (cart.length === 0 || !openShift) return;
    setCheckoutError(null);
    setPaymentLines([{ method, amount: cartTotals.total, reference: '' }]);
    setCheckoutModal(true);
  };

  useEffect(() => {
    setPendingCheckoutKey(crypto.randomUUID());
  }, [cart, orderDiscountPercent, customerId]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F4' && openShift && canCashIo) {
        e.preventDefault();
        setCashIoError(null);
        setCashIoModal('CASH_IN');
      } else if (e.key === 'F8' && cart.length > 0 && openShift) {
        e.preventDefault();
        openCheckoutWithMethod('CASH');
      } else if (e.key === 'F9' && cart.length > 0 && openShift) {
        e.preventDefault();
        checkoutMutation.mutate([{ method: 'CASH', amount: cartTotals.total, reference: '' }]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openShift, canCashIo, cart.length, cartTotals.total]);

  // Mutations
  const openShiftMutation = useMutation({
    mutationFn: () =>
      apiRequest('/pos/shifts/open', {
        method: 'POST',
        body: JSON.stringify({
          registerId: activeRegister?.id,
          openingCash: Number(openingCash || 0),
          notes: shiftNotes || undefined,
        }),
      }),
    onSuccess: () => {
      setOpenShiftModal(false);
      setOpeningCash('0');
      setShiftNotes('');
      qc.invalidateQueries({ queryKey: ['pos-registers'] });
    },
  });

  const checkoutMutation = useMutation({
    networkMode: 'always',
    mutationFn: async (lines: PaymentLine[]) => {
      if (!activeRegister || !openShift) throw new Error(t.pos.noOpenShift);
      const idempotencyKey = pendingCheckoutKey;
      const deviceId = getPosDeviceId();
      const filteredPayments = lines
        .filter((l) => Number(l.amount) > 0)
        .map((l) => ({
          method: l.method,
          amount: l.amount,
          reference: l.reference || undefined,
        }));
      const localPaid = filteredPayments.reduce((acc, p) => acc.plus(p.amount), d(0));
      const localTotalDec = d(cartTotals.total);
      const localChange = localPaid.greaterThan(localTotalDec) ? localPaid.minus(localTotalDec) : d(0);

      const payload = {
        registerId: activeRegister.id,
        shiftId: openShift.id,
        customerId: customerId || null,
        idempotencyKey,
        deviceId,
        orderDiscountPercent: orderDiscountPercent || 0,
        items: cart.map((i) => ({
          productId: i.product.id,
          quantity: i.quantity,
          unitPrice: i.product.salePrice,
          discountPercent: i.discountPercent,
          taxPercent: Number(i.product.taxPercent || 0),
        })),
        payments: filteredPayments,
      };

      const buildOfflineReceipt = (): SaleRecord => ({
        id: idempotencyKey,
        receiptNumber: `OFF-${idempotencyKey.slice(0, 6).toUpperCase()}`,
        status: 'PENDING_SYNC',
        subtotal: cartTotals.subtotal,
        discountAmount: cartTotals.discount,
        taxAmount: cartTotals.tax,
        totalAmount: cartTotals.total,
        paidAmount: localPaid.toFixed(2),
        changeAmount: localChange.toFixed(2),
        returnedAmount: '0',
        isOffline: true,
        createdAt: new Date().toISOString(),
        items: cart.map((c, idx) => ({
          id: `${idx}`,
          productId: c.product.id,
          productName: getProductTitle(c.product),
          sku: c.product.sku,
          quantity: String(c.quantity),
          returnedQty: '0',
          unitPrice: c.product.salePrice,
          discount: '0',
          lineTotal: calcLineTotal(c.quantity, c.product.salePrice, c.discountPercent, c.product.taxPercent || 0).total,
        })),
        payments: filteredPayments.map((l, idx) => ({ id: `${idx}`, method: l.method, amount: l.amount, status: 'PENDING' })),
      });

      if (!isOnline) {
        await queueOfflineSale({
          idempotencyKey,
          payload: { ...payload, deviceId, isOffline: true, offlineCreatedAt: new Date().toISOString() },
          localTotal: cartTotals.total,
          itemNames: cart.map((i) => `${getProductTitle(i.product)} x${i.quantity}`),
          status: 'PENDING_SYNC',
          createdAt: new Date().toISOString(),
        });
        await refreshOfflineState();
        return buildOfflineReceipt();
      }

      try {
        return await apiRequest<SaleRecord>('/pos/sales', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      } catch (err) {
        if (err instanceof TypeError) {
          await queueOfflineSale({
            idempotencyKey,
            payload: { ...payload, deviceId, isOffline: true, offlineCreatedAt: new Date().toISOString() },
            localTotal: cartTotals.total,
            itemNames: cart.map((i) => `${getProductTitle(i.product)} x${i.quantity}`),
            status: 'PENDING_SYNC',
            createdAt: new Date().toISOString(),
          });
          await refreshOfflineState();
          setIsOnline(false);
          return buildOfflineReceipt();
        }
        throw err;
      }
    },
    onSuccess: (sale) => {
      setCheckoutModal(false);
      setCart([]);
      setOrderDiscountPercent(0);
      setCustomerId('');
      setPendingCheckoutKey(crypto.randomUUID());
      setReceiptSale(sale);
      qc.invalidateQueries({ queryKey: ['pos-products'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['pos-sales'] });
      qc.invalidateQueries({ queryKey: ['pos-customers'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (err: unknown) => {
      setCheckoutError(apiErrorMessage(err));
    },
  });

  const cashIoMutation = useMutation({
    mutationFn: () => {
      if (!openShift || !cashIoModal) throw new Error(t.pos.noOpenShift);
      const endpoint = cashIoModal === 'CASH_IN' ? 'cash-in' : 'cash-out';
      return apiRequest(`/pos/shifts/${openShift.id}/${endpoint}`, {
        method: 'POST',
        body: JSON.stringify({
          amount: cashIoAmount,
          reason: cashIoReason,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
    },
    onSuccess: () => {
      setCashIoModal(null);
      setCashIoAmount('');
      setCashIoReason('');
      qc.invalidateQueries({ queryKey: ['pos-registers'] });
    },
    onError: (err: unknown) => {
      setCashIoError(apiErrorMessage(err));
    },
  });

  const openXReport = async () => {
    if (!openShift) return;
    const data = await apiRequest<ShiftReport>(`/pos/shifts/${openShift.id}/x-report`);
    setXReportData(data);
    setXReportModal(true);
  };

  const openCloseShift = async () => {
    if (!openShift) return;
    const data = await apiRequest<ShiftReport>(`/pos/shifts/${openShift.id}/x-report`);
    setXReportData(data);
    setClosingCash(data.expectedCash ? Number(data.expectedCash).toFixed(0) : '0');
    setDiscrepancyReason('');
    setZReportData(null);
    setCloseShiftModal(true);
  };

  const closeShiftMutation = useMutation({
    mutationFn: () =>
      apiRequest<ShiftReport>(`/pos/shifts/${openShift?.id}/close`, {
        method: 'POST',
        body: JSON.stringify({
          closingCash: Number(closingCash || 0),
          discrepancyReason: discrepancyReason || undefined,
        }),
      }),
    onSuccess: (report) => {
      setZReportData(report);
      qc.invalidateQueries({ queryKey: ['pos-registers'] });
      qc.invalidateQueries({ queryKey: ['pos-shifts'] });
    },
  });

  const voidMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/pos/sales/${voidTarget?.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason }),
      }),
    onSuccess: () => {
      setVoidTarget(null);
      setVoidReason('');
      qc.invalidateQueries({ queryKey: ['pos-sales'] });
      qc.invalidateQueries({ queryKey: ['pos-products'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['pos-customers'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
  });

  const returnMutation = useMutation({
    mutationFn: () => {
      if (!returnTarget) throw new Error('No sale');
      const items = Object.entries(returnQtys)
        .filter(([, q]) => Number(q) > 0)
        .map(([productId, quantity]) => ({ productId, quantity: Number(quantity) }));
      const origMethods = returnTarget.payments.map((p) => p.method);
      return apiRequest('/pos/returns', {
        method: 'POST',
        body: JSON.stringify({
          saleId: returnTarget.id,
          shiftId: openShift?.id,
          idempotencyKey: crypto.randomUUID(),
          reason: returnReason,
          disposition: returnDisposition,
          refundMethod: returnMethod,
          overrideMethod: !origMethods.includes(returnMethod) && canRefundOverride,
          items,
        }),
      });
    },
    onSuccess: () => {
      setReturnTarget(null);
      setReturnQtys({});
      setReturnReason('');
      qc.invalidateQueries({ queryKey: ['pos-sales'] });
      qc.invalidateQueries({ queryKey: ['pos-products'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['pos-customers'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
  });

  const handleManualSync = async () => {
    try {
      const res = await syncOfflineSalesBatch(apiRequest);
      setSyncMessage(
        dictMessage((tr) =>
          res.failedCount === 0
            ? `${tr.pos.syncSuccess}: ${res.syncedCount}`
            : `${tr.pos.syncSuccess}: ${res.syncedCount}, ${tr.pos.syncFailed}: ${res.failedCount}`
        )
      );
      await refreshOfflineState();
      qc.invalidateQueries({ queryKey: ['pos-sales'] });
      qc.invalidateQueries({ queryKey: ['pos-products'] });
    } catch (err) {
      setSyncMessage(apiErrorMessage(err, (tr) => tr.pos.syncFailed));
    }
  };

  const methodLabels: Record<PayMethod, string> = {
    CASH: t.pos.cash,
    CARD: t.pos.card,
    QR: t.pos.qr,
    PAYME: t.pos.payme,
    CLICK: t.pos.click,
    UZUM: t.pos.uzum,
    LOYALTY: t.pos.loyalty,
    BANK: t.pos.bank,
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={t.pos.terminal}
        breadcrumbs={[t.common.appName, t.pos.terminal]}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {registers.length > 0 && (
              <select
                value={activeRegister?.id ?? ''}
                onChange={(e) => setSelectedRegisterId(e.target.value)}
                className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
              >
                {registers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {localizeSystemName(r.name, locale)} ({localizeSystemName(r.warehouse.name, locale)})
                  </option>
                ))}
              </select>
            )}

            <Badge color={isOnline ? 'emerald' : 'amber'}>
              {isOnline ? <Wifi className="w-3 h-3 mr-1" /> : <WifiOff className="w-3 h-3 mr-1" />}
              {isOnline ? t.pos.online : t.pos.offline}
            </Badge>

            {offlineQueue.length > 0 && (
              <Button size="sm" variant="secondary" onClick={handleManualSync} disabled={!isOnline}>
                <RefreshCw className="w-3.5 h-3.5" />
                {t.pos.syncNow} ({offlineQueue.length})
              </Button>
            )}

            {activeRegister && !openShift && (
              <Button size="sm" onClick={() => setOpenShiftModal(true)}>
                <Unlock className="w-3.5 h-3.5" />
                {t.pos.openShift}
              </Button>
            )}

            {openShift && (
              <>
                <Badge color="indigo">
                  {t.pos.shiftOpen}: {openShift.shiftNumber || openShift.id.slice(0, 6)}
                </Badge>
                {canCashIo && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setCashIoError(null);
                      setCashIoModal('CASH_IN');
                    }}
                  >
                    <ArrowDownCircle className="w-3.5 h-3.5 text-emerald-600" />
                    {t.pos.cashIn} / {t.pos.cashOut}
                  </Button>
                )}
                {canXReport && (
                  <Button size="sm" variant="secondary" onClick={openXReport}>
                    <FileBarChart className="w-3.5 h-3.5" />
                    {t.pos.xReport}
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => setRecentSalesModal(true)}>
                  <History className="w-3.5 h-3.5" />
                  {t.pos.recentSales}
                </Button>
                <Button size="sm" variant="danger" onClick={openCloseShift}>
                  <Lock className="w-3.5 h-3.5" />
                  {t.pos.closeShift}
                </Button>
              </>
            )}

            <Button size="sm" variant="ghost" onClick={() => setShortcutsModal(true)} title={t.pos.shortcutsHelp}>
              <Keyboard className="w-4 h-4" />
            </Button>
            <Button size="sm" variant="ghost" onClick={() => navigate('/pos/settings')} title={t.pos.settings}>
              <Settings className="w-4 h-4" />
            </Button>
          </div>
        }
      />

      {syncMessage && (
        <div className="p-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-700 dark:text-indigo-300 flex justify-between items-center">
          <span>{resolveMessage(syncMessage, t, tError)}</span>
          <button onClick={() => setSyncMessage(null)} className="underline">{t.common.close}</button>
        </div>
      )}

      {/* ALWAYS-VISIBLE SHIFT STATUS BANNER */}
      {activeRegister && !openShift && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs">
            <Lock className="w-4 h-4 text-amber-600 shrink-0" />
            <div>
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                {t.pos.shiftClosed} — {localizeSystemName(activeRegister.name, locale)}
              </div>
              <div className="text-amber-700 dark:text-amber-300">{t.uxExtra.openShiftHint}</div>
            </div>
          </div>
          <Button size="sm" onClick={() => setOpenShiftModal(true)}>
            <Unlock className="w-3.5 h-3.5" />
            {t.pos.openShift}
          </Button>
        </div>
      )}

      {openShift && activeRegister && (
        <div className="px-3.5 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span className="font-semibold text-emerald-900 dark:text-emerald-200">
              {t.pos.shiftOpen}: {openShift.shiftNumber || openShift.id.slice(0, 8)}
            </span>
            <span className="text-emerald-700 dark:text-emerald-300">
              • {localizeSystemName(activeRegister.name, locale)} ({localizeSystemName(activeRegister.warehouse.name, locale)})
            </span>
          </div>
          <span className="text-emerald-700 dark:text-emerald-300">
            {new Date(openShift.openedAt).toLocaleString(numLocale)}
          </span>
        </div>
      )}

      {registers.length === 0 ? (
        <Card className="p-6">
          <EmptyState
            title={t.pos.registers}
            description={t.common.noData}
            action={
              <Button onClick={() => navigate('/pos/settings')}>
                <Settings className="w-4 h-4" />
                {t.pos.newRegister}
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* LEFT: PRODUCT CATALOG & SCANNER */}
          <Card className="lg:col-span-7 p-4 space-y-3 flex flex-col">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  ref={searchInputRef}
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={handleBarcodeEnter}
                  placeholder={t.pos.scanBarcode}
                  className="w-full pl-9 pr-9 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
                />
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
              </div>
            </div>

            {/* Category filter tabs */}
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedCategoryId('')}
                className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                  selectedCategoryId === ''
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {t.pos.allCategories}
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategoryId(cat.id)}
                  className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                    selectedCategoryId === cat.id
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {getProductTitle(cat)}
                </button>
              ))}
            </div>

            {/* Product Grid */}
            {products.length === 0 ? (
              <EmptyState title={t.common.noData} description={t.pos.productSearch} />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5 max-h-[600px] overflow-y-auto pr-1">
                {products.map((p) => {
                  const availNum = Number(p.available ?? 0);
                  const outOfStock = p.trackInventory && availNum <= 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addToCart(p)}
                      className="text-left p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-500 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition-all flex flex-col justify-between gap-2"
                    >
                      <div>
                        <div className="text-xs font-semibold line-clamp-2 text-slate-900 dark:text-slate-100">
                          {getProductTitle(p)}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">{p.sku}</div>
                      </div>
                      <div className="flex items-end justify-between gap-1">
                        <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
                          {formatCurrency(p.salePrice, currency, numLocale)}
                        </span>
                        {p.trackInventory && (
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-medium tabular-nums ${
                              outOfStock
                                ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            }`}
                          >
                            {availNum} {localizeUnitShortName(p.unit?.shortName, locale)}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* RIGHT: CART & CHECKOUT */}
          <Card className="lg:col-span-5 p-4 flex flex-col justify-between min-h-[560px]">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">{t.pos.cart}</h2>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCart([]);
                      setOrderDiscountPercent(0);
                    }}
                    className="text-xs text-rose-500 hover:underline"
                  >
                    {t.pos.clearCart}
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <input
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder={t.common.search}
                  className="w-full text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1"
                />
                <div className="flex gap-1.5 items-center">
                  <select
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="flex-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                  >
                    <option value="">{t.pos.walkInCustomer}</option>
                    {customers
                      .filter((c) => {
                        const q = customerSearch.trim().toLowerCase();
                        if (!q) return true;
                        return c.name.toLowerCase().includes(q) || (c.phone ?? '').toLowerCase().includes(q);
                      })
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.phone ? `(${c.phone})` : ''}
                        </option>
                      ))}
                  </select>
                  {canAddCustomer && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setQuickCustomerModal(true)}
                      title={t.uxExtra.quickAddCustomer}
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
                {customerId && (() => {
                  const sel = customers.find((c) => c.id === customerId);
                  if (!sel) return null;
                  return (
                    <div className="text-[11px] flex items-center justify-between px-2 py-1 rounded bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300">
                      <span>{t.crm.bonusBalance}</span>
                      <span className="font-semibold tabular-nums">{Number(sel.loyaltyPoints ?? 0).toLocaleString(numLocale)}</span>
                    </div>
                  );
                })()}
              </div>

              {cart.some((c) => c.product.trackInventory && c.quantity > Number(c.product.available ?? 0)) && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs space-y-1.5">
                  <div className="font-medium text-rose-700 dark:text-rose-300">
                    {t.errors.INSUFFICIENT_STOCK}
                  </div>
                  <div className="text-[11px] text-rose-600 dark:text-rose-400">
                    {t.uxExtra.insufficientStockHelp}
                  </div>
                  {canReceipt && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const bad = cart.find(
                          (c) => c.product.trackInventory && c.quantity > Number(c.product.available ?? 0)
                        );
                        navigate(
                          `/inventory?action=receipt&productId=${bad?.product.id ?? ''}&warehouseId=${activeRegister?.warehouseId ?? ''}`
                        );
                      }}
                    >
                      {t.uxExtra.quickRestock}
                    </Button>
                  )}
                </div>
              )}

              {cart.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">{t.pos.emptyCart}</div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[300px] overflow-y-auto pr-1 text-xs">
                  {cart.map((item) => {
                    const line = calcLineTotal(
                      item.quantity,
                      item.product.salePrice,
                      item.discountPercent,
                      item.product.taxPercent || 0
                    );
                    return (
                      <div key={item.product.id} className="py-2.5 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium truncate">{getProductTitle(item.product)}</div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {formatCurrency(item.product.salePrice, currency, numLocale)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-semibold tabular-nums">
                              {formatCurrency(line.total, currency, numLocale)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setCart((c) => c.filter((x) => x.product.id !== item.product.id))
                              }
                              className="text-slate-400 hover:text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700">
                            <button
                              type="button"
                              onClick={() =>
                                setCart((c) =>
                                  c
                                    .map((x) =>
                                      x.product.id === item.product.id
                                        ? { ...x, quantity: x.quantity - 1 }
                                        : x
                                    )
                                    .filter((x) => x.quantity > 0)
                                )
                              }
                              className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <input
                              type="number"
                              min={1}
                              value={item.quantity}
                              onChange={(e) => {
                                const q = Math.max(1, Number(e.target.value) || 1);
                                setCart((c) =>
                                  c.map((x) =>
                                    x.product.id === item.product.id ? { ...x, quantity: q } : x
                                  )
                                );
                              }}
                              className="w-12 text-center bg-transparent text-xs font-medium tabular-nums focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setCart((c) =>
                                  c.map((x) =>
                                    x.product.id === item.product.id
                                      ? { ...x, quantity: x.quantity + 1 }
                                      : x
                                  )
                                )
                              }
                              className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>

                          {canDiscount && (
                            <div className="flex items-center gap-1 text-[11px] text-slate-500">
                              <span>{t.pos.discountPercent}:</span>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                value={item.discountPercent}
                                onChange={(e) => {
                                  const pct = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                                  setCart((c) =>
                                    c.map((x) =>
                                      x.product.id === item.product.id
                                        ? { ...x, discountPercent: pct }
                                        : x
                                    )
                                  );
                                }}
                                className="w-12 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-transparent text-right tabular-nums"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2.5 mt-3">
              <div className="space-y-1 text-xs">
                <div className="flex justify-between text-slate-500">
                  <span>{t.pos.subtotal}</span>
                  <span className="tabular-nums">{formatCurrency(cartTotals.subtotal, currency, numLocale)}</span>
                </div>
                {canDiscount && (
                  <div className="flex justify-between items-center text-slate-500">
                    <span>{t.pos.discount} (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={orderDiscountPercent}
                      onChange={(e) =>
                        setOrderDiscountPercent(Math.min(100, Math.max(0, Number(e.target.value) || 0)))
                      }
                      className="w-16 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-transparent text-right tabular-nums"
                    />
                  </div>
                )}
                {Number(cartTotals.discount) > 0 && (
                  <div className="flex justify-between text-emerald-600">
                    <span>{t.pos.discountAmount}</span>
                    <span className="tabular-nums">-{formatCurrency(cartTotals.discount, currency, numLocale)}</span>
                  </div>
                )}
                {Number(cartTotals.tax) > 0 && (
                  <div className="flex justify-between text-slate-500">
                    <span>{t.pos.tax}</span>
                    <span className="tabular-nums">{formatCurrency(cartTotals.tax, currency, numLocale)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold pt-1">
                  <span>{t.pos.totalAmount}</span>
                  <span className="tabular-nums text-indigo-600 dark:text-indigo-400">
                    {formatCurrency(cartTotals.total, currency, numLocale)}
                  </span>
                </div>
              </div>

              {/* Payment Method Quick Triggers */}
              <div className="grid grid-cols-3 gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={cart.length === 0 || !openShift}
                  onClick={() => openCheckoutWithMethod('CASH')}
                >
                  <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                  {t.pos.cash}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={cart.length === 0 || !openShift}
                  onClick={() => openCheckoutWithMethod('CARD')}
                >
                  <CreditCard className="w-3.5 h-3.5 text-indigo-600" />
                  {t.pos.card}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={cart.length === 0 || !openShift}
                  onClick={() => openCheckoutWithMethod('PAYME')}
                >
                  <Smartphone className="w-3.5 h-3.5 text-cyan-600" />
                  {t.pos.payme}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={cart.length === 0 || !openShift}
                  onClick={() => openCheckoutWithMethod('CLICK')}
                >
                  <Smartphone className="w-3.5 h-3.5 text-blue-600" />
                  {t.pos.click}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={cart.length === 0 || !openShift}
                  onClick={() => openCheckoutWithMethod('UZUM')}
                >
                  <Smartphone className="w-3.5 h-3.5 text-violet-600" />
                  {t.pos.uzum}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={cart.length === 0 || !openShift}
                  onClick={() => openCheckoutWithMethod('QR')}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  {t.pos.qr}
                </Button>
              </div>

              <Button
                className="w-full"
                size="lg"
                disabled={cart.length === 0 || !openShift || checkoutMutation.isPending}
                onClick={() => openCheckoutWithMethod('CASH')}
              >
                <Split className="w-4 h-4" />
                {!openShift
                  ? t.pos.noOpenShift
                  : checkoutMutation.isPending
                  ? t.pos.processing
                  : `${t.pos.completeSale} (F8)`}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* OPEN SHIFT MODAL */}
      <Modal open={openShiftModal} onClose={() => setOpenShiftModal(false)} title={t.pos.openShift}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            openShiftMutation.mutate();
          }}
        >
          <Input
            label={t.pos.openingCash}
            type="number"
            min={0}
            value={openingCash}
            onChange={(e) => setOpeningCash(e.target.value)}
            required
          />
          <Input
            label={t.common.notes}
            value={shiftNotes}
            onChange={(e) => setShiftNotes(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setOpenShiftModal(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" disabled={openShiftMutation.isPending}>
              {openShiftMutation.isPending ? t.pos.processing : t.pos.openShift}
            </Button>
          </div>
        </form>
      </Modal>

      {/* SPLIT PAYMENT CHECKOUT MODAL */}
      <Modal open={checkoutModal} onClose={() => setCheckoutModal(false)} title={t.pos.splitPayment}>
        <div className="space-y-3">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 flex justify-between items-center text-sm font-semibold">
            <span>{t.pos.totalAmount}</span>
            <span className="tabular-nums text-indigo-600 dark:text-indigo-400">
              {formatCurrency(cartTotals.total, currency, numLocale)}
            </span>
          </div>

          <div className="space-y-2">
            {paymentLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={line.method}
                  onChange={(e) => {
                    const next = [...paymentLines];
                    next[idx] = { ...next[idx], method: e.target.value as PayMethod };
                    setPaymentLines(next);
                  }}
                  className="col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs"
                >
                  {(Object.keys(methodLabels) as PayMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {methodLabels[m]}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={line.amount}
                  onChange={(e) => {
                    const next = [...paymentLines];
                    next[idx] = { ...next[idx], amount: e.target.value };
                    setPaymentLines(next);
                  }}
                  placeholder={t.pos.amount}
                  className="col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs tabular-nums"
                />
                <input
                  value={line.reference}
                  onChange={(e) => {
                    const next = [...paymentLines];
                    next[idx] = { ...next[idx], reference: e.target.value };
                    setPaymentLines(next);
                  }}
                  placeholder={t.pos.refPlaceholder}
                  className="col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs"
                />
                {paymentLines.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPaymentLines((p) => p.filter((_, i) => i !== idx))}
                    className="col-span-1 text-slate-400 hover:text-rose-500 flex justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                const rem = Number(paymentSummary.remaining);
                setPaymentLines((prev) => [
                  ...prev,
                  { method: 'CARD', amount: rem > 0 ? String(rem) : '0', reference: '' },
                ]);
              }}
            >
              <Plus className="w-3 h-3" />
              {t.pos.splitPayment}
            </Button>
            {[10000, 50000, 100000].map((addAmt) => (
              <Button
                key={addAmt}
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  const next = [...paymentLines];
                  const cur = Number(next[0]?.amount || 0);
                  next[0] = { ...next[0], amount: String(cur + addAmt) };
                  setPaymentLines(next);
                }}
              >
                +{(addAmt / 1000).toFixed(0)}k
              </Button>
            ))}
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-2 text-xs space-y-1">
            <div className="flex justify-between">
              <span>{t.pos.paidAmount}</span>
              <span className="font-semibold tabular-nums">{formatCurrency(paymentSummary.paid, currency, numLocale)}</span>
            </div>
            {Number(paymentSummary.remaining) > 0 && (
              <div className="flex justify-between text-rose-600 font-semibold">
                <span>{t.pos.remainingAmount}</span>
                <span className="tabular-nums">{formatCurrency(paymentSummary.remaining, currency, numLocale)}</span>
              </div>
            )}
            <div className="flex justify-between text-emerald-600 font-semibold">
              <span>{t.pos.changeAmount}</span>
              <span className="tabular-nums">{formatCurrency(paymentSummary.change, currency, numLocale)}</span>
            </div>
          </div>

          {checkoutError && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs space-y-1.5">
              <p className="text-rose-600 dark:text-rose-300">{resolveMessage(checkoutError, t, tError)}</p>
              {canReceipt && cart.some((c) => c.product.trackInventory && c.quantity > Number(c.product.available ?? 0)) && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const bad = cart.find(
                      (c) => c.product.trackInventory && c.quantity > Number(c.product.available ?? 0)
                    );
                    setCheckoutModal(false);
                    navigate(
                      `/inventory?action=receipt&productId=${bad?.product.id ?? ''}&warehouseId=${activeRegister?.warehouseId ?? ''}`
                    );
                  }}
                >
                  {t.uxExtra.quickRestock}
                </Button>
              )}
            </div>
          )}

          {paymentLines.some((l) => ['PAYME', 'CLICK', 'UZUM', 'QR'].includes(l.method)) && (
            <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-700 dark:text-amber-300">
              {t.pos.manualGatewayNotice}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCheckoutModal(false)}>
              {t.common.cancel}
            </Button>
            <Button
              type="button"
              disabled={!paymentSummary.isEnough || checkoutMutation.isPending}
              onClick={() => checkoutMutation.mutate(paymentLines)}
            >
              {checkoutMutation.isPending ? t.pos.processing : t.pos.completeSale}
            </Button>
          </div>
        </div>
      </Modal>

      {/* CASH IN / CASH OUT MODAL */}
      <Modal
        open={Boolean(cashIoModal)}
        onClose={() => setCashIoModal(null)}
        title={cashIoModal === 'CASH_IN' ? t.pos.cashIn : t.pos.cashOut}
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            cashIoMutation.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              variant={cashIoModal === 'CASH_IN' ? 'primary' : 'secondary'}
              onClick={() => setCashIoModal('CASH_IN')}
            >
              <ArrowDownCircle className="w-3.5 h-3.5" />
              {t.pos.cashIn}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={cashIoModal === 'CASH_OUT' ? 'danger' : 'secondary'}
              onClick={() => setCashIoModal('CASH_OUT')}
            >
              <ArrowUpCircle className="w-3.5 h-3.5" />
              {t.pos.cashOut}
            </Button>
          </div>
          <Input
            label={t.pos.amount}
            type="number"
            min={1}
            value={cashIoAmount}
            onChange={(e) => setCashIoAmount(e.target.value)}
            required
          />
          <Input
            label={t.pos.cashMovementReason}
            value={cashIoReason}
            onChange={(e) => setCashIoReason(e.target.value)}
            required
          />
          {cashIoError && <p className="text-xs text-rose-500">{resolveMessage(cashIoError, t, tError)}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCashIoModal(null)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" disabled={cashIoMutation.isPending}>
              {cashIoMutation.isPending ? t.pos.processing : t.common.confirm}
            </Button>
          </div>
        </form>
      </Modal>

      {/* X-REPORT MODAL */}
      <Modal open={xReportModal} onClose={() => setXReportModal(false)} title={t.pos.xReport}>
        {xReportData && (
          <div className="space-y-3 text-xs">
            <div className="flex justify-between font-semibold">
              <span>{xReportData.shiftNumber}</span>
              <span>{localizeSystemName(xReportData.register.name, locale)}</span>
            </div>
            <div className="border-t border-b border-slate-200 dark:border-slate-800 py-2 space-y-1.5">
              <div className="flex justify-between"><span>{t.pos.openingCash}</span><span className="tabular-nums">{formatCurrency(xReportData.openingCash, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalCashSales}</span><span className="tabular-nums">{formatCurrency(xReportData.paymentBreakdown.CASH ?? 0, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.card} / QR / Payme / Click / Uzum</span><span className="tabular-nums">{formatCurrency(Number(xReportData.paymentBreakdown.CARD ?? 0) + Number(xReportData.paymentBreakdown.QR ?? 0) + Number(xReportData.paymentBreakdown.PAYME ?? 0) + Number(xReportData.paymentBreakdown.CLICK ?? 0) + Number(xReportData.paymentBreakdown.UZUM ?? 0), currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalDiscounts}</span><span className="tabular-nums">{formatCurrency(xReportData.discountTotal, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalCashIns}</span><span className="tabular-nums text-emerald-600">{formatCurrency(xReportData.cashIns, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalCashOuts}</span><span className="tabular-nums text-rose-600">{formatCurrency(xReportData.cashOuts, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalReturns}</span><span className="tabular-nums text-rose-600">{formatCurrency(xReportData.totalReturns, currency, numLocale)}</span></div>
              <div className="flex justify-between font-bold pt-1 border-t border-slate-100 dark:border-slate-800">
                <span>{t.pos.expectedCash}</span>
                <span className="tabular-nums">{formatCurrency(xReportData.expectedCash, currency, numLocale)}</span>
              </div>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>{t.pos.transactionCount}: {xReportData.transactionCount}</span>
              <span>{t.pos.averageTransaction}: {formatCurrency(xReportData.averageTransaction, currency, numLocale)}</span>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => window.print()}>
                <Printer className="w-3.5 h-3.5" />
                {t.common.print}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* CLOSE SHIFT & Z-REPORT MODAL */}
      <Modal
        open={closeShiftModal}
        onClose={() => setCloseShiftModal(false)}
        title={zReportData ? t.pos.zReport : t.pos.closeShift}
      >
        {!zReportData ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              closeShiftMutation.mutate();
            }}
          >
            {xReportData && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-xs space-y-1">
                <div className="flex justify-between">
                  <span>{t.pos.expectedCash}</span>
                  <span className="font-semibold tabular-nums">
                    {formatCurrency(xReportData.expectedCash, currency, numLocale)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{t.pos.discrepancy}</span>
                  <span
                    className={`font-semibold tabular-nums ${
                      Number(closingCash || 0) - Number(xReportData.expectedCash) === 0
                        ? 'text-emerald-600'
                        : 'text-rose-600'
                    }`}
                  >
                    {formatCurrency(
                      Number(closingCash || 0) - Number(xReportData.expectedCash),
                      currency,
                      numLocale
                    )}
                  </span>
                </div>
              </div>
            )}
            <Input
              label={t.pos.closingCash}
              type="number"
              min={0}
              value={closingCash}
              onChange={(e) => setClosingCash(e.target.value)}
              required
            />
            <Input
              label={t.pos.discrepancyReason}
              value={discrepancyReason}
              onChange={(e) => setDiscrepancyReason(e.target.value)}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setCloseShiftModal(false)}>
                {t.common.cancel}
              </Button>
              <Button type="submit" variant="danger" disabled={closeShiftMutation.isPending}>
                {closeShiftMutation.isPending ? t.pos.processing : t.pos.closeShift}
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="flex justify-between font-semibold">
              <span>{zReportData.shiftNumber}</span>
              <Badge color="slate">{t.pos.shiftClosed}</Badge>
            </div>
            <div className="border-t border-b border-slate-200 dark:border-slate-800 py-2 space-y-1.5">
              <div className="flex justify-between"><span>{t.pos.totalSales}</span><span className="tabular-nums font-semibold">{formatCurrency(zReportData.grossSales, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalReturns}</span><span className="tabular-nums text-rose-600">{formatCurrency(zReportData.totalReturns, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.expectedCash}</span><span className="tabular-nums">{formatCurrency(zReportData.expectedCash, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.closingCash}</span><span className="tabular-nums">{formatCurrency(zReportData.actualCash ?? 0, currency, numLocale)}</span></div>
              <div className="flex justify-between font-bold"><span>{t.pos.discrepancy}</span><span className="tabular-nums">{formatCurrency(zReportData.discrepancy ?? 0, currency, numLocale)}</span></div>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => window.print()}>
                <Printer className="w-3.5 h-3.5" />
                {t.common.print}
              </Button>
              <Button size="sm" onClick={() => setCloseShiftModal(false)}>{t.common.close}</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* RECENT SALES, VOID & RETURN MODAL */}
      <Modal open={recentSalesModal} onClose={() => setRecentSalesModal(false)} title={t.pos.recentSales}>
        <div className="space-y-2 max-h-[60vh] overflow-y-auto text-xs">
          {recentSales.length === 0 ? (
            <p className="text-center text-slate-400 py-6">{t.common.noData}</p>
          ) : (
            recentSales.map((s) => (
              <div
                key={s.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-semibold flex items-center gap-2">
                    <span>{s.receiptNumber}</span>
                    <Badge
                      color={
                        s.status === 'VOIDED'
                          ? 'rose'
                          : s.status === 'RETURNED' || s.status === 'PARTIALLY_RETURNED'
                          ? 'amber'
                          : 'emerald'
                      }
                    >
                      {localizeStatus(s.status, locale)}
                    </Badge>
                  </div>
                  <div className="text-slate-400 mt-0.5">
                    {new Date(s.createdAt).toLocaleString(numLocale)} • {formatCurrency(s.totalAmount, currency, numLocale)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setReceiptSale(s)}
                    title={t.pos.receiptPreview}
                  >
                    <Printer className="w-3.5 h-3.5" />
                  </Button>
                  {canReturn && s.status !== 'VOIDED' && s.status !== 'RETURNED' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const initial: Record<string, string> = {};
                        s.items.forEach((it) => {
                          const rem = Number(it.quantity) - Number(it.returnedQty);
                          if (rem > 0) initial[it.productId] = String(rem);
                        });
                        setReturnQtys(initial);
                        setReturnReason('');
                        const firstMethod = (s.payments?.[0]?.method as PayMethod) || 'CASH';
                        setReturnMethod(firstMethod);
                        setReturnTarget(s);
                      }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {t.pos.returnSale}
                    </Button>
                  )}
                  {canVoid && s.status === 'COMPLETED' && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setVoidReason('');
                        setVoidTarget(s);
                      }}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {t.pos.voidSale}
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>

      {/* VOID SALE MODAL */}
      <Modal open={Boolean(voidTarget)} onClose={() => setVoidTarget(null)} title={t.pos.voidSale}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            voidMutation.mutate();
          }}
        >
          <p className="text-xs text-slate-500">
            {t.pos.voidConfirm} ({voidTarget?.receiptNumber})
          </p>
          <Input
            label={t.pos.voidReason}
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setVoidTarget(null)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" variant="danger" disabled={voidMutation.isPending}>
              {t.common.confirm}
            </Button>
          </div>
        </form>
      </Modal>

      {/* RETURN ITEMS MODAL */}
      <Modal open={Boolean(returnTarget)} onClose={() => setReturnTarget(null)} title={t.pos.returnSale}>
        {returnTarget && (
          <form
            className="space-y-3 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              returnMutation.mutate();
            }}
          >
            <div className="space-y-2">
              {returnTarget.items.map((it) => {
                const maxRem = Number(it.quantity) - Number(it.returnedQty);
                if (maxRem <= 0) return null;
                return (
                  <div key={it.id} className="flex items-center justify-between gap-2">
                    <span className="truncate flex-1">{it.productName || it.productId} ({maxRem})</span>
                    <input
                      type="number"
                      min={0}
                      max={maxRem}
                      value={returnQtys[it.productId] ?? '0'}
                      onChange={(e) =>
                        setReturnQtys((prev) => ({ ...prev, [it.productId]: e.target.value }))
                      }
                      className="w-20 rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-right tabular-nums"
                    />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium mb-1">{t.pos.returnDisposition}</label>
                <select
                  value={returnDisposition}
                  onChange={(e) => setReturnDisposition(e.target.value as 'RESTOCK' | 'WRITE_OFF')}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="RESTOCK">{t.pos.returnToStock}</option>
                  <option value="WRITE_OFF">{t.pos.writeOff}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t.pos.paymentMethod}</label>
                <select
                  value={returnMethod}
                  onChange={(e) => setReturnMethod(e.target.value as PayMethod)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  {(['CASH', 'CARD', 'PAYME', 'CLICK', 'UZUM', 'QR', 'BANK'] as PayMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {methodLabels[m]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <Input
              label={t.pos.returnReason}
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReturnTarget(null)}>
                {t.common.cancel}
              </Button>
              <Button type="submit" disabled={returnMutation.isPending}>
                {t.pos.returnConfirm}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* THERMAL RECEIPT PREVIEW MODAL */}
      <Modal open={Boolean(receiptSale)} onClose={() => setReceiptSale(null)} title={t.pos.receiptPreview}>
        {receiptSale && (
          <div className="space-y-3">
            <div
              className={`mx-auto p-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white text-slate-900 font-mono text-xs ${
                activeRegister?.receiptWidth === '58mm' ? 'max-w-[260px]' : 'max-w-[340px]'
              }`}
            >
              <div className="text-center border-b border-dashed border-slate-300 pb-2 mb-2">
                <div className="font-bold text-sm">
                  {activeRegister?.receiptHeader || profile?.organization.name}
                </div>
                <div className="text-[11px] text-slate-500">
                  {t.pos.receiptNumber}: {receiptSale.receiptNumber}
                </div>
                <div className="text-[11px] text-slate-500">
                  {new Date(receiptSale.createdAt).toLocaleString(numLocale)}
                </div>
                <div className="mt-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-sans font-semibold">
                  {t.pos.nonFiscalNotice}
                </div>
              </div>
              <div className="space-y-1 border-b border-dashed border-slate-300 pb-2 mb-2">
                {receiptSale.items.map((it) => (
                  <div key={it.id} className="flex justify-between gap-2">
                    <span className="truncate">
                      {it.productName || it.sku || it.productId} x{Number(it.quantity)}
                    </span>
                    <span className="tabular-nums shrink-0">
                      {formatCurrency(it.lineTotal, currency, numLocale)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span>{t.pos.subtotal}</span>
                  <span>{formatCurrency(receiptSale.subtotal, currency, numLocale)}</span>
                </div>
                {Number(receiptSale.discountAmount) > 0 && (
                  <div className="flex justify-between">
                    <span>{t.pos.discountAmount}</span>
                    <span>-{formatCurrency(receiptSale.discountAmount, currency, numLocale)}</span>
                  </div>
                )}
                {Number(receiptSale.taxAmount) > 0 && (
                  <div className="flex justify-between">
                    <span>{t.pos.tax}</span>
                    <span>{formatCurrency(receiptSale.taxAmount, currency, numLocale)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm pt-1 border-t border-dashed border-slate-300">
                  <span>{t.pos.totalAmount}</span>
                  <span>{formatCurrency(receiptSale.totalAmount, currency, numLocale)}</span>
                </div>
                <div className="pt-1">
                  {receiptSale.payments.map((p) => (
                    <div key={p.id} className="flex justify-between text-slate-600">
                      <span>{methodLabels[p.method as PayMethod] ?? p.method}</span>
                      <span>{formatCurrency(p.amount, currency, numLocale)}</span>
                    </div>
                  ))}
                </div>
                {Number(receiptSale.changeAmount) > 0 && (
                  <div className="flex justify-between">
                    <span>{t.pos.changeAmount}</span>
                    <span>{formatCurrency(receiptSale.changeAmount, currency, numLocale)}</span>
                  </div>
                )}
              </div>
              {activeRegister?.receiptFooter && (
                <div className="text-center text-[11px] text-slate-500 mt-3 pt-2 border-t border-dashed border-slate-300">
                  {activeRegister.receiptFooter}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => window.print()}>
                <Printer className="w-3.5 h-3.5" />
                {t.pos.printReceipt}
              </Button>
              <Button size="sm" onClick={() => setReceiptSale(null)}>{t.common.close}</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* KEYBOARD SHORTCUTS MODAL */}
      <Modal open={shortcutsModal} onClose={() => setShortcutsModal(false)} title={t.pos.shortcutsHelp}>
        <div className="space-y-2 text-xs">
          <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
            <span>{t.pos.scanBarcode}</span>
            <kbd className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono">F2</kbd>
          </div>
          <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
            <span>{t.pos.cashIn} / {t.pos.cashOut}</span>
            <kbd className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono">F4</kbd>
          </div>
          <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
            <span>{t.pos.splitPayment}</span>
            <kbd className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono">F8</kbd>
          </div>
          <div className="flex justify-between py-1">
            <span>{t.pos.completeSale} ({t.pos.cash})</span>
            <kbd className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono">F9</kbd>
          </div>
        </div>
      </Modal>

      {/* INLINE QUICK ADD CUSTOMER MODAL */}
      <Modal
        open={quickCustomerModal}
        onClose={() => setQuickCustomerModal(false)}
        title={t.uxExtra.quickAddCustomer}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createQuickCustomerMutation.mutate();
          }}
          className="space-y-3"
        >
          <Input
            label={t.common.name}
            value={quickCustomerName}
            onChange={(e) => setQuickCustomerName(e.target.value)}
            required
          />
          <Input
            label={t.employees.phone}
            placeholder="+998901234567"
            value={quickCustomerPhone}
            onChange={(e) => setQuickCustomerPhone(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setQuickCustomerModal(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" disabled={createQuickCustomerMutation.isPending}>
              {t.common.save}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
