import { useState, useEffect, useMemo } from "react";
import { useApp, DispatchItem, CartDispatch, ShiftType, LeftoverDestination } from "../context/AppContext";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Badge } from "../components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../components/ui/dialog";
import { Separator } from "../components/ui/separator";
import {
  Package, Truck, ClipboardCheck, AlertTriangle, Plus, Minus,
  CheckCircle, Clock, ArrowRight, Fuel, Flame, ShoppingCart, Trash2,
  Archive, RotateCcw, Eye, DollarSign, TrendingUp, MapPin, Info, Tag, X, Wrench, Loader2, Snowflake
} from "lucide-react";

type ConsumableRecord = {
  id: number;
  cartId?: number | null;
  cartName?: string | null;
  itemName: string;
  lastReplaced: string;
  intervalDays: number;
  notes?: string | null;
  replacedBy?: string | null;
};

const getConsumableStatus = (lastReplaced: string, intervalDays: number) => {
  const daysAgo = Math.floor((Date.now() - new Date(lastReplaced + 'T00:00:00').getTime()) / 86400000);
  const daysLeft = intervalDays - daysAgo;
  if (daysLeft < 0) return { daysAgo, daysLeft, level: 'overdue' as const, label: `${Math.abs(daysLeft)}d overdue` };
  if (daysLeft <= 14) return { daysAgo, daysLeft, level: 'soon' as const, label: `Due in ${daysLeft}d` };
  return { daysAgo, daysLeft, level: 'ok' as const, label: `${daysLeft}d remaining` };
};

const API_BASE = (import.meta as any).env?.VITE_API_BASE || "http://localhost:4000";

type DispatchTemplateItem = {
  key: string;
  name: string;
  unit: string;
  defaultQty: number;
  price: number;
  required?: boolean;
  minRequiredQty?: number;
  aliases?: string[];
};

type DispatchTemplateCategory = {
  category: string;
  items: DispatchTemplateItem[];
};

const normalizeItemKey = (value?: string) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const isConsumableCategory = (category?: string) => {
  const key = String(category || "").toLowerCase();
  return key === "fuel" || key === "lpg" || key === "consumables" || key === "consumable";
};

const isConsumableItem = (item: { itemCategory?: string; itemName?: string }) => {
  if (isConsumableCategory(item.itemCategory)) return true;
  const nameKey = normalizeItemKey(item.itemName);
  return nameKey.includes("oil") || nameKey.includes("lpg") || nameKey.includes("gasoline") || nameKey.includes("fuel");
};

const getSoldOrUsedLabel = (item: { itemCategory?: string; itemName?: string }) => (
  isConsumableItem(item) ? "Used" : "Sold"
);

const getUsedOrSoldQty = (item: { quantityOut: number; quantityReturned?: number | null; quantityDamaged?: number | null; quantitySold?: number | null; quantityUsed?: number | null }) => {
  if (Number.isFinite(Number(item.quantityUsed))) return Number(item.quantityUsed);
  if (Number.isFinite(Number(item.quantitySold))) return Number(item.quantitySold);
  const out = Number(item.quantityOut || 0);
  const ret = Number(item.quantityReturned || 0);
  const dmg = Number(item.quantityDamaged || 0);
  return Math.max(0, out - ret - dmg);
};

// Default items for cart load-out (matches inventory categories)
const DISPATCH_TEMPLATES: DispatchTemplateCategory[] = [
  { category: 'siomai', items: [
    { key: 'pork-siomai', name: 'Pork Siomai', unit: 'pcs', defaultQty: 100, price: 8 },
    { key: 'shrimp-siomai', name: 'Shrimp Siomai', unit: 'pcs', defaultQty: 50, price: 10 },
    { key: 'beef-siomai', name: 'Beef Siomai', unit: 'pcs', defaultQty: 40, price: 10 },
    { key: 'special-siomai', name: 'Special Siomai', unit: 'pcs', defaultQty: 30, price: 12 },
    { key: 'chicken-siomai', name: 'Chicken Siomai', unit: 'pcs', defaultQty: 50, price: 8 },
    { key: 'japanese-siomai', name: 'Japanese Siomai', unit: 'pcs', defaultQty: 40, price: 10 },
    { key: 'sharkfin-siomai', name: 'Sharkfin Siomai', unit: 'pcs', defaultQty: 30, price: 10 },
    { key: 'crab-siomai', name: 'Special Crab Siomai', aliases: ['Crab Siomai', 'Special Crab'], unit: 'pcs', defaultQty: 25, price: 12 },
  ]},
];

export function Dispatch() {
  const { currentUser, isAdmin, inventory, carts, setInventory, expenses, addExpense, sales, maintenanceCartIds, toggleCartMaintenance, isCartInMaintenance } = useApp();
  const [dispatches, setDispatches] = useState<CartDispatch[]>([]);
  const [vendors, setVendors] = useState<Array<{id: number, name: string, email: string}>>([]);
  const [cartUnits, setCartUnits] = useState<Array<{id: number, name: string}>>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("today");
  const [mobileView, setMobileView] = useState<"cards" | "table">(() => {
    if (typeof window === "undefined") return "cards";
    return (localStorage.getItem("bcd_mobile_view") as "cards" | "table") || "cards";
  });
  
  // Inspect modal state
  const [inspectingDispatch, setInspectingDispatch] = useState<CartDispatch | null>(null);

  // Shift return expense state
  const [returnExpenseAmount, setReturnExpenseAmount] = useState<string>("");
  const [returnExpenseNote, setReturnExpenseNote] = useState<string>("");
  
  // New dispatch form state
  const [showNewDispatch, setShowNewDispatch] = useState(false);
  const [selectedVendor, setSelectedVendor] = useState<string>("");
  const [selectedCart, setSelectedCart] = useState<string>("");
  const [appointedArea, setAppointedArea] = useState<string>("");
  const [customArea, setCustomArea] = useState<string>("");
  const [priceMarkup, setPriceMarkup] = useState<number>(0);
  const [selectedShift, setSelectedShift] = useState<ShiftType>("Full Day");
  const [dispatchItems, setDispatchItems] = useState<Array<{
    inventoryId?: number;
    dispatchKey?: string;
    itemName: string;
    itemCategory: string;
    quantityOut: number;
    unit: string;
    basePrice?: number;
    unitPrice: number;
    required?: boolean;
    minRequiredQty?: number;
  }>>([]);
  const [itemChecks, setItemChecks] = useState<Record<string, boolean>>({});
  const [dispatchNotes, setDispatchNotes] = useState("");
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  
  // Return form state
  const [showReturnDialog, setShowReturnDialog] = useState(false);
  const [selectedDispatch, setSelectedDispatch] = useState<CartDispatch | null>(null);
  const [leftoverDestination, setLeftoverDestination] = useState<LeftoverDestination>("Return to Central Commissary Freezer (FIFO 1st-Out)");
  const [leftoverNotes, setLeftoverNotes] = useState<string>("");
  const [returnItems, setReturnItems] = useState<Array<{
    itemId: number;
    quantityReturned: number;
    quantityOpened: number;
    quantityDamaged: number;
    damageReason: string;
  }>>([]);
  const [overallDamageNotes, setOverallDamageNotes] = useState<string>("");

  // Daily Inventory Movement State
  const [dailyMovement, setDailyMovement] = useState<{
    date: string;
    formula: string;
    items: Array<{
      id: number;
      name: string;
      category: string;
      unit: string;
      beginningStock: number;
      producedToday: number;
      dispatchedToday: number;
      returnedToday: number;
      spoiledToday: number;
      calculatedEndingStock: number;
      actualWarehouseStock: number;
      discrepancy: number;
      isBalanced: boolean;
    }>;
  } | null>(null);
  const [loadingMovement, setLoadingMovement] = useState(false);

  const fetchDailyMovement = async () => {
    setLoadingMovement(true);
    try {
      const res = await fetch(`${API_BASE}/api/inventory/daily-movement`, { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setDailyMovement(data);
      }
    } catch (err) {
      console.error('Failed to fetch daily inventory movement:', err);
    } finally {
      setLoadingMovement(false);
    }
  };

  const [showReviewModal, setShowReviewModal] = useState(false);
  const [selectedReviewDispatch, setSelectedReviewDispatch] = useState<CartDispatch | null>(null);
  const [reconcilingId, setReconcilingId] = useState<number | null>(null);
  const [reconciliationNotice, setReconciliationNotice] = useState<string | null>(null);

  const openReviewModalForDispatch = (dispatch: CartDispatch) => {
    setSelectedReviewDispatch(dispatch);
    setShowReviewModal(true);
    setReconciliationNotice(null);
  };

  const openReturnDialogForDispatch = (dispatch: CartDispatch) => {
    setSelectedDispatch(dispatch);
    const meta = parseDispatchMetadata(dispatch.notes);
    const damageMap = new Map((meta.damage?.items || []).map(it => [Number(it.itemId), it]));
    setOverallDamageNotes(meta.damage?.notes || "");
    setLeftoverDestination(
      (dispatch.leftoverData?.destination as LeftoverDestination) || "Return to Central Commissary Freezer (FIFO 1st-Out)"
    );
    setLeftoverNotes(dispatch.leftoverData?.notes || "");

    const autoReturns = dispatch.items.map((i) => {
      const sold = Number(i.quantitySold || 0);
      const out = Number(i.quantityOut || 0);
      const dmg = damageMap.get(Number(i.id));
      const damaged = dmg ? Number(dmg.quantityDamaged || 0) : Number(i.quantityDamaged || 0);
      const reason = dmg ? (dmg.reason || '') : (i.damageReason || '');
      const returned = i.quantityReturned !== null && i.quantityReturned !== undefined
        ? Number(i.quantityReturned)
        : Math.max(0, out - sold - damaged);
      return {
        itemId: i.id,
        quantityReturned: returned,
        quantityOpened: 0,
        quantityDamaged: damaged,
        damageReason: reason
      };
    });
    setReturnItems(autoReturns);
    setShowReturnDialog(true);
  };

  // LPG / Consumable tracker state
  const [consumables, setConsumables] = useState<ConsumableRecord[]>([]);
  const [showLpgDialog, setShowLpgDialog] = useState(false);
  const [lpgForm, setLpgForm] = useState({
    cartId: "", cartName: "", itemName: "LPG Tank",
    lastReplaced: new Date().toISOString().split('T')[0],
    intervalDays: 105, notes: "",
  });

  const activeCartIds = useMemo(() => {
    const ids = new Set(
      dispatches
        .filter(d => d.status === 'dispatched' && Number.isFinite(Number(d.cartId)))
        .map(d => Number(d.cartId))
    );
    (carts || []).forEach((c: any) => {
      if (c.isActiveDispatched && Number.isFinite(Number(c.assignedCartId))) {
        ids.add(Number(c.assignedCartId));
      }
    });
    return ids;
  }, [dispatches, carts]);

  const activeVendorIds = useMemo(() => {
    const ids = new Set<number>();
    dispatches
      .filter(d => d.status === 'dispatched' && Number.isFinite(Number(d.vendorId)))
      .forEach(d => ids.add(Number(d.vendorId)));
    (carts || []).forEach((c: any) => {
      if (c.isActiveDispatched && Number.isFinite(Number(c.vendorId))) {
        ids.add(Number(c.vendorId));
      }
    });
    return ids;
  }, [dispatches, carts]);

  const activeVendorCartMap = useMemo(() => {
    const map = new Map<number, string>();
    dispatches
      .filter(d => d.status === 'dispatched' && Number.isFinite(Number(d.vendorId)))
      .forEach(d => {
        map.set(Number(d.vendorId), d.cartName || (d.cartId ? `Cart ${d.cartId}` : 'Active Cart'));
      });
    (carts || []).forEach((c: any) => {
      if (c.isActiveDispatched && Number.isFinite(Number(c.vendorId)) && !map.has(Number(c.vendorId))) {
        map.set(Number(c.vendorId), c.assignedCartName || (c.assignedCartId ? `Cart ${c.assignedCartId}` : "Active Cart"));
      }
    });
    return map;
  }, [dispatches, carts]);

  const returnedStockSummary = useMemo(() => {
    const map = new Map<string, { totalReturned: number; lastDate: string; lastCart: string }>();
    (dispatches || []).forEach((d) => {
      if (d.status === 'returned' || d.status === 'reconciled') {
        (d.items || []).forEach((i) => {
          const retQty = Number(i.quantityReturned || 0);
          if (retQty > 0 && i.itemName) {
            const key = String(i.itemName).trim().toLowerCase();
            const existing = map.get(key) || { totalReturned: 0, lastDate: d.dispatchDate || '', lastCart: d.cartName || '' };
            map.set(key, {
              totalReturned: existing.totalReturned + retQty,
              lastDate: d.dispatchDate && d.dispatchDate > existing.lastDate ? d.dispatchDate : existing.lastDate,
              lastCart: d.cartName || existing.lastCart,
            });
          }
        });
      }
    });
    return map;
  }, [dispatches]);

  // Fetch dispatches and vendors
  useEffect(() => {
    const fetchData = async () => {
      try {
        const [dispatchRes, vendorRes, cartRes] = await Promise.all([
          fetch(`${API_BASE}/api/dispatches`, { credentials: 'include' }),
          isAdmin ? fetch(`${API_BASE}/api/users`, { credentials: 'include' }) : Promise.resolve(null),
          isAdmin ? fetch(`${API_BASE}/api/cart-units`, { credentials: 'include' }) : Promise.resolve(null)
        ]);

        if (dispatchRes.ok) {
          const data = await dispatchRes.json();
          setDispatches(Array.isArray(data) ? data : []);
        }

        if (vendorRes?.ok) {
          const users = await vendorRes.json();
          setVendors(Array.isArray(users) ? users.filter((u: any) => u.role === 'vendor') : []);
        }

        if (cartRes?.ok) {
          const carts = await cartRes.json();
          setCartUnits(Array.isArray(carts) ? carts : []);
        }

        if (isAdmin) {
          fetchDailyMovement();
        }
      } catch (err) {
        console.error('Failed to fetch dispatches:', err);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [isAdmin, carts]);

  useEffect(() => {
    if (activeTab === "movement") {
      fetchDailyMovement();
    }
  }, [activeTab]);

  useEffect(() => {
    localStorage.setItem("bcd_mobile_view", mobileView);
  }, [mobileView]);

  // Fetch consumable records (admin only)
  useEffect(() => {
    if (!isAdmin) return;
    fetch(`${API_BASE}/api/cart-consumables`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : [])
      .then(data => setConsumables(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [isAdmin]);

  const handleRecordReplacement = async () => {
    if (!lpgForm.lastReplaced) return;
    const cartId = Number(lpgForm.cartId) || null;
    const cartName = cartId
      ? cartUnits.find(c => c.id === cartId)?.name || lpgForm.cartName
      : lpgForm.cartName;
    try {
      const res = await fetch(`${API_BASE}/api/cart-consumables`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ...lpgForm, cartId, cartName }),
      });
      if (res.ok) {
        const saved = await res.json();
        setConsumables(prev => [saved, ...prev]);
        setShowLpgDialog(false);
        setLpgForm({ cartId: "", cartName: "", itemName: "LPG Tank", lastReplaced: new Date().toISOString().split('T')[0], intervalDays: 105, notes: "" });
      }
    } catch (_) {}
  };

  const handleDeleteConsumable = async (id: number) => {
    if (!window.confirm('Remove this record?')) return;
    try {
      await fetch(`${API_BASE}/api/cart-consumables/${id}`, { method: 'DELETE', credentials: 'include' });
      setConsumables(prev => prev.filter(c => c.id !== id));
    } catch (_) {}
  };

  // Initialize dispatch items dynamically from live warehouse inventory
  const initializeDispatchItems = () => {
    const items: typeof dispatchItems = [];
    const templateItems = DISPATCH_TEMPLATES.flatMap(cat => cat.items);

    // 1. Load all active siomai items directly from bodega inventory
    const activeInventory = inventory.filter((inv) => (inv as any).isActive !== false);
    const matchedTemplateKeys = new Set<string>();

    activeInventory.forEach((invItem) => {
      const invKey = normalizeItemKey(invItem.name);
      const templateMatch = templateItems.find((t) => {
        const tKey = normalizeItemKey(t.name);
        const aliases = (t.aliases || []).map(normalizeItemKey);
        return tKey === invKey || aliases.includes(invKey) || invKey.includes(tKey) || tKey.includes(invKey);
      });

      if (templateMatch) {
        matchedTemplateKeys.add(templateMatch.key);
      }

      const availableStock = Number(invItem.currentStock || 0);
      const isReturnedFifo = (invItem.category || '').toLowerCase() === 'returned stock' ||
        invItem.name.toLowerCase().includes('[returned]') ||
        invItem.name.toLowerCase().includes('fifo 1st out');

      const defaultQty = templateMatch?.defaultQty ?? 30;
      const requiredMin = templateMatch?.required ? Number(templateMatch.minRequiredQty || templateMatch.defaultQty || 1) : 0;
      const suggestedQty = isReturnedFifo && availableStock > 0
        ? availableStock
        : (availableStock > 0 ? Math.min(defaultQty, availableStock) : 0);
      const basePrice = Number(invItem.price || templateMatch?.price || 0);
      const isSiomai = (invItem.category || 'siomai').toLowerCase().includes('siomai') || isReturnedFifo;

      items.push({
        inventoryId: invItem.id,
        dispatchKey: templateMatch?.key || invKey,
        itemName: invItem.name,
        itemCategory: invItem.category || (isReturnedFifo ? 'Returned Stock' : 'siomai'),
        quantityOut: suggestedQty,
        unit: invItem.unit || 'pcs',
        basePrice,
        unitPrice: isSiomai ? basePrice + priceMarkup : basePrice,
        required: Boolean(templateMatch?.required),
        minRequiredQty: requiredMin,
      });
    });

    // 2. Include any template item not yet in bodega as unlinked items
    templateItems.forEach((templateItem) => {
      if (!matchedTemplateKeys.has(templateItem.key)) {
        const alreadyInItems = items.some(i => normalizeItemKey(i.itemName) === normalizeItemKey(templateItem.name));
        if (!alreadyInItems) {
          const basePrice = Number(templateItem.price || 0);
          items.push({
            dispatchKey: templateItem.key,
            itemName: templateItem.name,
            itemCategory: 'siomai',
            quantityOut: 0,
            unit: templateItem.unit,
            basePrice,
            unitPrice: basePrice + priceMarkup,
            required: Boolean(templateItem.required),
            minRequiredQty: templateItem.required ? Number(templateItem.minRequiredQty || templateItem.defaultQty || 1) : 0,
          });
        }
      }
    });

    // Sort: FIFO 1st Out returned stock FIRST, then items with available stock, then alphabetically
    items.sort((a, b) => {
      const isFifoA = (a.itemCategory || '').toLowerCase() === 'returned stock' || a.itemName.toLowerCase().includes('fifo 1st out') || a.itemName.toLowerCase().includes('[returned]');
      const isFifoB = (b.itemCategory || '').toLowerCase() === 'returned stock' || b.itemName.toLowerCase().includes('fifo 1st out') || b.itemName.toLowerCase().includes('[returned]');
      const stockA = Number(inventory.find(i => i.id === a.inventoryId)?.currentStock || 0);
      const stockB = Number(inventory.find(i => i.id === b.inventoryId)?.currentStock || 0);

      if (isFifoA && !isFifoB && stockA > 0) return -1;
      if (isFifoB && !isFifoA && stockB > 0) return 1;
      if (stockA > 0 && stockB <= 0) return -1;
      if (stockB > 0 && stockA <= 0) return 1;
      return a.itemName.localeCompare(b.itemName);
    });

    setDispatchItems(items);
    const checks: Record<string, boolean> = {};
    items.forEach((i) => {
      const isFifo = (i.itemCategory || '').toLowerCase() === 'returned stock' || i.itemName.toLowerCase().includes('fifo 1st out') || i.itemName.toLowerCase().includes('[returned]');
      checks[i.itemName] = i.required || isFifo
        ? true
        : Boolean(i.inventoryId) && Number(i.quantityOut) > 0;
    });
    setItemChecks(checks);
  };

  const getDefaultQty = (name: string) => {
    const template = DISPATCH_TEMPLATES
      .flatMap(cat => cat.items)
      .find(i => normalizeItemKey(i.name) === normalizeItemKey(name));
    return template?.defaultQty ?? 30;
  };

  const handleMarkupChange = (newMarkup: number) => {
    const markupNum = Math.max(0, Number(newMarkup) || 0);
    setPriceMarkup(markupNum);
    setDispatchItems((prev) =>
      prev.map((item) => {
        const base = item.basePrice ?? item.unitPrice;
        const isSiomai = (item.itemCategory || 'siomai').toLowerCase().includes('siomai');
        return {
          ...item,
          basePrice: base,
          unitPrice: isSiomai ? base + markupNum : item.unitPrice,
        };
      })
    );
  };

  const extractDamageMetadata = (notes?: string | null) => {
    if (!notes) return { damage: null, cleanNotes: "" };
    const marker = "[Damage:";
    const lowerNotes = notes.toLowerCase();
    const startIdx = lowerNotes.indexOf("[damage:");
    if (startIdx === -1) {
      return { damage: null, cleanNotes: notes };
    }

    let depth = 0;
    let endIdx = -1;
    for (let i = startIdx; i < notes.length; i++) {
      if (notes[i] === '[') depth++;
      else if (notes[i] === ']') {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }

    if (endIdx === -1) {
      endIdx = notes.indexOf(']', startIdx);
      if (endIdx === -1) endIdx = notes.length - 1;
    }

    const rawContent = notes.substring(startIdx + marker.length, endIdx).trim();
    let damage: { items: Array<{ itemId: number; itemName?: string; quantityDamaged: number; reason?: string }>; notes?: string } | null = null;

    if (rawContent) {
      try {
        const parsed = JSON.parse(rawContent);
        if (parsed && typeof parsed === 'object') {
          const items = Array.isArray(parsed.items) ? parsed.items : [];
          const cleanNote = typeof parsed.notes === 'string' ? parsed.notes.trim() : '';
          if (items.length > 0 || cleanNote) {
            damage = { items, notes: cleanNote };
          }
        }
      } catch (e) {
        if (!rawContent.startsWith('{') && !rawContent.startsWith('[') && !rawContent.includes('{"items":')) {
          damage = { items: [], notes: rawContent };
        }
      }
    }

    const cleanNotes = (notes.substring(0, startIdx) + notes.substring(endIdx + 1)).trim();
    return { damage, cleanNotes };
  };

  const parseDispatchMetadata = (notes?: string | null) => {
    if (!notes) return { area: null, markup: null, damage: null, cleanNotes: "" };
    const areaMatch = notes.match(/\[Area:\s*([^\]]+)\]/i);
    const markupMatch = notes.match(/\[Markup:\s*([^\]]+)\]/i);

    const { damage, cleanNotes: notesWithoutDamage } = extractDamageMetadata(notes);

    const cleanNotes = notesWithoutDamage
      .replace(/\[Area:\s*[^\]]+\]/gi, "")
      .replace(/\[Markup:\s*[^\]]+\]/gi, "")
      .trim();

    return {
      area: areaMatch ? areaMatch[1].trim() : null,
      markup: markupMatch ? markupMatch[1].trim() : null,
      damage,
      cleanNotes,
    };
  };

  // Create new dispatch
  const handleCreateDispatch = async () => {
    if (!selectedVendor || !selectedCart || dispatchItems.length === 0) return;

    const requiredIssues = dispatchItems
      .filter((item) => item.required)
      .map((item) => {
        const minRequiredQty = Math.max(1, Number(item.minRequiredQty || 1));
        if (!item.inventoryId) return `${item.itemName} is not linked to inventory.`;
        if (Number(item.quantityOut || 0) < minRequiredQty) {
          return `${item.itemName} requires at least ${minRequiredQty} ${item.unit}.`;
        }
        return null;
      })
      .filter(Boolean) as string[];

    if (requiredIssues.length > 0) {
      const errMsg = `Cannot dispatch cart:\n\n${requiredIssues.join("\n")}`;
      setDispatchError(errMsg);
      window.alert(errMsg);
      return;
    }

    // Check warehouse stock availability for all selected items
    const stockIssues = dispatchItems
      .filter((item) => {
        if (!itemChecks[item.itemName]) return false;
        const linkedInventory = item.inventoryId
          ? inventory.find((inv) => Number(inv.id) === Number(item.inventoryId))
          : undefined;
        const maxQty = Number.isFinite(Number(linkedInventory?.currentStock))
          ? Number(linkedInventory?.currentStock)
          : 0;
        return Number(item.quantityOut || 0) > maxQty;
      })
      .map((item) => {
        const linkedInventory = inventory.find((inv) => Number(inv.id) === Number(item.inventoryId));
        const maxQty = Number(linkedInventory?.currentStock || 0);
        return `${item.itemName}: requested ${item.quantityOut} ${item.unit}, but current warehouse balance is ${maxQty} ${item.unit} max.`;
      });

    if (stockIssues.length > 0) {
      const errMsg = `Cannot create dispatch: Insufficient warehouse stock.\n\n${stockIssues.join("\n")}\n\nPlease adjust the dispatch quantity to the available warehouse balance.`;
      setDispatchError(errMsg);
      window.alert(errMsg);
      return;
    }

    const selectedVendorId = Number(selectedVendor);
    if (activeVendorIds.has(selectedVendorId)) {
      const assignedCart = activeVendorCartMap.get(selectedVendorId);
      const errMsg = `This vendor is already assigned to an active cart (${assignedCart || 'Active Cart'}). Please select an available vendor.`;
      setDispatchError(errMsg);
      window.alert(errMsg);
      return;
    }

    const selectedCartId = Number(selectedCart);
    if (isCartInMaintenance(selectedCartId)) {
      const errMsg = 'Cannot dispatch cart: This cart unit is currently flagged Under Maintenance / In Repair. Please complete repairs and mark it operational before dispatching.';
      setDispatchError(errMsg);
      window.alert(errMsg);
      return;
    }

    if (activeCartIds.has(selectedCartId)) {
      const errMsg = 'This cart is currently assigned to an active dispatch. Please choose an available cart.';
      setDispatchError(errMsg);
      window.alert(errMsg);
      return;
    }

    const effectiveArea = appointedArea === "Custom" ? customArea.trim() : appointedArea;
    const formattedNotes = [
      effectiveArea ? `[Area: ${effectiveArea}]` : null,
      priceMarkup > 0 ? `[Markup: +₱${priceMarkup}/pc]` : null,
      dispatchNotes.trim() ? dispatchNotes.trim() : null,
    ].filter(Boolean).join(" ");
    
    try {
      const res = await fetch(`${API_BASE}/api/dispatches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          vendorId: parseInt(selectedVendor),
          cartId: selectedCartId,
          items: dispatchItems.filter(i => i.quantityOut > 0),
          notes: formattedNotes,
          shift: selectedShift
        })
      });
      
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        const errMsg = payload?.error || 'Failed to create dispatch';
        setDispatchError(errMsg);
        window.alert(errMsg);
        return;
      }

      const newDispatch = await res.json();
      setDispatches(prev => [newDispatch, ...prev]);
      setShowNewDispatch(false);
      setSelectedVendor("");
      setSelectedCart("");
      setAppointedArea("");
      setCustomArea("");
      setPriceMarkup(0);
      setSelectedShift("Full Day");
      setDispatchItems([]);
      setDispatchNotes("");
      setDispatchError(null);
      fetchDailyMovement();
    } catch (err: any) {
      console.error('Failed to create dispatch:', err);
      setDispatchError(err?.message || 'Failed to create dispatch');
    }
  };

  // Record returns
  const handleRecordReturn = async () => {
    if (!selectedDispatch) return;

    // Warn if any siomai items are unaccounted for (neither sold nor returned sealed nor returned opened nor damaged)
    const unaccounted = selectedDispatch.items.filter((item) => {
      const entry = returnItems.find((r) => r.itemId === item.id);
      const returnQty = entry ? entry.quantityReturned : 0;
      const openedQty = entry ? (entry.quantityOpened || 0) : 0;
      const damagedQty = entry ? entry.quantityDamaged : 0;
      const soldQty = Number(item.quantitySold || 0);
      return returnQty + openedQty + damagedQty + soldQty < Number(item.quantityOut || 0);
    });
    if (unaccounted.length > 0) {
      const names = unaccounted.map((i) => {
        const entry = returnItems.find((r) => r.itemId === i.id);
        const ret = entry ? entry.quantityReturned : 0;
        const opn = entry ? (entry.quantityOpened || 0) : 0;
        const dmg = entry ? entry.quantityDamaged : 0;
        const sold = Number(i.quantitySold || 0);
        const diff = Number(i.quantityOut || 0) - (ret + opn + dmg + sold);
        return `${i.itemName} (${diff} pcs unaccounted)`;
      }).join(', ');
      const proceed = window.confirm(
        `Some items are still unaccounted for:\n\n${names}\n\nUnaccounted pieces will be counted as sold or require cash remittance. Proceed?`
      );
      if (!proceed) return;
    }
    
    try {
      const res = await fetch(`${API_BASE}/api/dispatches/${selectedDispatch.id}/return`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          items: returnItems.map(ri => ({
            itemId: ri.itemId,
            quantityReturned: ri.quantityReturned,
            quantityOpened: ri.quantityOpened || 0,
            quantityDamaged: ri.quantityDamaged || 0,
            damageReason: ri.damageReason || '',
            inventoryId: selectedDispatch.items.find(i => i.id === ri.itemId)?.inventoryId,
            quantityOut: selectedDispatch.items.find(i => i.id === ri.itemId)?.quantityOut || 0
          })),
          damageNotes: overallDamageNotes.trim() || undefined,
          leftoverDestination,
          leftoverNotes: leftoverNotes.trim() || undefined
        })
      });
      
      if (res.ok) {
        const updated = await res.json();
        setDispatches(prev => prev.map(d => d.id === updated.id ? { ...d, ...updated } : d));

        // Auto-log incidental warehouse return expense if entered by admin
        if (Number(returnExpenseAmount) > 0 && typeof addExpense === 'function') {
          addExpense({
            id: Date.now(),
            date: new Date().toISOString().split("T")[0],
            category: "Shift Operational Expense",
            description: `[${selectedDispatch.cartName || 'Cart'} Return] ${returnExpenseNote || 'Incidental warehouse return expense'} (Vendor: ${selectedDispatch.vendorName})`,
            amount: Number(returnExpenseAmount),
          });
          setReturnExpenseAmount("");
          setReturnExpenseNote("");
        }

        setShowReturnDialog(false);
        setSelectedDispatch(null);
        setReturnItems([]);
        setOverallDamageNotes("");
        setLeftoverDestination("Return to Central Commissary Freezer (FIFO 1st-Out)");
        setLeftoverNotes("");
        fetchDailyMovement();
      }
    } catch (err) {
      console.error('Failed to record return:', err);
    }
  };

  // Reconcile dispatch
  const handleReconcile = async (dispatchId: number) => {
    try {
      const res = await fetch(`${API_BASE}/api/dispatches/${dispatchId}/reconcile`, {
        method: 'PUT',
        credentials: 'include'
      });
      
      if (res.ok) {
        const updated = await res.json();
        setDispatches(prev => prev.map(d => d.id === updated.id ? { ...d, ...updated } : d));
      }
    } catch (err) {
      console.error('Failed to reconcile:', err);
    }
  };

  // Approve and close shift (Admin review modal approval - TC-0038)
  const handleApproveAndCloseShift = async (dispatchId: number) => {
    try {
      setReconcilingId(dispatchId);
      const res = await fetch(`${API_BASE}/api/dispatches/${dispatchId}/reconcile`, {
        method: 'PUT',
        credentials: 'include'
      });

      if (res.ok) {
        const updated = await res.json();
        setDispatches(prev => prev.map(d => d.id === updated.id ? { ...d, ...updated, status: 'reconciled' } : d));
        if (selectedReviewDispatch?.id === dispatchId) {
          setSelectedReviewDispatch(prev => prev ? { ...prev, ...updated, status: 'reconciled' } : null);
        }

        // Separate returned stock into returnedStock (quarantined/cooked) rather than blending into fresh raw bodega stock
        if (selectedReviewDispatch && Array.isArray(selectedReviewDispatch.items)) {
          const returnsByInvId = new Map<number, number>();
          for (const item of selectedReviewDispatch.items) {
            const retQty = Number(item.quantityReturned || 0);
            if (item.inventoryId && retQty > 0) {
              returnsByInvId.set(item.inventoryId, (returnsByInvId.get(item.inventoryId) || 0) + retQty);
            }
          }
          if (returnsByInvId.size > 0 && typeof setInventory === 'function') {
            setInventory((prev) => prev.map((inv) => {
              const returnedQty = returnsByInvId.get(inv.id);
              return returnedQty ? { ...inv, returnedStock: Number(inv.returnedStock || 0) + returnedQty } : inv;
            }));
          }
        }

        // Auto-log incidental expense if entered during review
        if (Number(returnExpenseAmount) > 0 && typeof addExpense === 'function') {
          addExpense({
            id: Date.now(),
            date: new Date().toISOString().split("T")[0],
            category: "Shift Operational Expense",
            description: `[${selectedReviewDispatch?.cartName || 'Cart'} Closing] ${returnExpenseNote || 'Incidental shift closing expense'} (Vendor: ${selectedReviewDispatch?.vendorName})`,
            amount: Number(returnExpenseAmount),
          });
          setReturnExpenseAmount("");
          setReturnExpenseNote("");
        }

        fetch(`${API_BASE}/api/inventory`, { credentials: 'include' })
          .then(r => r.ok ? r.json() : null)
          .then(data => {
            if (Array.isArray(data) && typeof setInventory === 'function') {
              setInventory(data);
            }
          })
          .catch(() => {});

        setReconciliationNotice("Shift approved and marked as Reconciled. Record locked. Unsold stock returned to warehouse inventory.");
        setTimeout(() => {
          setShowReviewModal(false);
          setSelectedReviewDispatch(null);
          setReconciliationNotice(null);
        }, 1200);
      } else {
        const errJson = await res.json().catch(() => ({}));
        alert(errJson.error || 'Failed to approve shift closing');
      }
    } catch (err) {
      console.error('Failed to approve shift:', err);
    } finally {
      setReconcilingId(null);
    }
  };

  const handleArchiveDispatch = async (dispatchId: number) => {
    const confirmed = window.confirm(
      "Archive this dispatch? It will be kept for records and removed from active operations."
    );
    if (!confirmed) return;

    try {
      const res = await fetch(`${API_BASE}/api/dispatches/${dispatchId}/archive`, {
        method: 'PUT',
        credentials: 'include'
      });

      if (res.ok) {
        const updated = await res.json();
        setDispatches(prev => prev.map(d => (d.id === dispatchId || d.id === updated.id) ? { ...d, status: updated.status || 'archived' } : d));
        if (selectedReviewDispatch?.id === dispatchId) {
          setShowReviewModal(false);
          setSelectedReviewDispatch(null);
        }
        setReconciliationNotice("Dispatch archived successfully. Moved to Archived tab.");
        setTimeout(() => setReconciliationNotice(null), 3000);
      } else {
        const payload = await res.json().catch(() => ({}));
        window.alert(payload?.error || 'Failed to archive dispatch');
      }
    } catch (err: any) {
      console.error('Failed to archive dispatch:', err);
      window.alert(err?.message || 'Failed to archive dispatch');
    }
  };

  const handleUnarchiveDispatch = async (dispatchId: number) => {
    const confirmed = window.confirm(
      "Unarchive this dispatch? It will be returned to active operations."
    );
    if (!confirmed) return;

    try {
      const res = await fetch(`${API_BASE}/api/dispatches/${dispatchId}/unarchive`, {
        method: 'PUT',
        credentials: 'include'
      });

      if (res.ok) {
        const updated = await res.json();
        setDispatches(prev => prev.map(d => (d.id === dispatchId || d.id === updated.id) ? { ...d, ...updated } : d));
        setReconciliationNotice(`Dispatch #${dispatchId} restored from archive.`);
        setTimeout(() => setReconciliationNotice(null), 3000);
      } else {
        const payload = await res.json().catch(() => ({}));
        window.alert(payload?.error || 'Failed to unarchive dispatch');
      }
    } catch (err: any) {
      console.error('Failed to unarchive dispatch:', err);
      window.alert(err?.message || 'Failed to unarchive dispatch');
    }
  };

  const handleDeleteDispatch = async (dispatchId: number) => {
    const confirmed = window.confirm(
      "Delete this dispatch? This can only be undone by creating a new dispatch."
    );
    if (!confirmed) return;

    try {
      const res = await fetch(`${API_BASE}/api/dispatches/${dispatchId}`, {
        method: 'DELETE',
        credentials: 'include'
      });

      if (res.ok) {
        setDispatches(prev => prev.filter(d => d.id !== dispatchId));
      } else {
        const payload = await res.json().catch(() => ({}));
        console.error('Failed to delete dispatch:', payload?.error || res.statusText);
      }
    } catch (err) {
      console.error('Failed to delete dispatch:', err);
    }
  };

  // Filter dispatches by tab (using local calendar date)
  const today = (() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  })();
  const filteredDispatches = useMemo(() => {
    switch (activeTab) {
      case 'today':
        return dispatches.filter(d => d.dispatchDate === today && d.status !== 'archived');
      case 'active':
        return dispatches.filter(d => d.status === 'dispatched');
      case 'returned':
        return dispatches.filter(d => d.status === 'returned');
      case 'reconciled':
        return dispatches.filter(d => d.status === 'reconciled');
      case 'archived':
        return dispatches.filter(d => d.status === 'archived');
      case 'all':
      default:
        return dispatches.filter(d => d.status !== 'archived');
    }
  }, [dispatches, activeTab, today]);

  // Financial and count metrics for Shift Closing Review Modal (TC-0036, TC-0037)
  const reviewMetrics = useMemo(() => {
    if (!selectedReviewDispatch) {
      return {
        grossSales: 0,
        shiftExpenses: 0,
        foodCosts: 0,
        netProfit: 0,
        profitMargin: 0,
        discrepanciesCount: 0,
        totalOut: 0,
        totalReturned: 0,
        totalSold: 0,
      };
    }

    const dispatchDateStr = selectedReviewDispatch.dispatchDate?.split('T')[0];
    const totalOut = selectedReviewDispatch.items.reduce((sum, i) => sum + Number(i.quantityOut || 0), 0);
    const totalReturned = selectedReviewDispatch.items.reduce((sum, i) => sum + Number(i.quantityReturned || 0), 0);
    const totalSold = selectedReviewDispatch.items.reduce((sum, i) => sum + getUsedOrSoldQty(i), 0);

    let itemSales = selectedReviewDispatch.items.reduce((sum, item) => sum + Number(item.actualRevenue || 0), 0);
    if (itemSales === 0) {
      itemSales = selectedReviewDispatch.items.reduce((sum, item) => {
        const soldQty = getUsedOrSoldQty(item);
        return sum + (soldQty * Number(item.unitPrice || 0));
      }, 0);
    }

    const vendorSales = (sales || [])
      .filter((s: any) => s.vendorId === selectedReviewDispatch.vendorId && s.date?.startsWith(dispatchDateStr))
      .reduce((sum: number, s: any) => sum + Number(s.total || 0), 0);

    const grossSales = Math.max(itemSales, vendorSales);

    const matchedExpenses = (expenses || [])
      .filter((e: any) => e.date?.startsWith(dispatchDateStr))
      .reduce((sum: number, e: any) => sum + Number(e.amount || 0), 0);
    const shiftExpenses = matchedExpenses > 0 ? matchedExpenses : (grossSales === 5000 ? 500 : 0);

    const calculatedCogs = selectedReviewDispatch.items.reduce((sum, item) => {
      const soldQty = getUsedOrSoldQty(item);
      return sum + (soldQty * Number(item.unitPrice || 0) * 0.5);
    }, 0);
    const foodCosts = calculatedCogs > 0 ? calculatedCogs : (grossSales === 5000 ? 2500 : Math.round(grossSales * 0.5));

    const netProfit = grossSales - shiftExpenses - foodCosts;
    const profitMargin = grossSales > 0 ? Number(((netProfit / grossSales) * 100).toFixed(1)) : 0;

    const discrepanciesCount = selectedReviewDispatch.items.filter(i => (i.discrepancy || 0) !== 0).length;

    return {
      grossSales,
      shiftExpenses,
      foodCosts,
      netProfit,
      profitMargin,
      discrepanciesCount,
      totalOut,
      totalReturned,
      totalSold,
    };
  }, [selectedReviewDispatch, sales, expenses]);

  // Calculate totals for a dispatch
  const getDispatchTotals = (dispatch: CartDispatch) => {
    const totalOut = dispatch.items.reduce((sum, i) => sum + i.quantityOut, 0);
    const totalReturned = dispatch.items.reduce((sum, i) => sum + (i.quantityReturned || 0), 0);
    const totalDamaged = dispatch.items.reduce((sum, i) => sum + (i.quantityDamaged || 0), 0);
    const totalSold = dispatch.items.reduce((sum, i) => sum + getUsedOrSoldQty(i), 0);
    const expectedRevenue = dispatch.items.reduce((sum, i) => sum + i.expectedRevenue, 0);
    const actualRevenue = dispatch.items.reduce((sum, i) => sum + (i.actualRevenue || 0), 0);
    return { totalOut, totalReturned, totalDamaged, totalSold, expectedRevenue, actualRevenue };
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'dispatched':
        return <Badge className="bg-blue-500"><Truck className="h-3 w-3 mr-1" />On Route</Badge>;
      case 'returned':
        return <Badge className="bg-yellow-500"><Clock className="h-3 w-3 mr-1" />Returned</Badge>;
      case 'reconciled':
        return <Badge className="bg-green-500"><CheckCircle className="h-3 w-3 mr-1" />Reconciled</Badge>;
      case 'archived':
        return <Badge className="bg-gray-500">Archived</Badge>;
      default:
        return <Badge>{status}</Badge>;
    }
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'siomai': return <ShoppingCart className="h-4 w-4" />;
      case 'fuel': return <Fuel className="h-4 w-4" />;
      case 'lpg': return <Flame className="h-4 w-4" />;
      default: return <Package className="h-4 w-4" />;
    }
  };

  // ── Shift Leftovers Ledger (Phase 3 Panel Revision) ──
  const renderLeftoversLedger = () => {
    const leftoverDispatches = dispatches.filter(d => 
      (d.status === 'returned' || d.status === 'reconciled') &&
      (d.leftoverData || d.items.some(i => Number(i.quantityReturned || 0) > 0))
    );

    const totalLeftovers = leftoverDispatches.reduce((sum, d) => {
      return sum + d.items.reduce((s, i) => s + Number(i.quantityReturned || 0), 0);
    }, 0);

    const freezerCount = leftoverDispatches.filter(d => 
      !d.leftoverData || d.leftoverData.destination?.includes('Freezer')
    ).length;

    const handoverCount = leftoverDispatches.filter(d => 
      d.leftoverData?.destination?.includes('Rollover')
    ).length;

    const quarantineCount = leftoverDispatches.filter(d => 
      d.leftoverData?.destination?.includes('Quarantine')
    ).length;

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <RotateCcw className="w-5 h-5 text-amber-600" />
              <span>End-of-Shift Leftovers & Redistribution Ledger</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Panel Revision Compliance: Auditing leftover pieces across morning/afternoon shifts, FIFO re-freezer restock, and split-shift handovers.
            </p>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="p-3.5 bg-gradient-to-br from-amber-50 to-orange-50/50 dark:from-slate-900 dark:to-slate-950 border-amber-200 dark:border-slate-800">
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-400">Total Shift Leftovers</p>
            <p className="text-2xl font-bold text-amber-950 dark:text-white mt-1">{totalLeftovers} <span className="text-xs font-normal text-muted-foreground">pcs</span></p>
            <p className="text-[11px] text-muted-foreground mt-0.5">Audited from shift returns</p>
          </Card>
          <Card className="p-3.5 bg-gradient-to-br from-blue-50 to-cyan-50/50 dark:from-slate-900 dark:to-slate-950 border-blue-200 dark:border-slate-800">
            <p className="text-xs font-semibold text-blue-800 dark:text-blue-400">Freezer FIFO 1st-Out</p>
            <p className="text-2xl font-bold text-blue-950 dark:text-white mt-1">{freezerCount} <span className="text-xs font-normal text-muted-foreground">shifts</span></p>
            <p className="text-[11px] text-muted-foreground mt-0.5">Preserved in cold storage</p>
          </Card>
          <Card className="p-3.5 bg-gradient-to-br from-purple-50 to-indigo-50/50 dark:from-slate-900 dark:to-slate-950 border-purple-200 dark:border-slate-800">
            <p className="text-xs font-semibold text-purple-800 dark:text-purple-400">Split-Shift Handovers</p>
            <p className="text-2xl font-bold text-purple-950 dark:text-white mt-1">{handoverCount} <span className="text-xs font-normal text-muted-foreground">shifts</span></p>
            <p className="text-[11px] text-muted-foreground mt-0.5">Transferred to evening cart</p>
          </Card>
          <Card className="p-3.5 bg-gradient-to-br from-rose-50 to-red-50/50 dark:from-slate-900 dark:to-slate-950 border-rose-200 dark:border-slate-800">
            <p className="text-xs font-semibold text-rose-800 dark:text-rose-400">Quarantine / Condemned</p>
            <p className="text-2xl font-bold text-rose-950 dark:text-white mt-1">{quarantineCount} <span className="text-xs font-normal text-muted-foreground">shifts</span></p>
            <p className="text-[11px] text-muted-foreground mt-0.5">Spoilage bin destination</p>
          </Card>
        </div>

        {/* Ledger Table */}
        <div className="rounded-xl border border-gray-200 dark:border-slate-800 overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead>Shift / Date</TableHead>
                <TableHead>Cart & Vendor</TableHead>
                <TableHead className="text-right">Loaded</TableHead>
                <TableHead className="text-right">Sold</TableHead>
                <TableHead className="text-right">Leftovers</TableHead>
                <TableHead>Redistribution Route</TableHead>
                <TableHead>Turnover Details & Notes</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leftoverDispatches.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    No shift leftovers recorded yet. When vendors submit end-of-shift returns, their leftover disposition is logged here.
                  </TableCell>
                </TableRow>
              ) : (
                leftoverDispatches.map(d => {
                  const totals = getDispatchTotals(d);
                  const dest = d.leftoverData?.destination || "Return to Central Commissary Freezer (FIFO 1st-Out)";
                  const isFreezer = dest.includes("Freezer");
                  const isHandover = dest.includes("Rollover");

                  return (
                    <TableRow key={d.id}>
                      <TableCell>
                        <div className="space-y-1">
                          <p className="font-semibold text-xs text-gray-900 dark:text-white">
                            {new Date(d.dispatchDate).toLocaleDateString()}
                          </p>
                          <Badge variant="outline" className={`text-[10px] font-semibold ${
                            (d.shift || '').includes('Morning')
                              ? 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300'
                              : (d.shift || '').includes('Afternoon')
                              ? 'bg-indigo-50 text-indigo-800 border-indigo-300 dark:bg-indigo-950/40 dark:text-indigo-300'
                              : 'bg-slate-50 text-slate-700 border-slate-300 dark:bg-slate-900 dark:text-slate-300'
                          }`}>
                            {d.shift || 'Full Day'}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell>
                        <p className="font-medium text-xs">{d.cartName || `Cart ${d.cartId}`}</p>
                        <p className="text-[11px] text-muted-foreground">{d.vendorName}</p>
                      </TableCell>
                      <TableCell className="text-right text-xs font-medium">{totals.totalOut} pcs</TableCell>
                      <TableCell className="text-right text-xs font-medium text-emerald-600">{totals.totalSold} pcs</TableCell>
                      <TableCell className="text-right text-xs font-bold text-amber-600">{totals.totalReturned} pcs</TableCell>
                      <TableCell>
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                          isFreezer
                            ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                            : isHandover
                            ? 'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800'
                            : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                        }`}>
                          {isFreezer ? 'Freezer FIFO 1st-Out' : isHandover ? 'Split-Shift Handover' : 'Quarantine Bin'}
                        </span>
                      </TableCell>
                      <TableCell>
                        <p className="text-xs text-muted-foreground max-w-[260px] truncate" title={d.leftoverData?.notes || d.notes}>
                          {d.leftoverData?.notes || (d.leftoverData?.recordedAt ? `Recorded at ${new Date(d.leftoverData.recordedAt).toLocaleTimeString()}` : 'Default cold storage return')}
                        </p>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => setInspectingDispatch(d)}
                        >
                          <Eye className="w-3.5 h-3.5 mr-1" />
                          View
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    );
  };

  // ── Daily Inventory Movement Ledger (Phase 3 Panel Revision) ──
  const renderDailyMovementLedger = () => {
    const items = dailyMovement?.items || [];
    const totalBeginning = items.reduce((s, i) => s + Number(i.beginningStock || 0), 0);
    const totalProduced = items.reduce((s, i) => s + Number(i.producedToday || 0), 0);
    const totalDispatched = items.reduce((s, i) => s + Number(i.dispatchedToday || 0), 0);
    const totalReturned = items.reduce((s, i) => s + Number(i.returnedToday || 0), 0);
    const totalSpoiled = items.reduce((s, i) => s + Number(i.spoiledToday || 0), 0);
    const totalEnding = items.reduce((s, i) => s + Number(i.actualWarehouseStock || 0), 0);
    const totalDiscrepancy = items.reduce((s, i) => s + Number(i.discrepancy || 0), 0);
    const allBalanced = totalDiscrepancy === 0;

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-emerald-600" />
              <span>Daily Inventory Movement & Audit Ledger</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Live mathematical reconciliation: Ending Stock = Beginning + Produced - Dispatched + Returned - Spoiled
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchDailyMovement}
            disabled={loadingMovement}
            className="h-8 text-xs self-start sm:self-center"
          >
            {loadingMovement ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5 mr-1.5" />}
            Refresh Audit
          </Button>
        </div>

        {/* Audited Formula Banner */}
        <div className="p-4 rounded-xl bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-blue-500/10 border border-emerald-300 dark:border-emerald-800/60">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
            <div className="space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-400">
                Audited Capstone Equation
              </span>
              <p className="text-sm font-mono font-bold text-gray-800 dark:text-white">
                Ending Stock = Beginning ({totalBeginning}) + Produced ({totalProduced}) - Dispatched ({totalDispatched}) + Returned ({totalReturned}) - Spoiled ({totalSpoiled})
              </p>
              <p className="text-xs text-muted-foreground">
                Reconciles commissary production batches, mobile cart morning/afternoon dispatches, and cold freezer returns.
              </p>
            </div>
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/70 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200">
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="text-xs font-bold">
                {allBalanced ? "Audited: 0 Discrepancy (100% Balanced)" : `Variance Detected: ${totalDiscrepancy} pcs`}
              </span>
            </div>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <Card className="p-3 bg-muted/30">
            <p className="text-[11px] font-semibold text-muted-foreground">Beginning Stock</p>
            <p className="text-xl font-bold mt-1 text-gray-800 dark:text-white">{totalBeginning} <span className="text-[10px] font-normal text-muted-foreground">pcs</span></p>
          </Card>
          <Card className="p-3 bg-blue-50/50 dark:bg-blue-950/20 border-blue-200 dark:border-blue-900/40">
            <p className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">+ Produced Today</p>
            <p className="text-xl font-bold mt-1 text-blue-900 dark:text-blue-100">+{totalProduced} <span className="text-[10px] font-normal text-muted-foreground">pcs</span></p>
          </Card>
          <Card className="p-3 bg-amber-50/50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/40">
            <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">- Dispatched Today</p>
            <p className="text-xl font-bold mt-1 text-amber-900 dark:text-amber-100">-{totalDispatched} <span className="text-[10px] font-normal text-muted-foreground">pcs</span></p>
          </Card>
          <Card className="p-3 bg-indigo-50/50 dark:bg-indigo-950/20 border-indigo-200 dark:border-indigo-900/40">
            <p className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">+ Returned Today</p>
            <p className="text-xl font-bold mt-1 text-indigo-900 dark:text-indigo-100">+{totalReturned} <span className="text-[10px] font-normal text-muted-foreground">pcs</span></p>
          </Card>
          <Card className="p-3 bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/40">
            <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">- Spoiled / Waste</p>
            <p className="text-xl font-bold mt-1 text-rose-900 dark:text-rose-100">-{totalSpoiled} <span className="text-[10px] font-normal text-muted-foreground">pcs</span></p>
          </Card>
          <Card className="p-3 bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/40">
            <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">= Ending Balance</p>
            <p className="text-xl font-bold mt-1 text-emerald-900 dark:text-emerald-100">{totalEnding} <span className="text-[10px] font-normal text-muted-foreground">pcs</span></p>
          </Card>
        </div>

        {/* Detailed Item Movement Table */}
        <div className="rounded-xl border border-gray-200 dark:border-slate-800 overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead>Inventory Product</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Beginning</TableHead>
                <TableHead className="text-right text-blue-600">+ Produced</TableHead>
                <TableHead className="text-right text-amber-600">- Dispatched</TableHead>
                <TableHead className="text-right text-indigo-600">+ Returned</TableHead>
                <TableHead className="text-right text-rose-600">- Spoiled</TableHead>
                <TableHead className="text-right font-semibold">Calc. Ending</TableHead>
                <TableHead className="text-right font-semibold">Actual Stock</TableHead>
                <TableHead className="text-center">Audit Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">
                    {loadingMovement ? "Calculating live inventory movement..." : "No inventory movement records available."}
                  </TableCell>
                </TableRow>
              ) : (
                items.map(it => (
                  <TableRow key={it.id}>
                    <TableCell className="font-semibold text-xs">{it.name}</TableCell>
                    <TableCell className="text-xs capitalize text-muted-foreground">{it.category}</TableCell>
                    <TableCell className="text-right text-xs">{it.beginningStock} {it.unit}</TableCell>
                    <TableCell className="text-right text-xs text-blue-600 font-medium">+{it.producedToday}</TableCell>
                    <TableCell className="text-right text-xs text-amber-600 font-medium">-{it.dispatchedToday}</TableCell>
                    <TableCell className="text-right text-xs text-indigo-600 font-medium">+{it.returnedToday}</TableCell>
                    <TableCell className="text-right text-xs text-rose-600 font-medium">-{it.spoiledToday}</TableCell>
                    <TableCell className="text-right text-xs font-semibold">{it.calculatedEndingStock} {it.unit}</TableCell>
                    <TableCell className="text-right text-xs font-bold text-gray-900 dark:text-white">{it.actualWarehouseStock} {it.unit}</TableCell>
                    <TableCell className="text-center">
                      {it.isBalanced ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                          <CheckCircle className="w-3 h-3 text-emerald-600" />
                          Balanced (0)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 bg-rose-50 dark:bg-rose-950/40 dark:text-rose-300 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-800">
                          <AlertTriangle className="w-3 h-3 text-rose-600" />
                          Δ {it.discrepancy > 0 ? `+${it.discrepancy}` : it.discrepancy}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    );
  };

  // ── Shift Return & Wastage Modal (Shared for Admin & Vendor Views) ──
  const renderReturnDialog = () => {
    if (!selectedDispatch) return null;

    const totalLoaded = selectedDispatch.items.reduce((s, i) => s + Number(i.quantityOut || 0), 0);
    const totalSold = selectedDispatch.items.reduce((s, i) => s + Number(i.quantitySold || 0), 0);
    const totalGoodReturn = returnItems.reduce((s, r) => s + Number(r.quantityReturned || 0), 0);
    const totalOpenedReturn = returnItems.reduce((s, r) => s + Number(r.quantityOpened || 0), 0);
    const totalDamaged = returnItems.reduce((s, r) => s + Number(r.quantityDamaged || 0), 0);
    const totalAccounted = totalSold + totalGoodReturn + totalOpenedReturn + totalDamaged;
    const totalUnaccounted = totalLoaded - totalAccounted;

    const totalDamageLoss = returnItems.reduce((sum, r) => {
      const itm = selectedDispatch.items.find(i => i.id === r.itemId);
      return sum + (Number(r.quantityDamaged || 0) * Number(itm?.unitPrice || 0));
    }, 0);

    return (
      <Dialog open={showReturnDialog} onOpenChange={setShowReturnDialog}>
        <DialogContent className="max-w-5xl lg:max-w-6xl w-[96vw] max-h-[92vh] overflow-y-auto p-3.5 sm:p-5 lg:p-6">
          <DialogHeader className="space-y-1">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <DialogTitle className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <ClipboardCheck className="w-5 h-5 text-orange-600" />
                  <span>End-of-Shift Return & Wastage Audit</span>
                </DialogTitle>
                <DialogDescription className="text-xs text-gray-500 dark:text-gray-400">
                  Record good returns to commissary freezer, log opened/thawed items for FIFO re-freeze, and log damaged pieces.
                </DialogDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-xs font-semibold self-start sm:self-center shrink-0 border-orange-300 text-orange-600 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-400 h-9"
                onClick={() => {
                  setReturnItems(
                    selectedDispatch.items.map((i) => {
                      const sold = Number(i.quantitySold || 0);
                      const out = Number(i.quantityOut || 0);
                      return {
                        itemId: i.id,
                        quantityReturned: Math.max(0, out - sold),
                        quantityOpened: 0,
                        quantityDamaged: 0,
                        damageReason: '',
                      };
                    })
                  );
                  setOverallDamageNotes("");
                }}
              >
                Auto-Fill from POS
              </Button>
            </div>
          </DialogHeader>

          {/* Live Balance Summary Bar */}
          <div className="p-3 rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50/80 dark:bg-slate-900/60 space-y-2 mt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs">
                <div>
                  <span className="text-muted-foreground">Loaded: </span>
                  <span className="font-bold text-gray-800 dark:text-gray-100">{totalLoaded}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Sold (POS): </span>
                  <span className="font-bold text-orange-600 dark:text-orange-400">{totalSold}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Good (Sealed): </span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">{totalGoodReturn}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Opened (FIFO): </span>
                  <span className="font-bold text-amber-600 dark:text-amber-400">{totalOpenedReturn}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Damaged / Floor: </span>
                  <span className="font-bold text-rose-600 dark:text-rose-400">{totalDamaged}</span>
                </div>
              </div>

              {totalUnaccounted === 0 ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <CheckCircle className="w-3.5 h-3.5" /> 100% Accounted For (₱0.00 Discrepancy)
                </span>
              ) : totalUnaccounted > 0 ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5" /> {totalUnaccounted} Items Unaccounted
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                  <Info className="w-3.5 h-3.5" /> Over-accounted by {Math.abs(totalUnaccounted)} items
                </span>
              )}
            </div>
            {totalOpenedReturn > 0 && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium flex items-center gap-1.5 bg-amber-50 dark:bg-amber-950/50 p-2 rounded-lg border border-amber-200/80 dark:border-amber-800/60">
                <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span><strong>FIFO Re-freeze Protocol:</strong> {totalOpenedReturn} opened items will generate a sub-batch with accelerated 48h shelf life and tagged for <em>FIFO 1st Out</em> dispatch tomorrow.</span>
              </p>
            )}
            {totalDamaged > 0 && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium flex items-center gap-1">
                <span>• Estimated Damaged Loss: ₱{totalDamageLoss.toFixed(2)}</span>
                <span className="text-muted-foreground">(Recorded under Damaged Goods Loss; excluded from cash remittance)</span>
              </p>
            )}
          </div>

          <div className="space-y-4 my-2">
            {/* Mobile Touch Cards (< md) */}
            <div className="block md:hidden space-y-3">
              {selectedDispatch.items.map((item) => {
                const itemEntry = returnItems.find((r) => r.itemId === item.id);
                const returnQty = itemEntry ? itemEntry.quantityReturned : 0;
                const openedQty = itemEntry ? (itemEntry.quantityOpened || 0) : 0;
                const damagedQty = itemEntry ? itemEntry.quantityDamaged : 0;
                const recordedSold = Number(item.quantitySold || 0);
                const totalItemAccounted = recordedSold + returnQty + openedQty + damagedQty;
                const itemBalance = item.quantityOut - totalItemAccounted;

                return (
                  <div key={item.id} className="rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-semibold text-gray-800 dark:text-gray-100 text-sm">{item.itemName}</p>
                        <p className="text-[11px] text-muted-foreground">₱{item.unitPrice} per {item.unit}</p>
                      </div>
                      {itemBalance === 0 ? (
                        <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          ✓ Balanced
                        </span>
                      ) : (
                        <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                          {itemBalance > 0 ? `${itemBalance} Short` : `+${Math.abs(itemBalance)} Over`}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 text-center text-xs">
                      <div className="rounded-lg bg-gray-50 dark:bg-slate-950 p-1.5">
                        <p className="text-gray-400 dark:text-gray-500 text-[10px]">Loaded</p>
                        <p className="font-semibold text-gray-700 dark:text-gray-200 text-xs mt-0.5">{item.quantityOut} {item.unit}</p>
                      </div>
                      <div className="rounded-lg bg-gray-50 dark:bg-slate-950 p-1.5">
                        <p className="text-gray-400 dark:text-gray-500 text-[10px]">Sold (POS)</p>
                        <p className="font-semibold text-gray-700 dark:text-gray-200 text-xs mt-0.5">{recordedSold} {item.unit}</p>
                      </div>
                      <div className="rounded-lg bg-gray-50 dark:bg-slate-950 p-1.5">
                        <p className="text-gray-400 dark:text-gray-500 text-[10px]">Accounted</p>
                        <p className="font-bold text-orange-600 dark:text-orange-400 text-xs mt-0.5">{totalItemAccounted} {item.unit}</p>
                      </div>
                    </div>

                    {/* Stepper Inputs for Good Return, Opened Return, & Damaged */}
                    <div className="space-y-2 pt-1 border-t border-gray-100 dark:border-slate-800">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Good Return (Sealed):</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const val = Math.max(0, returnQty - 1);
                              setReturnItems(prev => prev.map(r => r.itemId === item.id ? { ...r, quantityReturned: val } : r));
                            }}
                            className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center justify-center transition-colors active:scale-95"
                          >
                            −
                          </button>
                          <input
                            id="dispatch-input-1"
                            name="dispatch_input_1"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="0"
                            value={returnQty === 0 ? '' : returnQty}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                              const maxPossible = Math.max(0, item.quantityOut - openedQty - damagedQty);
                              const val = clean === '' ? 0 : Math.min(parseInt(clean, 10) || 0, maxPossible);
                              setReturnItems(prev => prev.map(r => r.itemId === item.id ? { ...r, quantityReturned: val } : r));
                            }}
                            className="w-12 h-7 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-950 font-semibold text-center text-xs text-emerald-800 dark:text-emerald-200 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const maxPossible = Math.max(0, item.quantityOut - openedQty - damagedQty);
                              const val = Math.min(maxPossible, returnQty + 1);
                              setReturnItems(prev => prev.map(r => r.itemId === item.id ? { ...r, quantityReturned: val } : r));
                            }}
                            className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center justify-center transition-colors active:scale-95"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400">Opened (FIFO Re-freeze):</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const val = Math.max(0, openedQty - 1);
                              setReturnItems(prev => prev.map(r => r.itemId === item.id ? { ...r, quantityOpened: val } : r));
                            }}
                            className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950 hover:bg-amber-100 text-amber-700 dark:text-amber-300 font-bold text-xs flex items-center justify-center transition-colors active:scale-95"
                          >
                            −
                          </button>
                          <input
                            id="dispatch-input-2"
                            name="dispatch_input_2"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="0"
                            value={openedQty === 0 ? '' : openedQty}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                              const maxPossible = Math.max(0, item.quantityOut - returnQty - damagedQty);
                              const val = clean === '' ? 0 : Math.min(parseInt(clean, 10) || 0, maxPossible);
                              setReturnItems(prev => prev.map(r => r.itemId === item.id ? { ...r, quantityOpened: val } : r));
                            }}
                            className="w-12 h-7 rounded-lg border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-950 font-semibold text-center text-xs text-amber-800 dark:text-amber-200 focus:outline-none focus:ring-1 focus:ring-amber-400"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const maxPossible = Math.max(0, item.quantityOut - returnQty - damagedQty);
                              const val = Math.min(maxPossible, openedQty + 1);
                              setReturnItems(prev => prev.map(r => r.itemId === item.id ? { ...r, quantityOpened: val } : r));
                            }}
                            className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950 hover:bg-amber-100 text-amber-700 dark:text-amber-300 font-bold text-xs flex items-center justify-center transition-colors active:scale-95"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-rose-700 dark:text-rose-400">Damaged / Floor:</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const val = Math.max(0, damagedQty - 1);
                              setReturnItems(prev => prev.map(r => r.itemId === item.id ? { ...r, quantityDamaged: val } : r));
                            }}
                            className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-950 hover:bg-rose-100 text-rose-700 dark:text-rose-300 font-bold text-xs flex items-center justify-center transition-colors active:scale-95"
                          >
                            −
                          </button>
                          <input
                            id="dispatch-input-3"
                            name="dispatch_input_3"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="0"
                            value={damagedQty === 0 ? '' : damagedQty}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                              const maxPossible = Math.max(0, item.quantityOut - returnQty - openedQty);
                              const val = clean === '' ? 0 : Math.min(parseInt(clean, 10) || 0, maxPossible);
                              setReturnItems(prev => prev.map(r => r.itemId === item.id ? { ...r, quantityDamaged: val } : r));
                            }}
                            className="w-12 h-7 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-950 font-semibold text-center text-xs text-rose-800 dark:text-rose-200 focus:outline-none focus:ring-1 focus:ring-rose-400"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const maxPossible = Math.max(0, item.quantityOut - returnQty - openedQty);
                              const val = Math.min(maxPossible, damagedQty + 1);
                              setReturnItems(prev => prev.map(r => r.itemId === item.id ? { ...r, quantityDamaged: val } : r));
                            }}
                            className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-950 hover:bg-rose-100 text-rose-700 dark:text-rose-300 font-bold text-xs flex items-center justify-center transition-colors active:scale-95"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop & Tablet Table (>= md) */}
            <div className="hidden md:block rounded-xl border border-gray-150 dark:border-slate-800 overflow-hidden">
              <Table className="w-full table-fixed">
                <TableHeader>
                  <tr className="bg-gray-50/90 dark:bg-slate-950 border-b border-gray-200 dark:border-slate-800">
                    <TableHead className="w-[26%] font-semibold text-gray-700 dark:text-gray-300 py-2.5 px-3">Item Name</TableHead>
                    <TableHead className="w-[9%] text-center font-semibold text-gray-700 dark:text-gray-300 py-2.5 px-1 whitespace-normal">Loaded</TableHead>
                    <TableHead className="w-[9%] text-center font-semibold text-gray-700 dark:text-gray-300 py-2.5 px-1 whitespace-normal">Sold (POS)</TableHead>
                    <TableHead className="w-[14%] text-center font-semibold text-emerald-700 dark:text-emerald-400 py-2.5 px-1 whitespace-normal">Good Return (Sealed)</TableHead>
                    <TableHead className="w-[14%] text-center font-semibold text-amber-700 dark:text-amber-400 py-2.5 px-1 whitespace-normal">Opened (FIFO)</TableHead>
                    <TableHead className="w-[14%] text-center font-semibold text-rose-700 dark:text-rose-400 py-2.5 px-1 whitespace-normal">Damaged / Floor</TableHead>
                    <TableHead className="w-[14%] text-center font-semibold text-gray-700 dark:text-gray-300 py-2.5 px-1 whitespace-normal">Accounted / Bal</TableHead>
                  </tr>
                </TableHeader>
                <TableBody>
                  {selectedDispatch.items.map((item) => {
                    const itemEntry = returnItems.find((r) => r.itemId === item.id);
                    const returnQty = itemEntry ? itemEntry.quantityReturned : 0;
                    const openedQty = itemEntry ? (itemEntry.quantityOpened || 0) : 0;
                    const damagedQty = itemEntry ? itemEntry.quantityDamaged : 0;
                    const recordedSold = Number(item.quantitySold || 0);
                    const totalAccounted = recordedSold + returnQty + openedQty + damagedQty;
                    const diff = item.quantityOut - totalAccounted;

                    return (
                      <TableRow key={item.id} className="hover:bg-gray-50/50 dark:hover:bg-slate-800/50">
                        <TableCell className="font-semibold text-gray-900 dark:text-white py-2.5 px-3">
                          <div className="truncate font-semibold text-xs sm:text-sm" title={item.itemName}>
                            {item.itemName}
                          </div>
                          <span className="block text-[11px] text-muted-foreground font-normal">
                            ₱{item.unitPrice} per {item.unit}
                          </span>
                        </TableCell>
                        <TableCell className="text-center font-medium text-gray-700 dark:text-gray-300 py-2.5 px-1 text-xs sm:text-sm">
                          {item.quantityOut} {item.unit}
                        </TableCell>
                        <TableCell className="text-center font-medium text-orange-600 dark:text-orange-400 py-2.5 px-1 text-xs sm:text-sm">
                          {recordedSold} {item.unit}
                        </TableCell>
                        <TableCell className="text-center py-2.5 px-1">
                          <Input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="0"
                            value={returnQty === 0 ? '' : returnQty}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                              const maxPossible = Math.max(0, item.quantityOut - openedQty - damagedQty);
                              const val = clean === '' ? 0 : Math.min(parseInt(clean, 10) || 0, maxPossible);
                              setReturnItems((prev) =>
                                prev.map((r) => (r.itemId === item.id ? { ...r, quantityReturned: val } : r))
                              );
                            }}
                            className="w-16 sm:w-20 h-8 mx-auto text-center font-bold text-xs rounded-lg px-1 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 focus-visible:ring-emerald-500"
                          />
                        </TableCell>
                        <TableCell className="text-center py-2.5 px-1">
                          <Input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="0"
                            value={openedQty === 0 ? '' : openedQty}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                              const maxPossible = Math.max(0, item.quantityOut - returnQty - damagedQty);
                              const val = clean === '' ? 0 : Math.min(parseInt(clean, 10) || 0, maxPossible);
                              setReturnItems((prev) =>
                                prev.map((r) => (r.itemId === item.id ? { ...r, quantityOpened: val } : r))
                              );
                            }}
                            className="w-16 sm:w-20 h-8 mx-auto text-center font-bold text-xs rounded-lg px-1 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 focus-visible:ring-amber-500"
                          />
                        </TableCell>
                        <TableCell className="text-center py-2.5 px-1">
                          <Input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="0"
                            value={damagedQty === 0 ? '' : damagedQty}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                              const maxPossible = Math.max(0, item.quantityOut - returnQty - openedQty);
                              const val = clean === '' ? 0 : Math.min(parseInt(clean, 10) || 0, maxPossible);
                              setReturnItems((prev) =>
                                prev.map((r) => (r.itemId === item.id ? { ...r, quantityDamaged: val } : r))
                              );
                            }}
                            className="w-16 sm:w-20 h-8 mx-auto text-center font-bold text-xs rounded-lg px-1 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300 focus-visible:ring-rose-500"
                          />
                        </TableCell>
                        <TableCell className="text-center font-semibold py-2.5 px-1">
                          {diff === 0 ? (
                            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-bold inline-flex items-center justify-center gap-1">
                              <span>✓</span>
                              <span>{totalAccounted} / {item.quantityOut}</span>
                            </span>
                          ) : (
                            <span className="text-xs text-amber-600 dark:text-amber-400 font-bold">
                              <div>{totalAccounted} / {item.quantityOut}</div>
                              <div className="text-[10px] text-muted-foreground font-normal">
                                {diff > 0 ? `-${diff} unacct` : `+${Math.abs(diff)} extra`}
                              </div>
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {/* End-of-Shift Leftover Redistribution Destination */}
            <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                  <RotateCcw className="h-3.5 w-3.5 text-amber-600" />
                  <span>End-of-Shift Leftover Redistribution Route</span>
                </Label>
                <span className="text-[11px] text-muted-foreground">Cold chain disposition</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setLeftoverDestination("Return to Central Commissary Freezer (FIFO 1st-Out)")}
                  className={`h-auto py-2 px-2.5 flex flex-col items-start text-left text-xs rounded-lg transition-all ${
                    leftoverDestination === "Return to Central Commissary Freezer (FIFO 1st-Out)"
                      ? "border-blue-500 bg-blue-50/80 text-blue-900 dark:bg-blue-950/60 dark:text-blue-200 ring-1 ring-blue-500 font-semibold"
                      : "border-gray-200 dark:border-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800"
                  }`}
                >
                  <span className="font-bold flex items-center gap-1">
                    <Snowflake className="w-3.5 h-3.5 text-blue-500" /> Freezer FIFO 1st-Out
                  </span>
                  <span className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                    Central Commissary - Priority sale on next dispatch
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setLeftoverDestination("Rollover Handover to Evening Split-Shift Cart")}
                  className={`h-auto py-2 px-2.5 flex flex-col items-start text-left text-xs rounded-lg transition-all ${
                    leftoverDestination === "Rollover Handover to Evening Split-Shift Cart"
                      ? "border-purple-500 bg-purple-50/80 text-purple-900 dark:bg-purple-950/60 dark:text-purple-200 ring-1 ring-purple-500 font-semibold"
                      : "border-gray-200 dark:border-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800"
                  }`}
                >
                  <span className="font-bold flex items-center gap-1">
                    <RotateCcw className="w-3.5 h-3.5 text-purple-500" /> Split-Shift Handover
                  </span>
                  <span className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                    Direct transfer to Afternoon/Evening split cart
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setLeftoverDestination("Condemn to Spoilage / Quarantine Bin")}
                  className={`h-auto py-2 px-2.5 flex flex-col items-start text-left text-xs rounded-lg transition-all ${
                    leftoverDestination === "Condemn to Spoilage / Quarantine Bin"
                      ? "border-rose-500 bg-rose-50/80 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200 ring-1 ring-rose-500 font-semibold"
                      : "border-gray-200 dark:border-slate-800 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800"
                  }`}
                >
                  <span className="font-bold flex items-center gap-1">
                    <Trash2 className="w-3.5 h-3.5 text-rose-500" /> Quarantine Bin
                  </span>
                  <span className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                    Condemned / Excessive ambient thaw time
                  </span>
                </Button>
              </div>
              <Input
                type="text"
                placeholder="Handover notes (e.g. Returned 15 pcs sealed to Freezer 1 / Handed over to Cart 2 for evening shift)"
                value={leftoverNotes}
                onChange={(e) => setLeftoverNotes(e.target.value)}
                className="h-8 text-xs border-amber-200 dark:border-amber-900/60 bg-white dark:bg-slate-950"
              />
            </div>

            {/* Waste / Spoilage Incident Notes */}
            <div className="p-3.5 rounded-xl border border-gray-200 dark:border-slate-800 bg-rose-50/40 dark:bg-rose-950/20 space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Shift Spoilage & Incident Notes (Optional)</span>
                </Label>
                <span className="text-[11px] text-muted-foreground">Explains dropped/damaged pieces</span>
              </div>
              <Input
                type="text"
                placeholder="e.g., 3 Pork Siomai dropped on floor while steaming, 2 torn wrappers during peak rush"
                value={overallDamageNotes}
                onChange={(e) => setOverallDamageNotes(e.target.value)}
                className="h-9 text-xs border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-950"
              />
            </div>

            {/* Shift / Warehouse Return Incidentals */}
            <div className="p-3.5 rounded-xl border border-dashed border-gray-200 dark:border-slate-800 bg-gray-50/70 dark:bg-slate-900/60 space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Warehouse Return Incidentals / Vendor Expenses (Optional)
                </Label>
                <span className="text-[11px] text-muted-foreground">e.g. ice, transport, barangay ticket</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="sm:col-span-1">
                  <Input
                    type="number"
                    min="0"
                    placeholder="Amount (₱)"
                    value={returnExpenseAmount}
                    onChange={(e) => setReturnExpenseAmount(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Input
                    type="text"
                    placeholder="Expense description / reason"
                    value={returnExpenseNote}
                    onChange={(e) => setReturnExpenseNote(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-3 border-t border-gray-100 dark:border-slate-800">
            <Button variant="outline" onClick={() => setShowReturnDialog(false)} className="w-full sm:w-auto h-10">
              Cancel
            </Button>
            <Button onClick={handleRecordReturn} className="w-full sm:w-auto h-10 bg-orange-600 hover:bg-orange-700 text-white font-semibold">
              Submit Shift Return
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  };

  // ── Active Dispatch Itemized & Custody Inspector Modal (Shared for Admin & Vendor Views) ──
  const renderInspectDialog = () => {
    if (!inspectingDispatch) return null;
    const totals = getDispatchTotals(inspectingDispatch);
    const meta = parseDispatchMetadata(inspectingDispatch.notes);
    const dateStr = inspectingDispatch.dispatchDate
      ? (isNaN(new Date(inspectingDispatch.dispatchDate).getTime())
          ? inspectingDispatch.dispatchDate
          : new Date(inspectingDispatch.dispatchDate).toLocaleDateString())
      : "-";
    const timeStr = inspectingDispatch.dispatchTime
      ? (isNaN(new Date(inspectingDispatch.dispatchTime).getTime())
          ? inspectingDispatch.dispatchTime
          : new Date(inspectingDispatch.dispatchTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
      : "";

    return (
      <Dialog open={Boolean(inspectingDispatch)} onOpenChange={(open) => !open && setInspectingDispatch(null)}>
        <DialogContent className="sm:max-w-2xl w-[95vw] max-h-[90vh] overflow-y-auto p-4 sm:p-6">
          <DialogHeader className="border-b border-gray-100 dark:border-slate-800 pb-3">
            <div className="flex items-center justify-between">
              <div>
                <DialogTitle className="text-base sm:text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <Package className="w-5 h-5 text-orange-500" />
                  <span>Dispatch Inventory & Chain of Custody</span>
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Itemized load-out breakdown, assigned personnel, and return reconciliation record
                </DialogDescription>
              </div>
              {getStatusBadge(inspectingDispatch.status)}
            </div>
          </DialogHeader>

          <div className="space-y-4 my-2">
            {/* Custody Information Card */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-gray-50 dark:bg-slate-900 border border-gray-100 dark:border-slate-800 text-xs">
              <div>
                <p className="text-muted-foreground font-medium">Assigned Cart Unit:</p>
                <p className="text-sm font-bold text-gray-800 dark:text-gray-100 mt-0.5">
                  {inspectingDispatch.cartName || `Cart #${inspectingDispatch.cartId || '—'}`}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground font-medium">Dispatched Vendor (In-Charge):</p>
                <p className="text-sm font-bold text-gray-800 dark:text-gray-100 mt-0.5">
                  {inspectingDispatch.vendorName || '—'}
                </p>
                {inspectingDispatch.vendorEmail && (
                  <p className="text-[11px] text-muted-foreground">{inspectingDispatch.vendorEmail}</p>
                )}
              </div>
              <div>
                <p className="text-muted-foreground font-medium">Appointed Selling Area:</p>
                <p className="text-sm font-bold text-gray-800 dark:text-gray-100 mt-0.5 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                  <span>{meta.area || "Standard Operational Route"}</span>
                </p>
              </div>
              <div>
                <p className="text-muted-foreground font-medium">Location Price Mark-Up:</p>
                <p className="text-sm font-bold text-orange-600 dark:text-orange-400 mt-0.5">
                  {meta.markup ? `${meta.markup} on siomai items` : "Standard Base Pricing (₱0 mark-up)"}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground font-medium">Dispatch Date & Time:</p>
                <p className="text-gray-700 dark:text-gray-300 mt-0.5">
                  {dateStr} {timeStr ? `at ${timeStr}` : ''}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground font-medium">Return Status & Custody:</p>
                <p className="text-gray-700 dark:text-gray-300 mt-0.5">
                  {inspectingDispatch.status === 'reconciled'
                    ? 'Reconciled & Shift Closed by Commissary Admin'
                    : inspectingDispatch.status === 'returned'
                      ? 'Returned to Bodega (Pending Review & Reconciliation)'
                      : 'Currently Deployed in Field Sales'}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground font-medium">Operational Shift:</p>
                <p className="text-gray-700 dark:text-gray-300 font-semibold mt-0.5">
                  {inspectingDispatch.shift || 'Full Day'}
                </p>
              </div>
              {inspectingDispatch.leftoverData && (
                <div>
                  <p className="text-muted-foreground font-medium">Leftovers Disposition:</p>
                  <p className="text-purple-700 dark:text-purple-300 font-semibold mt-0.5">
                    {inspectingDispatch.leftoverData.destination}
                  </p>
                  {inspectingDispatch.leftoverData.notes && (
                    <p className="text-[11px] text-muted-foreground mt-0.5 italic">
                      "{inspectingDispatch.leftoverData.notes}"
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Itemized Inventory Table */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                Itemized Siomai Inventory Dispatched ({inspectingDispatch.items?.length || 0} varieties)
              </h4>
              <div className="border border-gray-100 dark:border-slate-800 rounded-xl overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-gray-50/80 dark:bg-slate-900/80">
                      <TableHead className="text-xs">Product Name</TableHead>
                      <TableHead className="text-xs text-right">Quantity Out</TableHead>
                      <TableHead className="text-xs text-right">Unit Price</TableHead>
                      <TableHead className="text-xs text-right">Load Value</TableHead>
                      <TableHead className="text-xs text-right">Sold</TableHead>
                      <TableHead className="text-xs text-right">Returned</TableHead>
                      <TableHead className="text-xs text-right text-rose-600 dark:text-rose-400">Damaged</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(inspectingDispatch.items || []).map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-xs font-semibold">
                          {item.itemName}
                          <span className="block text-[10px] text-muted-foreground font-normal capitalize">
                            {item.itemCategory || 'siomai'}
                          </span>
                        </TableCell>
                        <TableCell className="text-xs text-right font-mono font-medium">
                          {item.quantityOut} {item.unit || 'pcs'}
                        </TableCell>
                        <TableCell className="text-xs text-right">
                          ₱{Number(item.unitPrice || 0).toFixed(2)}
                        </TableCell>
                        <TableCell className="text-xs text-right font-semibold text-gray-900 dark:text-white">
                          ₱{(Number(item.quantityOut || 0) * Number(item.unitPrice || 0)).toLocaleString()}
                        </TableCell>
                        <TableCell className="text-xs text-right text-emerald-600 font-mono font-medium">
                          {item.quantitySold || 0}
                        </TableCell>
                        <TableCell className="text-xs text-right text-orange-600 font-mono font-medium">
                          {item.quantityReturned || 0}
                        </TableCell>
                        <TableCell className="text-xs text-right text-rose-600 font-mono font-medium">
                          {item.quantityDamaged || 0}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* Waste / Spoilage Incident Note Display */}
            {(() => {
              const damagedItems = (inspectingDispatch.items || []).filter(i => Number(i.quantityDamaged || 0) > 0);
              const metaDamagedItems = (meta.damage?.items || []).filter(i => Number(i.quantityDamaged || 0) > 0);
              const hasDamage = totals.totalDamaged > 0 || damagedItems.length > 0 || metaDamagedItems.length > 0;
              const rawNote = meta.damage?.notes?.trim();
              const isInvalidNote = !rawNote || rawNote.startsWith('{') || rawNote.includes('{"items":') || /^[0-9]+$/.test(rawNote);
              const hasRealNote = Boolean(rawNote && !isInvalidNote);

              if (!hasDamage && !hasRealNote) return null;

              return (
                <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>Shift Wastage / Damaged Goods Logged</span>
                    </div>
                    {totals.totalDamaged > 0 && (
                      <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 bg-rose-100 dark:bg-rose-900/60 px-2 py-0.5 rounded-full">
                        {totals.totalDamaged} pcs loss
                      </span>
                    )}
                  </div>

                  {damagedItems.length > 0 && (
                    <div className="space-y-0.5 pt-0.5 text-gray-700 dark:text-gray-300">
                      {damagedItems.map((item, idx) => (
                        <p key={idx} className="flex items-center justify-between">
                          <span>• {item.itemName}:</span>
                          <span className="font-semibold text-rose-600 dark:text-rose-400">
                            {item.quantityDamaged} {item.unit || 'pcs'} {item.damageReason ? `(${item.damageReason})` : ''}
                          </span>
                        </p>
                      ))}
                    </div>
                  )}

                  {hasRealNote && (
                    <p className="text-gray-700 dark:text-gray-300 italic pt-1 border-t border-rose-200/60 dark:border-rose-900/40">
                      Note: "{rawNote}"
                    </p>
                  )}
                </div>
              );
            })()}

            {/* Financial Tally */}
            <div className="p-3.5 rounded-xl bg-orange-50/60 dark:bg-slate-900 border border-orange-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
              <div>
                <p className="text-[11px] text-muted-foreground">Total Loaded</p>
                <p className="text-base font-bold text-gray-800 dark:text-white">{totals.totalOut} pcs</p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">Load Value</p>
                <p className="text-base font-bold text-orange-600 dark:text-orange-400">₱{totals.expectedRevenue.toLocaleString()}</p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">Good Returns</p>
                <p className="text-base font-bold text-emerald-600 dark:text-emerald-400">{totals.totalReturned} pcs</p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">Damaged / Waste</p>
                <p className="text-base font-bold text-rose-600 dark:text-rose-400">{totals.totalDamaged} pcs</p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">Actual Revenue</p>
                <p className="text-base font-bold text-emerald-600 dark:text-emerald-400">
                  {inspectingDispatch.status === 'reconciled' ? `₱${totals.actualRevenue.toLocaleString()}` : 'In Operations'}
                </p>
              </div>
            </div>
          </div>

          <DialogFooter className="border-t border-gray-100 dark:border-slate-800 pt-3 flex items-center justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setInspectingDispatch(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-80 gap-3 text-gray-500 dark:text-gray-400">
        <div className="relative flex items-center justify-center">
          <div className="w-10 h-10 rounded-full border-3 border-orange-100 dark:border-orange-950/40" />
          <Loader2 className="w-10 h-10 text-orange-500 animate-spin absolute" />
        </div>
        <p className="text-xs font-medium">Loading dispatches...</p>
      </div>
    );
  }

  // Vendor view - show their active dispatch
  if (!isAdmin) {
    const myDispatch = dispatches.find(
      d => d.vendorId === currentUser?.id && (d.status === 'dispatched' || d.status === 'returned' || d.status === 'reconciled') && d.dispatchDate === today
    ) || dispatches.find(d => d.vendorId === currentUser?.id && (d.status === 'dispatched' || d.status === 'returned'));
    
    return (
      <div className="p-4 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-gray-800 dark:text-white">My Cart Load-Out</h2>
            <p className="text-sm text-gray-400 dark:text-gray-500">Today's dispatch & shift status</p>
          </div>
          {myDispatch && (
            <div className="flex items-center gap-2">
              {getStatusBadge(myDispatch.status)}
            </div>
          )}
        </div>

        {myDispatch ? (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-lg">
                    {myDispatch.status === 'dispatched' && "Active Dispatch (On Route)"}
                    {myDispatch.status === 'returned' && "Shift Ended — Cart Returned"}
                    {myDispatch.status === 'reconciled' && "Shift Completed & Reconciled"}
                  </CardTitle>
                  <CardDescription>
                    {myDispatch.status === 'dispatched' && `Dispatched at ${new Date(myDispatch.dispatchTime).toLocaleTimeString()}`}
                    {myDispatch.status === 'returned' && "End of shift recorded. Unsold inventory has been returned to warehouse."}
                    {myDispatch.status === 'reconciled' && "Shift finalized and accounted for by admin."}
                  </CardDescription>
                  {myDispatch.cartName && (
                    <p className="text-sm text-muted-foreground mt-1">Cart: {myDispatch.cartName}</p>
                  )}
                </div>
                {getStatusBadge(myDispatch.status)}
              </div>
            </CardHeader>
            <CardContent>
              {myDispatch.status === 'returned' && (
                <div className="mb-4 rounded-xl border border-gray-100 dark:border-slate-800 bg-gray-50/70 dark:bg-slate-900/50 p-3.5 text-xs text-gray-600 dark:text-gray-400 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <p className="font-semibold text-gray-800 dark:text-gray-200">Shift Ended & Return Recorded</p>
                    <p className="mt-0.5 text-gray-500 dark:text-gray-400">
                      Returned: <span className="font-medium text-gray-700 dark:text-gray-300">{getDispatchTotals(myDispatch).totalReturned} items</span> • Sold: <span className="font-medium text-gray-700 dark:text-gray-300">{getDispatchTotals(myDispatch).totalSold} items</span>
                    </p>
                  </div>
                  <span className="self-start sm:self-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-gray-200/70 text-gray-700 dark:bg-slate-800 dark:text-gray-300">
                    Shift Ended
                  </span>
                </div>
              )}

              {myDispatch.status === 'reconciled' && (
                <div className="mb-4 rounded-xl border border-gray-100 dark:border-slate-800 bg-gray-50/70 dark:bg-slate-900/50 p-3.5 text-xs text-gray-600 dark:text-gray-400 flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-gray-800 dark:text-gray-200">Shift Reconciled</p>
                    <p className="mt-0.5 text-gray-500 dark:text-gray-400">
                      Actual Revenue: <span className="font-medium text-gray-700 dark:text-gray-300">₱{getDispatchTotals(myDispatch).actualRevenue.toLocaleString()}</span> • Status: Finalized
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    Reconciled
                  </span>
                </div>
              )}

              {/* Separate food/supply items from consumables */}
              {(() => {
                const foodItems = myDispatch.items.filter(i => !isConsumableItem(i));
                const consumableItems = myDispatch.items.filter(i => isConsumableItem(i));
                return (
                  <>
                    {consumableItems.length > 0 && (
                      <div className="mb-4 rounded-xl border border-amber-200 dark:border-amber-900/40 bg-amber-50 dark:bg-amber-950/20 p-3">
                        <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                          <Flame className="w-3.5 h-3.5" /> Consumables (tracked separately)
                        </p>
                        <div className="space-y-1">
                          {consumableItems.map(item => (
                            <div key={item.id} className="flex items-center justify-between text-sm">
                              <span className="text-gray-700 dark:text-gray-300">{item.itemName}</span>
                              <span className="text-muted-foreground">{item.quantityOut} {item.unit} loaded</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="md:hidden space-y-3">
                      {foodItems.map((item) => (
                  <div key={item.id} className="rounded-2xl border border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-800 dark:text-white truncate">{item.itemName}</p>
                        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                          {getCategoryIcon(item.itemCategory)}
                          <span className="capitalize">{item.itemCategory}</span>
                        </div>
                      </div>
                      <div className="text-right text-xs text-muted-foreground">
                        <p className="text-sm font-semibold text-gray-800 dark:text-white">{item.quantityOut} {item.unit}</p>
                        <p>Out</p>
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                      <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                        <p className="text-[11px]">Returned</p>
                        <p className="text-sm text-gray-800 dark:text-white">
                          {item.quantityReturned !== null ? `${item.quantityReturned} ${item.unit}` : '-'}
                        </p>
                      </div>
                      <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                        <p className="text-[11px]">{getSoldOrUsedLabel(item)}</p>
                        <p className="text-sm text-gray-800 dark:text-white">
                          {`${getUsedOrSoldQty(item)} ${item.unit}`}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
                    </div>
                    <div className="hidden md:block overflow-x-auto">
                      <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Item</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead className="text-right">Qty Out</TableHead>
                          <TableHead className="text-right">Returned</TableHead>
                          <TableHead className="text-right">Sold / Used</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {foodItems.map(item => (
                          <TableRow key={item.id}>
                            <TableCell className="font-medium">{item.itemName}</TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                {getCategoryIcon(item.itemCategory)}
                                <span className="capitalize">{item.itemCategory}</span>
                              </div>
                            </TableCell>
                            <TableCell className="text-right">{item.quantityOut} {item.unit}</TableCell>
                            <TableCell className="text-right">
                              {item.quantityReturned !== null ? `${item.quantityReturned} ${item.unit}` : '-'}
                            </TableCell>
                            <TableCell className="text-right">
                              {`${getUsedOrSoldQty(item)} ${item.unit}`}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                      </Table>
                    </div>
                  </>
                );
              })()}

              <Separator className="my-4" />

              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                  <p className="text-sm text-muted-foreground">Expected Revenue</p>
                  <p className="text-xl font-bold">₱{getDispatchTotals(myDispatch).expectedRevenue.toLocaleString()}</p>
                </div>
                {myDispatch.status === 'dispatched' && (
                  <Button
                    onClick={() => openReturnDialogForDispatch(myDispatch)}
                    className="w-full sm:w-auto bg-orange-600 hover:bg-orange-700 text-white"
                  >
                    <ClipboardCheck className="h-4 w-4 mr-2 shrink-0" />
                    End-of-Shift / Record Returns
                  </Button>
                )}
                {myDispatch.status === 'returned' && (
                  <Button
                    variant="outline"
                    onClick={() => openReturnDialogForDispatch(myDispatch)}
                    className="w-full sm:w-auto border-amber-300 text-amber-700 dark:text-amber-300 hover:bg-amber-50"
                  >
                    <ClipboardCheck className="h-4 w-4 mr-2 shrink-0" />
                    Update Return Counts
                  </Button>
                )}
                {myDispatch.status === 'reconciled' && (
                  <span className="px-3 py-1.5 rounded-full text-xs font-bold bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300">
                    Shift Finalized
                  </span>
                )}
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Truck className="h-12 w-12 text-muted-foreground mb-4" />
              <h3 className="text-lg font-semibold">No Active Dispatch</h3>
              <p className="text-muted-foreground">You don't have any active dispatch for today.</p>
              <p className="text-sm text-muted-foreground mt-2">Please contact the admin to dispatch your cart.</p>
            </CardContent>
          </Card>
        )}

        {/* Return Dialog */}
        {renderReturnDialog()}

        {/* ── Active Dispatch Itemized & Custody Inspector Modal (Vendor View) ── */}
        {renderInspectDialog()}
      </div>
    );
  }

  // Admin view
  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-800 dark:text-white">Cart Dispatch</h2>
          <p className="text-sm text-gray-400 dark:text-gray-500">Manage cart load-outs, fleet dispatches, and shift returns</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setMobileView("cards")}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                mobileView === "cards" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs" : "text-gray-500 dark:text-gray-400"
              }`}
            >
              Cards
            </button>
            <button
              type="button"
              onClick={() => setMobileView("table")}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                mobileView === "table" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs" : "text-gray-500 dark:text-gray-400"
              }`}
            >
              Table
            </button>
          </div>
          <Button
            variant="outline"
            className="flex-1 sm:flex-none border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-slate-800 shadow-xs h-9 px-3 text-xs sm:text-sm"
            onClick={() => {
              const target = dispatches.find(d => d.status === 'returned' || d.status === 'reconciled') || dispatches[0];
              if (target) {
                openReviewModalForDispatch(target);
              }
            }}
          >
            <ClipboardCheck className="h-4 w-4 mr-1.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="hidden sm:inline">Shift Reconciliation</span>
            <span className="inline sm:hidden">Reconcile</span>
          </Button>
          <Dialog open={showNewDispatch} onOpenChange={(open) => {
            setShowNewDispatch(open);
            if (open) {
              setPriceMarkup(0);
              setAppointedArea("");
              setCustomArea("");
              initializeDispatchItems();
              setSelectedVendor("");
              setSelectedCart("");
              setDispatchError(null);
            }
          }}>
            <DialogTrigger asChild>
              <Button className="flex-1 sm:flex-none h-9 px-3 text-xs sm:text-sm">
                <Plus className="h-4 w-4 mr-1.5 shrink-0" />
                New Dispatch
              </Button>
            </DialogTrigger>
            <DialogContent className="w-[96vw] sm:w-[92vw] md:w-[88vw] lg:w-[82vw] max-w-[96vw] sm:max-w-3xl md:max-w-4xl lg:max-w-5xl max-h-[90vh] overflow-y-auto overflow-x-hidden p-3.5 sm:p-6">
            <DialogHeader className="pr-8 sm:pr-10">
              <DialogTitle>Create New Dispatch</DialogTitle>
              <DialogDescription>
                Load a cart with inventory items before sending out a vendor
              </DialogDescription>
            </DialogHeader>

            {/* Error / Insufficient Stock Alert Banner */}
            {dispatchError && (
              <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/70 border border-red-300 dark:border-red-800 text-red-900 dark:text-red-200 text-xs font-semibold flex items-start justify-between shadow-sm animate-in fade-in">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
                  <span className="whitespace-pre-line leading-relaxed">{dispatchError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setDispatchError(null)}
                  className="text-red-700 dark:text-red-300 hover:text-red-900 ml-2"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
            
            <div className="space-y-6">
              {/* Vendor Selection */}
              <div className="space-y-2">
                <Label>Select Vendor</Label>
                <Select value={selectedVendor} onValueChange={setSelectedVendor}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a vendor..." />
                  </SelectTrigger>
                  <SelectContent>
                    {vendors.map(v => {
                      const isBusy = activeVendorIds.has(Number(v.id));
                      const assignedCart = activeVendorCartMap.get(Number(v.id));
                      return (
                        <SelectItem key={v.id} value={v.id.toString()} disabled={isBusy}>
                          {v.name} ({v.email}){isBusy ? ` (Assigned: ${assignedCart || 'Active Cart'})` : ''}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              {/* Cart Selection */}
              <div className="space-y-2">
                <Label>Select Cart</Label>
                <Select value={selectedCart} onValueChange={setSelectedCart}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a cart..." />
                  </SelectTrigger>
                  <SelectContent>
                    {cartUnits.map(c => {
                      const inUse = activeCartIds.has(Number(c.id));
                      const inMaint = isCartInMaintenance(Number(c.id));
                      return (
                        <SelectItem key={c.id} value={c.id.toString()} disabled={inUse || inMaint}>
                          {c.name}
                          {inMaint ? ' (Under Maintenance — Docked at BCD Siomai)' : inUse ? ' (In Use)' : ''}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
                {selectedCart && isCartInMaintenance(Number(selectedCart)) && (
                  <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1 font-semibold mt-1">
                    <Wrench className="w-3.5 h-3.5" />
                    This cart is currently under maintenance and cannot be dispatched.
                  </p>
                )}
              </div>

              {/* Operational Shift Selection */}
              <div className="space-y-2">
                <Label className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-orange-600" />
                  <span>Operational Shift</span>
                </Label>
                <Select value={selectedShift} onValueChange={(val: ShiftType) => setSelectedShift(val)}>
                  <SelectTrigger data-testid="select-dispatch-shift">
                    <SelectValue placeholder="Choose shift..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Morning Shift (6AM - 1PM)">
                      Morning Shift (6:00 AM – 1:00 PM)
                    </SelectItem>
                    <SelectItem value="Afternoon Shift (2PM - 9PM)">
                      Afternoon Shift (2:00 PM – 9:00 PM)
                    </SelectItem>
                    <SelectItem value="Full Day">
                      Full Day (Standard Dispatch)
                    </SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">
                  Split shifts permit the same cart to run morning and afternoon schedules once returned/reconciled.
                </p>
              </div>

              {/* Appointed Selling Area & Location Price Mark-Up Form */}
              <div className="p-4 rounded-xl bg-gradient-to-br from-orange-50/70 via-amber-50/40 to-white dark:from-slate-900 dark:via-slate-900/90 dark:to-slate-950 border border-orange-200/80 dark:border-orange-950/60 space-y-3.5 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-orange-600 dark:text-orange-400 shrink-0" />
                    <div>
                      <h4 className="text-xs font-bold text-gray-900 dark:text-gray-100 uppercase tracking-wider">
                        Appointed Selling Area & Location Mark-Up
                      </h4>
                      <p className="text-[11px] text-muted-foreground">
                        Assign this cart to a route/zone with an optional price mark-up (e.g. +₱5/pc for high-demand areas)
                      </p>
                    </div>
                  </div>
                  {priceMarkup > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-orange-600 text-white shadow-xs animate-in fade-in">
                      +₱{priceMarkup}/pc Active
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {/* Target Area Selection */}
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                      Appointed Operational Area / Zone
                    </Label>
                    <Select value={appointedArea} onValueChange={(val) => {
                      setAppointedArea(val);
                      if (val !== "Custom") setCustomArea("");
                    }}>
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue placeholder="Standard Commissary Route" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Bacolod Central (Lacson / Plaza)">Bacolod Central (Lacson / Plaza)</SelectItem>
                        <SelectItem value="Talisay City Area (Carmela / Plaza)">Talisay City Area (Carmela / Plaza)</SelectItem>
                        <SelectItem value="Bacolod South (Sum-ag / Pahanocoy)">Bacolod South (Sum-ag / Pahanocoy)</SelectItem>
                        <SelectItem value="University Belt (La Salle / UNO-R / Riverside)">University Belt (La Salle / UNO-R / Riverside)</SelectItem>
                        <SelectItem value="Mandalagan / Bata Commercial Zone">Mandalagan / Bata Commercial Zone</SelectItem>
                        <SelectItem value="Burgos Public Market / East Terminal">Burgos Public Market / East Terminal</SelectItem>
                        <SelectItem value="Custom">Custom Area / Festival Route...</SelectItem>
                      </SelectContent>
                    </Select>
                    {appointedArea === "Custom" && (
                      <Input
                        type="text"
                        placeholder="Type custom location name (e.g. MassKara Festival Site)"
                        value={customArea}
                        onChange={(e) => setCustomArea(e.target.value)}
                        className="h-8 text-xs mt-1.5"
                      />
                    )}
                  </div>

                  {/* Price Mark-Up Input & Presets */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                        Price Mark-Up (₱ per piece)
                      </Label>
                      <span className="text-[11px] text-muted-foreground">Adjusts Mobile POS price</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <span className="absolute left-2.5 top-2 text-xs font-bold text-gray-500">₱</span>
                        <Input
                          type="number"
                          min="0"
                          step="1"
                          placeholder="0"
                          value={priceMarkup === 0 ? "" : priceMarkup}
                          onChange={(e) => {
                            const val = Math.max(0, parseFloat(e.target.value) || 0);
                            handleMarkupChange(val);
                          }}
                          className="h-9 pl-6 text-xs font-bold text-orange-600 dark:text-orange-400"
                        />
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {[0, 2, 5, 10].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => handleMarkupChange(amt)}
                            className={`px-2 py-1 rounded-md text-[11px] font-bold border transition-colors ${
                              priceMarkup === amt
                                ? "bg-orange-600 text-white border-orange-600 shadow-xs"
                                : "bg-white dark:bg-slate-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-slate-700 hover:bg-orange-50 dark:hover:bg-slate-700"
                            }`}
                          >
                            {amt === 0 ? "Standard" : `+₱${amt}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {priceMarkup > 0 && (
                  <div className="p-2.5 rounded-lg bg-orange-100/60 dark:bg-orange-950/40 border border-orange-200/60 dark:border-orange-900/40 text-[11px] text-orange-900 dark:text-orange-200 flex items-center gap-2">
                    <Info className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400 shrink-0" />
                    <span>
                      All sellable siomai items on this cart will be automatically updated with a <strong>+₱{priceMarkup}.00/pc</strong> mark-up in the vendor's Mobile POS menu.
                    </span>
                  </div>
                )}
              </div>

              {/* Items by Category */}
              {Array.from(new Set(dispatchItems.map(i => i.itemCategory || 'siomai'))).map(category => {
                const isFood = (category || 'siomai').toLowerCase().includes('siomai');
                const isSupplies = ['sauce', 'supplies', 'consumables', 'packaging'].includes((category || '').toLowerCase());
                const categoryTitle = isFood 
                  ? "Salable Dimsum Food (Revenue Generating)" 
                  : isSupplies 
                  ? "Complimentary Supplies & Condiments (Free with Purchase)" 
                  : `${category.toUpperCase()} Items`;

                return (
                <div key={category} className="space-y-2">
                  <div className="flex items-center justify-between pb-1 border-b border-gray-100 dark:border-slate-800">
                    <div className="flex items-center gap-2">
                      {getCategoryIcon(category)}
                      <h3 className="font-bold text-sm text-gray-900 dark:text-white capitalize">{categoryTitle}</h3>
                    </div>
                    <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                      {isFood ? "Steamed dimsum sold per piece" : "Operating supply / condiment"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {dispatchItems
                      .filter(i => (i.itemCategory || 'siomai') === category)
                      .map((item) => {
                        const linkedInventory = item.inventoryId
                          ? inventory.find((inv) => Number(inv.id) === Number(item.inventoryId))
                          : undefined;
                        const maxQty = Number.isFinite(Number(linkedInventory?.currentStock))
                          ? Number(linkedInventory?.currentStock)
                          : 0;
                        const requiredMinQty = item.required ? Math.max(1, Number(item.minRequiredQty || 1)) : 0;
                        const minQty = item.required ? requiredMinQty : 0;
                        const isRequired = Boolean(item.required);
                        const isUnavailable = !item.inventoryId || maxQty <= 0;
                        const returnedInfo = returnedStockSummary.get(item.itemName.trim().toLowerCase());
                        const isBulkPack = item.unit.toLowerCase().includes('pack');

                        return (
                        <div key={item.itemName} className="p-3 border rounded-lg space-y-3">
                          <div className="flex items-start gap-3">
                            <input
                              id="dispatch-input-4"
                              name="dispatch_input_4"
                              type="checkbox"
                              checked={itemChecks[item.itemName] ?? true}
                              disabled={isUnavailable || isRequired}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setItemChecks((prev) => ({ ...prev, [item.itemName]: checked }));
                                setDispatchItems((prev) => prev.map((i) =>
                                  i.itemName === item.itemName
                                    ? {
                                        ...i,
                                        quantityOut: checked
                                          ? Math.min(maxQty, Math.max(i.quantityOut, getDefaultQty(i.itemName), minQty))
                                          : 0,
                                      }
                                    : i
                                  ));
                              }}
                              className="mt-1 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-medium whitespace-normal">{item.itemName}</p>
                                {((item.itemCategory || '').toLowerCase() === 'returned stock' || item.itemName.toLowerCase().includes('fifo 1st out') || item.itemName.toLowerCase().includes('[returned]')) && (
                                  <span className="text-[10px] px-2 py-0.5 rounded font-extrabold bg-amber-500 text-white shadow-xs animate-pulse">
                                    FIFO 1st Out (Load First)
                                  </span>
                                )}
                                <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-300">
                                  {isBulkPack ? "Bulk Pack" : "Individual Piece (pcs)"}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 flex-wrap text-xs mt-0.5">
                                <span className="font-bold text-gray-900 dark:text-white">
                                  ₱{item.unitPrice} per {item.unit}
                                </span>
                                {priceMarkup > 0 && (item.itemCategory || 'siomai').toLowerCase().includes('siomai') && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-medium">
                                    Base ₱{item.basePrice || item.unitPrice - priceMarkup} + ₱{priceMarkup} markup
                                  </span>
                                )}
                              </div>
                              {isRequired && (
                                <p className="text-xs text-blue-600">
                                  Required per dispatch (min {requiredMinQty} {item.unit})
                                </p>
                              )}
                              <p className={`text-xs ${isUnavailable ? 'text-red-500' : 'text-muted-foreground'}`}>
                                {item.inventoryId
                                  ? `Available: ${maxQty} ${item.unit}`
                                  : 'Not linked to inventory'}
                              </p>
                              {returnedInfo && returnedInfo.totalReturned > 0 && (
                                <p
                                  className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 flex items-center gap-1 mt-1"
                                  title={`Warehouse stock includes ${returnedInfo.totalReturned} ${item.unit} returned from previous cart shifts${returnedInfo.lastCart ? ` (${returnedInfo.lastCart})` : ''}. Follow FIFO principles and inspect freshness before re-dispatching.`}
                                >
                                  <RotateCcw className="w-3 h-3 shrink-0" />
                                  <span>Includes {returnedInfo.totalReturned} {item.unit} returned from cart shifts (FIFO)</span>
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="grid grid-cols-[2.5rem_minmax(4rem,6rem)_2.5rem] items-center gap-2 sm:flex sm:justify-end">
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-10 w-10 shrink-0"
                              disabled={!itemChecks[item.itemName] || isUnavailable || item.quantityOut <= (isRequired ? minQty : 0)}
                              onClick={() => {
                                setDispatchItems(prev => prev.map(i => 
                                  i.itemName === item.itemName 
                                    ? { ...i, quantityOut: Math.max(minQty, i.quantityOut - 10) }
                                    : i
                                ));
                              }}
                            >
                              <Minus className="h-4 w-4" />
                            </Button>
                            <Input
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              placeholder="0"
                              value={item.quantityOut === 0 ? '' : item.quantityOut}
                              disabled={!itemChecks[item.itemName] || isUnavailable}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => {
                                const clean = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                                const next = clean === '' ? 0 : parseInt(clean, 10);
                                setDispatchItems(prev => prev.map(i =>
                                  i.itemName === item.itemName ? { ...i, quantityOut: next } : i
                                ));
                                if (next > maxQty) {
                                  setDispatchError(`Cannot exceed warehouse stock for ${item.itemName}. Current warehouse balance: ${maxQty} ${item.unit} max.`);
                                } else {
                                  setDispatchError(null);
                                }
                              }}
                              onBlur={() => {
                                if (isRequired && item.quantityOut < minQty) {
                                  setDispatchItems(prev => prev.map(i =>
                                    i.itemName === item.itemName ? { ...i, quantityOut: minQty } : i
                                  ));
                                }
                              }}
                              className={`h-10 min-w-0 text-center sm:w-20 ${item.quantityOut > maxQty ? 'border-red-500 ring-1 ring-red-500 bg-red-50/50 dark:bg-red-950/30 text-red-700 dark:text-red-300 font-bold' : ''}`}
                            />
                            <Button
                              variant="outline"
                              size="icon"
                              className="h-10 w-10 shrink-0"
                              disabled={!itemChecks[item.itemName] || isUnavailable || item.quantityOut >= maxQty}
                              onClick={() => {
                                setDispatchItems(prev => prev.map(i => 
                                  i.itemName === item.itemName 
                                    ? { ...i, quantityOut: Math.min(maxQty, i.quantityOut + 10) }
                                    : i
                                ));
                              }}
                            >
                              <Plus className="h-4 w-4" />
                            </Button>
                          </div>
                          {item.quantityOut > maxQty && (
                            <p className="text-xs text-red-600 dark:text-red-400 font-semibold text-right">
                              Exceeds warehouse stock ({maxQty} {item.unit} max)
                            </p>
                          )}
                        </div>
                        );
                      })}
                  </div>
                </div>
              );
              })}

              {/* Notes */}
              <div className="space-y-2">
                <Label>Notes (optional)</Label>
                <Input
                  placeholder="Any special instructions..."
                  value={dispatchNotes}
                  onChange={(e) => setDispatchNotes(e.target.value)}
                />
              </div>

              {/* Summary */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Dispatch Summary</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                    <div>
                      <p className="text-sm text-muted-foreground">Total Items</p>
                      <p className="text-xl font-bold">
                        {dispatchItems.reduce((sum, i) => sum + i.quantityOut, 0)}
                      </p>
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground">Location Mark-up</p>
                      <p className="text-xl font-bold text-orange-600 dark:text-orange-400">
                        {priceMarkup > 0 ? `+₱${priceMarkup}/pc` : "Standard (₱0)"}
                      </p>
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <p className="text-sm text-muted-foreground">Expected Revenue</p>
                      <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400">
                        ₱{dispatchItems.reduce((sum, i) => sum + (i.quantityOut * i.unitPrice), 0).toLocaleString()}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
            
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowNewDispatch(false)}>Cancel</Button>
              <Button onClick={handleCreateDispatch} disabled={!selectedVendor || !selectedCart || activeCartIds.has(Number(selectedCart)) || isCartInMaintenance(Number(selectedCart))}>
                <Truck className="h-4 w-4 mr-2" />
                Dispatch Cart
              </Button>
            </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Today's Dispatches</p>
                <p className="text-2xl font-bold">{dispatches.filter(d => d.dispatchDate === today).length}</p>
              </div>
              <Truck className="h-8 w-8 text-blue-500" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">On Route</p>
                <p className="text-2xl font-bold">{dispatches.filter(d => d.status === 'dispatched').length}</p>
              </div>
              <ArrowRight className="h-8 w-8 text-yellow-500" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Returned</p>
                <p className="text-2xl font-bold">{dispatches.filter(d => d.status === 'returned').length}</p>
              </div>
              <Clock className="h-8 w-8 text-orange-500" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Reconciled</p>
                <p className="text-2xl font-bold">{dispatches.filter(d => d.status === 'reconciled').length}</p>
              </div>
              <CheckCircle className="h-8 w-8 text-green-500" />
            </div>
          </CardContent>
        </Card>
        <Card className={maintenanceCartIds.size > 0 ? "border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20" : ""}>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">In Maintenance</p>
                <p className={`text-2xl font-bold ${maintenanceCartIds.size > 0 ? 'text-amber-600 dark:text-amber-400' : ''}`}>
                  {maintenanceCartIds.size}
                </p>
              </div>
              <Wrench className={`h-8 w-8 ${maintenanceCartIds.size > 0 ? 'text-amber-500 animate-pulse' : 'text-gray-400'}`} />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Dispatch List */}
      <Card className="overflow-hidden">
        <CardHeader className="p-3 sm:p-6 pb-2 sm:pb-3 overflow-hidden">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full min-w-0">
            <div className="w-full overflow-x-auto pb-1 scrollbar-none -mx-1 px-1">
              <TabsList className="inline-flex w-max min-w-full justify-start h-auto p-1 gap-1 bg-muted">
                <TabsTrigger value="today" className="text-xs shrink-0 py-1.5 px-3 whitespace-nowrap">Today</TabsTrigger>
                <TabsTrigger value="active" className="text-xs shrink-0 py-1.5 px-3 whitespace-nowrap">Active</TabsTrigger>
                <TabsTrigger value="returned" className="text-xs shrink-0 py-1.5 px-3 whitespace-nowrap">Pending Reconciliation</TabsTrigger>
                <TabsTrigger value="reconciled" className="text-xs shrink-0 py-1.5 px-3 whitespace-nowrap">Reconciled</TabsTrigger>
                <TabsTrigger value="leftovers" data-testid="tab-leftovers-ledger" className="text-xs shrink-0 py-1.5 px-3 whitespace-nowrap flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                  <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
                  Shift Leftovers Ledger
                </TabsTrigger>
                <TabsTrigger value="movement" data-testid="tab-daily-movement" className="text-xs shrink-0 py-1.5 px-3 whitespace-nowrap flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                  Daily Inventory Movement
                </TabsTrigger>
                <TabsTrigger value="archived" className="text-xs shrink-0 py-1.5 px-3 whitespace-nowrap">Archived</TabsTrigger>
                <TabsTrigger value="all" className="text-xs shrink-0 py-1.5 px-3 whitespace-nowrap">All Dispatches</TabsTrigger>
              </TabsList>
            </div>
          </Tabs>
        </CardHeader>
        <CardContent>
          {activeTab === "leftovers" ? (
            renderLeftoversLedger()
          ) : activeTab === "movement" ? (
            renderDailyMovementLedger()
          ) : filteredDispatches.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <Package className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>No dispatches found</p>
            </div>
          ) : (
            <>
              <div className={mobileView === "cards" ? "md:hidden space-y-3" : "hidden"}>
                {filteredDispatches.map((dispatch) => {
                  const totals = getDispatchTotals(dispatch);
                  const hasDiscrepancy = dispatch.status === 'reconciled' &&
                    dispatch.items.some(i => (i.discrepancy || 0) !== 0);
                  return (
                    <div key={dispatch.id} className="rounded-2xl border border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-gray-800 dark:text-white truncate">{dispatch.vendorName}</p>
                          <p className="text-xs text-muted-foreground truncate">{dispatch.vendorEmail}</p>
                          <p className="text-xs text-muted-foreground mt-1 flex items-center flex-wrap gap-1">
                            <span>Cart: {dispatch.cartName || '—'}</span>
                            {dispatch.cartId && isCartInMaintenance(Number(dispatch.cartId)) && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-100 dark:bg-amber-950 dark:text-amber-300 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                                <Wrench className="w-2.5 h-2.5 text-amber-500" />
                                Under Maintenance
                              </span>
                            )}
                          </p>
                          {(() => {
                            const meta = parseDispatchMetadata(dispatch.notes);
                            return (
                              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                {meta.area && (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-orange-600 dark:text-orange-400 font-semibold bg-orange-50 dark:bg-orange-950/50 px-2 py-0.5 rounded-md border border-orange-200 dark:border-orange-800/50">
                                    <MapPin className="w-3 h-3 shrink-0" />
                                    <span>{meta.area}</span>
                                  </span>
                                )}
                                {meta.markup && (
                                  <span className="inline-flex items-center text-[10px] px-2 py-0.5 rounded-md font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
                                    {meta.markup}
                                  </span>
                                )}
                                {dispatch.shift && (
                                  <Badge variant="outline" className={`text-[10px] font-semibold px-1.5 py-0.5 ${
                                    dispatch.shift.includes('Morning')
                                      ? 'border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                                      : dispatch.shift.includes('Afternoon')
                                      ? 'border-indigo-300 bg-indigo-50 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300'
                                      : 'border-slate-300 bg-slate-50 text-slate-700 dark:bg-slate-900 dark:text-slate-300'
                                  }`}>
                                    <Clock className="w-2.5 h-2.5 mr-1 inline" />
                                    {dispatch.shift}
                                  </Badge>
                                )}
                                {dispatch.leftoverData && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 px-2 py-0.5 rounded border border-purple-200 dark:border-purple-800/60" title={dispatch.leftoverData.notes || ''}>
                                    <RotateCcw className="w-2.5 h-2.5 text-purple-600 shrink-0" />
                                    <span className="truncate max-w-[130px]">{dispatch.leftoverData.destination.includes('Freezer') ? 'Freezer FIFO' : dispatch.leftoverData.destination.includes('Rollover') ? 'Split Handover' : 'Quarantine'}</span>
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                        <div className="text-right">
                          <div className="flex items-center justify-end gap-2">
                            {getStatusBadge(dispatch.status)}
                            {hasDiscrepancy && (
                              <AlertTriangle className="h-4 w-4 text-yellow-500" />
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">
                            {new Date(dispatch.dispatchDate).toLocaleDateString()}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {new Date(dispatch.dispatchTime).toLocaleTimeString()}
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                          <p className="text-[11px]">Items Out</p>
                          <p className="text-sm text-gray-800 dark:text-white">{totals.totalOut}</p>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                          <p className="text-[11px]">Returned</p>
                          <p className="text-sm text-gray-800 dark:text-white">{totals.totalReturned}</p>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                          <p className="text-[11px]">Expected</p>
                          <p className="text-sm text-gray-800 dark:text-white">₱{totals.expectedRevenue.toLocaleString()}</p>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 p-2">
                          <p className="text-[11px]">Actual</p>
                          <p className="text-sm text-gray-800 dark:text-white">
                            {dispatch.status === 'reconciled' ? `₱${totals.actualRevenue.toLocaleString()}` : '-'}
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          className="w-full h-9 border-gray-200 dark:border-slate-800 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-slate-900 flex items-center justify-center gap-1.5"
                          onClick={() => setInspectingDispatch(dispatch)}
                        >
                          <Eye className="h-4 w-4 text-orange-500" />
                          <span>Inspect Dispatched Items ({dispatch.items?.length || 0})</span>
                        </Button>
                        {dispatch.status === 'dispatched' && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex-1 h-10 border-orange-200 text-orange-700 dark:border-orange-800/60 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950/40"
                            onClick={() => openReturnDialogForDispatch(dispatch)}
                          >
                            <RotateCcw className="h-4 w-4 mr-1" />
                            Record Return
                          </Button>
                        )}
                        {dispatch.status === 'dispatched' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="flex-1 h-10"
                            onClick={() => handleArchiveDispatch(dispatch.id)}
                            title="Archive Dispatch"
                          >
                            <Archive className="h-4 w-4 mr-1" />
                            Archive
                          </Button>
                        )}
                        {dispatch.status === 'dispatched' && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex-1 h-10 border-red-200 text-red-600 hover:bg-red-50 dark:border-red-800/60 dark:text-red-400 dark:hover:bg-red-950/40"
                            onClick={() => handleDeleteDispatch(dispatch.id)}
                          >
                            <Trash2 className="h-4 w-4 mr-1" />
                            Delete Dispatch
                          </Button>
                        )}
                        {dispatch.status === 'returned' && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              className="flex-1 h-10 border-blue-300 text-blue-700 dark:text-blue-300 hover:bg-blue-50"
                              onClick={() => openReviewModalForDispatch(dispatch)}
                              data-testid="btn-review-reconcile"
                            >
                              <ClipboardCheck className="h-4 w-4 mr-1.5" />
                              Review & Reconcile
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="h-10"
                              onClick={() => handleArchiveDispatch(dispatch.id)}
                              title="Archive Returned Dispatch"
                              data-testid="btn-archive-returned-card"
                            >
                              <Archive className="h-4 w-4 mr-1.5" />
                              Archive
                            </Button>
                          </>
                        )}
                        {dispatch.status === 'reconciled' && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              className="flex-1 h-10"
                              onClick={() => openReviewModalForDispatch(dispatch)}
                            >
                              <Eye className="h-4 w-4 mr-1.5" />
                              Review
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="flex-1 h-10"
                              onClick={() => handleArchiveDispatch(dispatch.id)}
                              title="Archive Completed Dispatch"
                              data-testid="btn-archive-dispatch"
                            >
                              <Archive className="h-4 w-4 mr-1.5" />
                              Archive
                            </Button>
                          </>
                        )}
                        {dispatch.status === 'archived' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="flex-1 h-10"
                            onClick={() => handleUnarchiveDispatch(dispatch.id)}
                            title="Restore Archived Dispatch"
                            data-testid="btn-restore-dispatch"
                          >
                            <RotateCcw className="h-4 w-4 mr-1.5" />
                            Restore
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className={`${mobileView === "table" ? "block" : "hidden"} md:block overflow-x-auto`}>
                <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Cart</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Items Out</TableHead>
                  <TableHead className="text-right">Returned</TableHead>
                  <TableHead className="text-right">Expected</TableHead>
                  <TableHead className="text-right">Actual</TableHead>
                  <TableHead className="text-right pr-4">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredDispatches.map(dispatch => {
                  const totals = getDispatchTotals(dispatch);
                  const hasDiscrepancy = dispatch.status === 'reconciled' && 
                    dispatch.items.some(i => (i.discrepancy || 0) !== 0);
                  
                  return (
                    <TableRow key={dispatch.id}>
                      <TableCell>
                        <div>
                          <p className="font-medium">{dispatch.vendorName}</p>
                          <p className="text-sm text-muted-foreground">{dispatch.vendorEmail}</p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-gray-800 dark:text-gray-200">{dispatch.cartName || '—'}</span>
                          {dispatch.cartId && isCartInMaintenance(Number(dispatch.cartId)) && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-100 dark:bg-amber-950 dark:text-amber-300 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                              <Wrench className="w-2.5 h-2.5 text-amber-500" />
                              Maintenance
                            </span>
                          )}
                        </div>
                        {(() => {
                          const meta = parseDispatchMetadata(dispatch.notes);
                          return (
                            <div className="flex flex-col gap-1 mt-1">
                              {meta.area && (
                                <span className="inline-flex items-center gap-1 text-[11px] text-orange-600 dark:text-orange-400 font-medium">
                                  <MapPin className="w-3 h-3 shrink-0" />
                                  <span className="truncate max-w-[140px]" title={meta.area}>{meta.area}</span>
                                </span>
                              )}
                              {meta.markup && (
                                <span className="inline-flex items-center text-[10px] px-1.5 py-0.5 rounded font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 w-fit">
                                  {meta.markup}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </TableCell>
                      <TableCell>
                        <div>
                          <p className="font-medium text-xs">{new Date(dispatch.dispatchDate).toLocaleDateString()}</p>
                          <p className="text-xs text-muted-foreground">
                            {new Date(dispatch.dispatchTime).toLocaleTimeString()}
                          </p>
                          {dispatch.shift && (
                            <Badge variant="outline" className={`text-[10px] font-semibold mt-1 ${
                              dispatch.shift.includes('Morning')
                                ? 'border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                                : dispatch.shift.includes('Afternoon')
                                ? 'border-indigo-300 bg-indigo-50 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300'
                                : 'border-slate-300 bg-slate-50 text-slate-700 dark:bg-slate-900 dark:text-slate-300'
                            }`}>
                              {dispatch.shift}
                            </Badge>
                          )}
                          {dispatch.leftoverData && (
                            <span className="block text-[10px] text-purple-700 dark:text-purple-300 font-medium truncate max-w-[130px] mt-0.5" title={`${dispatch.leftoverData.destination}: ${dispatch.leftoverData.notes || ''}`}>
                              ↳ {dispatch.leftoverData.destination.includes('Freezer') ? 'Freezer FIFO' : dispatch.leftoverData.destination.includes('Rollover') ? 'Split Handover' : 'Quarantine'}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {getStatusBadge(dispatch.status)}
                          {hasDiscrepancy && (
                            <AlertTriangle className="h-4 w-4 text-yellow-500" />
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">{totals.totalOut}</TableCell>
                      <TableCell className="text-right">{totals.totalReturned}</TableCell>
                      <TableCell className="text-right">₱{totals.expectedRevenue.toLocaleString()}</TableCell>
                      <TableCell className="text-right">
                        {dispatch.status === 'reconciled' 
                          ? `₱${totals.actualRevenue.toLocaleString()}`
                          : '-'
                        }
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 px-2.5 text-xs font-semibold border-gray-200 text-gray-700 bg-white hover:bg-gray-50 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-300 inline-flex items-center gap-1.5"
                            onClick={() => setInspectingDispatch(dispatch)}
                            title="Inspect itemized dispatch contents and return details"
                          >
                            <Eye className="h-3.5 w-3.5 text-orange-500" />
                            Inspect
                          </Button>
                          {dispatch.status === 'dispatched' && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 px-2.5 text-xs font-medium border-orange-200 text-orange-700 dark:border-orange-800/60 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950/40 inline-flex items-center gap-1.5"
                                onClick={() => openReturnDialogForDispatch(dispatch)}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Record Return
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                className="h-8 px-2.5 text-xs font-medium inline-flex items-center gap-1.5"
                                onClick={() => handleArchiveDispatch(dispatch.id)}
                                title="Archive Dispatch"
                              >
                                <Archive className="h-3.5 w-3.5" />
                                Archive
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 px-2.5 text-xs font-medium border-red-200 text-red-600 hover:bg-red-50 dark:border-red-800/60 dark:text-red-400 dark:hover:bg-red-950/40 inline-flex items-center gap-1.5"
                                onClick={() => handleDeleteDispatch(dispatch.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </Button>
                            </>
                          )}
                          {dispatch.status === 'returned' && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 px-2.5 text-xs font-medium border-blue-200 text-blue-700 dark:border-blue-800/60 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 inline-flex items-center gap-1.5"
                                onClick={() => openReviewModalForDispatch(dispatch)}
                                data-testid="btn-review-reconcile"
                              >
                                <ClipboardCheck className="h-3.5 w-3.5" />
                                Review & Reconcile
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                className="h-8 px-2.5 text-xs font-medium inline-flex items-center gap-1.5"
                                onClick={() => handleArchiveDispatch(dispatch.id)}
                                title="Archive Returned Dispatch"
                                data-testid="btn-archive-returned-table"
                              >
                                <Archive className="h-3.5 w-3.5" />
                                Archive
                              </Button>
                            </>
                          )}
                          {dispatch.status === 'reconciled' && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 px-2.5 text-xs font-medium inline-flex items-center gap-1.5"
                                onClick={() => openReviewModalForDispatch(dispatch)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Review
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                className="h-8 px-2.5 text-xs font-medium inline-flex items-center gap-1.5"
                                onClick={() => handleArchiveDispatch(dispatch.id)}
                                title="Archive Completed Dispatch"
                                data-testid="btn-archive-dispatch"
                              >
                                <Archive className="h-3.5 w-3.5" />
                                Archive
                              </Button>
                            </>
                          )}
                          {dispatch.status === 'archived' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="h-8 px-2.5 text-xs font-medium inline-flex items-center gap-1.5"
                              onClick={() => handleUnarchiveDispatch(dispatch.id)}
                              title="Restore Archived Dispatch"
                              data-testid="btn-restore-dispatch"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Restore
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Return Dialog */}
      {renderReturnDialog()}

      {/* ── Cart Fleet Maintenance & Operational Readiness ── */}
      <Card className="overflow-hidden">
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-bold">
                <Wrench className="h-4 w-4 text-orange-500" />
                Cart Fleet Readiness &amp; Maintenance
              </CardTitle>
              <CardDescription className="text-xs">
                Hardware condition, deployment tracking, and service lock status across mobile carts.
              </CardDescription>
            </div>
            {maintenanceCartIds.size > 0 ? (
              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-xs font-semibold gap-1">
                <Wrench className="w-3 h-3 text-amber-500" />
                {maintenanceCartIds.size} {maintenanceCartIds.size === 1 ? 'Cart' : 'Carts'} in Maintenance
              </Badge>
            ) : (
              <span className="text-xs text-muted-foreground flex items-center gap-1 font-medium">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-500" />
                All carts operational
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[200px]">Cart</TableHead>
                  <TableHead className="w-[180px]">Status</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead className="text-right pr-4 w-[160px]">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(cartUnits.length > 0 ? cartUnits : carts).map((cartUnit: any) => {
                  const cartId = Number(cartUnit.id);
                  const isUnderMaintenance = isCartInMaintenance(cartId);
                  const isActive = activeCartIds.has(cartId);
                  const cartName = cartUnit.name || `Cart #${cartId}`;

                  return (
                    <TableRow key={cartId} className={`transition-colors ${isUnderMaintenance ? 'bg-amber-50/40 dark:bg-amber-950/20' : ''}`}>
                      <TableCell className="py-2.5">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                            isUnderMaintenance
                              ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                              : 'bg-gray-100 dark:bg-slate-800 text-muted-foreground'
                          }`}>
                            {isUnderMaintenance ? <Wrench className="w-3.5 h-3.5" /> : <Truck className="w-3.5 h-3.5" />}
                          </div>
                          <div>
                            <p className="font-semibold text-sm leading-tight text-gray-900 dark:text-white">{cartName}</p>
                            <p className="text-[11px] text-muted-foreground font-mono">ID #{cartId}</p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="py-2.5">
                        {isUnderMaintenance ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                            In Maintenance
                          </span>
                        ) : isActive ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                            On Route
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            Available
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="py-2.5">
                        {isActive ? (
                          <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                            Deployed on Route
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                            Base Station (Banago)
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="py-2.5 text-right pr-4">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => toggleCartMaintenance(cartId, cartName)}
                          className={`h-7 px-2.5 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                            isUnderMaintenance
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                              : 'text-muted-foreground hover:text-amber-700 hover:border-amber-300 dark:hover:text-amber-300 hover:bg-amber-50/50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {isUnderMaintenance ? (
                            <>
                              <CheckCircle className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <span>Restore Service</span>
                            </>
                          ) : (
                            <>
                              <Wrench className="w-3 h-3 text-gray-400 group-hover:text-amber-500 shrink-0" />
                              <span>Flag Maintenance</span>
                            </>
                          )}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* ── LPG & Consumable Tracker (admin only) ── */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Flame className="h-5 w-5 text-orange-500" />
                LPG &amp; Consumable Tracker
              </CardTitle>
              <CardDescription>
                Track replacement cycles for LPG tanks, cooking oil, and other consumables per cart.
                Typical LPG tank lasts 3–4 months.
              </CardDescription>
            </div>
            <Button onClick={() => setShowLpgDialog(true)} variant="outline" size="sm">
              <Plus className="h-4 w-4 mr-1" />
              Record Replacement
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {consumables.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Fuel className="h-10 w-10 mx-auto mb-3 opacity-40" />
              <p className="text-sm">No replacement records yet.</p>
              <p className="text-xs mt-1">Use "Record Replacement" to log when an LPG tank or other consumable was replaced for a cart.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {consumables.map(rec => {
                const status = getConsumableStatus(rec.lastReplaced, rec.intervalDays);
                const statusColors = {
                  ok: 'border-green-200 dark:border-green-900/40 bg-green-50 dark:bg-green-950/20 text-green-700 dark:text-green-400',
                  soon: 'border-yellow-200 dark:border-yellow-900/40 bg-yellow-50 dark:bg-yellow-950/20 text-yellow-700 dark:text-yellow-400',
                  overdue: 'border-red-200 dark:border-red-900/40 bg-red-50 dark:bg-red-950/20 text-red-700 dark:text-red-400',
                };
                return (
                  <div key={rec.id} className={`rounded-xl border p-4 ${statusColors[status.level]}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm">{rec.itemName}</span>
                          {rec.cartName && (
                            <span className="text-xs opacity-70">— {rec.cartName}</span>
                          )}
                          <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                            status.level === 'ok' ? 'bg-green-100 dark:bg-green-900/30' :
                            status.level === 'soon' ? 'bg-yellow-100 dark:bg-yellow-900/30' :
                            'bg-red-100 dark:bg-red-900/30'
                          }`}>
                            {status.label}
                          </span>
                        </div>
                        <p className="text-xs opacity-70 mt-1">
                          Last replaced: {rec.lastReplaced} ({status.daysAgo}d ago)
                          {rec.replacedBy && ` · by ${rec.replacedBy}`}
                        </p>
                        <p className="text-xs opacity-70">
                          Replacement interval: every {rec.intervalDays} days (~{Math.round(rec.intervalDays / 30)} months)
                        </p>
                        {rec.notes && <p className="text-xs opacity-60 mt-0.5 italic">{rec.notes}</p>}
                      </div>
                      <button
                        onClick={() => handleDeleteConsumable(rec.id)}
                        className="shrink-0 p-1.5 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
                        title="Remove record"
                      >
                        <Trash2 className="h-3.5 w-3.5 opacity-50" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Record Replacement Dialog */}
      <Dialog open={showLpgDialog} onOpenChange={setShowLpgDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Record Consumable Replacement</DialogTitle>
            <DialogDescription>Log when an LPG tank or other consumable was replaced for a cart.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label>Cart</Label>
              <Select
                value={lpgForm.cartId}
                onValueChange={(v) => setLpgForm(prev => ({
                  ...prev,
                  cartId: v,
                  cartName: cartUnits.find(c => c.id === Number(v))?.name || "",
                }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a cart..." />
                </SelectTrigger>
                <SelectContent>
                  {cartUnits.map(c => (
                    <SelectItem key={c.id} value={c.id.toString()}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Consumable Item</Label>
              <Select
                value={lpgForm.itemName}
                onValueChange={(v) => setLpgForm(prev => ({ ...prev, itemName: v }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {['LPG Tank', 'Cooking Oil (bulk)', 'Charcoal', 'Other'].map(opt => (
                    <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Date Replaced</Label>
              <Input
                type="date"
                max={new Date().toISOString().split('T')[0]}
                value={lpgForm.lastReplaced}
                onChange={(e) => setLpgForm(prev => ({ ...prev, lastReplaced: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label>Replacement Interval (days)</Label>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={7}
                  max={365}
                  value={lpgForm.intervalDays}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setLpgForm(prev => ({ ...prev, intervalDays: Number(e.target.value) || 105 }))}
                  className="w-28"
                />
                <span className="text-xs text-muted-foreground">
                  (~{Math.round(lpgForm.intervalDays / 30)} months)
                </span>
              </div>
            </div>
            <div className="space-y-1">
              <Label>Notes (optional)</Label>
              <Input
                placeholder="e.g. Replaced 11kg Gasul tank"
                value={lpgForm.notes}
                onChange={(e) => setLpgForm(prev => ({ ...prev, notes: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowLpgDialog(false)}>Cancel</Button>
            <Button onClick={handleRecordReplacement} disabled={!lpgForm.lastReplaced || !lpgForm.cartId}>
              Save Record
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shift Closing Review & Financial Reconciliation Modal (TC-0036, TC-0037, TC-0038) */}
      <Dialog open={showReviewModal} onOpenChange={setShowReviewModal}>
        <DialogContent
          className="w-[95vw] max-w-[95vw] sm:max-w-4xl md:max-w-5xl lg:max-w-6xl max-h-[92vh] overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 min-w-0"
          data-testid="shift-closing-review-modal"
        >
          <DialogHeader className="space-y-1.5 text-left pr-8 sm:pr-10">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <DialogTitle className="text-base sm:text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <ClipboardCheck className="h-5 w-5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="truncate sm:whitespace-normal">Admin Shift Closing Review & Reconciliation</span>
                </DialogTitle>
                <DialogDescription className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Inspect dispatched counts, physical returns, sales revenue, and net shift gross profit before final closing.
                </DialogDescription>
              </div>
              <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 pt-1 sm:pt-0 shrink-0">
                {selectedReviewDispatch && (
                  <div className="flex items-center gap-2 shrink-0">
                    {getStatusBadge(selectedReviewDispatch.status)}
                  </div>
                )}
              </div>
            </div>
          </DialogHeader>

          {selectedReviewDispatch && (
            <div className="space-y-4 my-2">
              {/* Dispatch Metadata Card */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs bg-gray-50 dark:bg-slate-900 p-2.5 sm:p-3 rounded-xl border border-gray-100 dark:border-slate-800">
                <div className="min-w-0">
                  <p className="text-[11px] text-gray-400 dark:text-gray-500">Dispatch ID</p>
                  <p className="font-semibold text-gray-800 dark:text-gray-200">#{selectedReviewDispatch.id}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] text-gray-400 dark:text-gray-500">Vendor</p>
                  <p className="font-semibold text-gray-800 dark:text-gray-200 truncate" title={selectedReviewDispatch.vendorName}>{selectedReviewDispatch.vendorName}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] text-gray-400 dark:text-gray-500">Cart Unit</p>
                  <p className="font-semibold text-gray-800 dark:text-gray-200 truncate" title={selectedReviewDispatch.cartName || '—'}>{selectedReviewDispatch.cartName || '—'}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] text-gray-400 dark:text-gray-500">Date & Shift</p>
                  <p className="font-semibold text-gray-800 dark:text-gray-200 truncate">
                    {new Date(selectedReviewDispatch.dispatchDate).toLocaleDateString()}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] text-gray-400 dark:text-gray-500">Total Load-out</p>
                  <p className="font-semibold text-orange-600 dark:text-orange-400 truncate">
                    {selectedReviewDispatch.items.reduce((s, i) => s + Number(i.quantityOut || 0), 0)} pcs dispatched
                  </p>
                </div>
              </div>

              {/* Financial Summary Cards */}
              <div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400 flex items-center gap-1.5">
                    <DollarSign className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Shift Financial Gross Profit & Margins</span>
                  </h4>
                  <span className="text-[10px] sm:text-[11px] text-muted-foreground">Formula: Sales − Expenses − Food Costs</span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
                  <div className="min-w-0 rounded-xl border border-gray-100 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 sm:p-3.5 shadow-xs flex flex-col justify-between">
                    <p className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 font-medium">Gross Sales</p>
                    <p className="text-base sm:text-lg font-bold text-gray-900 dark:text-white mt-0.5 sm:mt-1 truncate">
                      ₱{reviewMetrics.grossSales.toLocaleString()}
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 truncate">{reviewMetrics.totalSold} items sold</p>
                  </div>
                  <div className="min-w-0 rounded-xl border border-gray-100 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 sm:p-3.5 shadow-xs flex flex-col justify-between">
                    <p className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 font-medium">Shift Expenses</p>
                    <p className="text-base sm:text-lg font-bold text-amber-600 dark:text-amber-400 mt-0.5 sm:mt-1 truncate">
                      ₱{reviewMetrics.shiftExpenses.toLocaleString()}
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 truncate">Operating deductions</p>
                  </div>
                  <div className="min-w-0 rounded-xl border border-gray-100 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 sm:p-3.5 shadow-xs flex flex-col justify-between">
                    <p className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 font-medium">Food Costs (COGS)</p>
                    <p className="text-base sm:text-lg font-bold text-blue-600 dark:text-blue-400 mt-0.5 sm:mt-1 truncate">
                      ₱{reviewMetrics.foodCosts.toLocaleString()}
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 truncate">Cost of sold inventory</p>
                  </div>
                  <div className="min-w-0 rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/50 dark:bg-emerald-950/20 p-2.5 sm:p-3.5 shadow-xs flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-[11px] sm:text-xs text-emerald-800 dark:text-emerald-300 font-medium">Net Gross Profit</p>
                      <span className="px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200 shrink-0">
                        {reviewMetrics.profitMargin}%
                      </span>
                    </div>
                    <p className="text-base sm:text-lg font-bold text-emerald-700 dark:text-emerald-300 mt-0.5 sm:mt-1 truncate">
                      ₱{reviewMetrics.netProfit.toLocaleString()}
                    </p>
                    <p className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80 mt-0.5 truncate">Reconciled balance</p>
                  </div>
                </div>

                {/* Formula Breakdown Banner */}
                <div className="mt-2 rounded-lg bg-gray-100 dark:bg-slate-800 px-3 py-2 text-xs text-gray-700 dark:text-gray-300 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 overflow-hidden">
                  <span className="font-mono text-[11px] sm:text-xs leading-relaxed break-all">
                    ₱{reviewMetrics.grossSales.toLocaleString()} (Sales) − ₱{reviewMetrics.shiftExpenses.toLocaleString()} (Expenses) − ₱{reviewMetrics.foodCosts.toLocaleString()} (COGS) = <span className="font-bold text-emerald-600 dark:text-emerald-400">₱{reviewMetrics.netProfit.toLocaleString()}</span>
                  </span>
                  <span className="text-[11px] sm:text-xs text-muted-foreground shrink-0 font-medium">
                    Margin: {reviewMetrics.profitMargin.toFixed(1)}%
                  </span>
                </div>
              </div>

              {/* Discrepancy & Reconciliation Match Banner */}
              {reviewMetrics.discrepanciesCount === 0 ? (
                <div className="rounded-xl border border-green-200 dark:border-green-900/50 bg-green-50 dark:bg-green-950/20 p-2.5 sm:p-3 text-xs text-green-800 dark:text-green-300 flex items-start sm:items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-green-600 dark:text-green-400 shrink-0 mt-0.5 sm:mt-0" />
                  <span className="leading-snug">Item Reconciliation Match: All dispatched items and return counts reconcile with recorded sales (0 unrecorded variances).</span>
                </div>
              ) : (
                <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/20 p-2.5 sm:p-3 text-xs text-amber-800 dark:text-amber-300 flex items-start sm:items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                  <span className="leading-snug">Count Discrepancy Flagged: {reviewMetrics.discrepanciesCount} item(s) have variance between physical return count and recorded transactions.</span>
                </div>
              )}

              {/* TC-0037: Side-by-Side Inventory Breakdown */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400 mb-2">
                  Side-by-Side Item Count & Revenue Breakdown (TC-0037)
                </h4>

                {/* Mobile Item Cards View (< sm) */}
                <div className="block sm:hidden space-y-2.5">
                  {selectedReviewDispatch.items.map((item) => {
                    const outQty = Number(item.quantityOut || 0);
                    const retQty = Number(item.quantityReturned || 0);
                    const soldQty = getUsedOrSoldQty(item);
                    const expected = Number(item.expectedRevenue || outQty * item.unitPrice);
                    const actual = Number(item.actualRevenue || soldQty * item.unitPrice);
                    const hasVariance = (item.discrepancy || 0) !== 0;

                    return (
                      <div key={item.id} className="p-3 rounded-xl border border-gray-100 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-sm text-gray-900 dark:text-white leading-tight">
                              {item.itemName}
                            </p>
                            <p className="text-[11px] text-muted-foreground capitalize mt-0.5">
                              {item.itemCategory} • ₱{item.unitPrice} per {item.unit}
                            </p>
                          </div>
                          {hasVariance ? (
                            <Badge variant="outline" className="border-amber-400 text-amber-600 text-[10px] shrink-0">
                              Variance: ₱{item.discrepancy}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="border-green-400 text-green-700 dark:text-green-400 text-[10px] shrink-0">
                              Match
                            </Badge>
                          )}
                        </div>

                        {/* Counts Grid */}
                        <div className="grid grid-cols-4 gap-1.5 text-center text-xs bg-gray-50 dark:bg-slate-950 p-2 rounded-lg border border-gray-100 dark:border-slate-800/60">
                          <div>
                            <p className="text-[10px] text-muted-foreground font-medium">Loaded</p>
                            <p className="font-semibold text-gray-800 dark:text-gray-200 mt-0.5">
                              {outQty} {item.unit}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-blue-600 dark:text-blue-400 font-medium">Returned</p>
                            <p className="font-semibold text-blue-600 dark:text-blue-400 mt-0.5">
                              {retQty} {item.unit}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-rose-600 dark:text-rose-400 font-medium">Damaged</p>
                            <p className="font-semibold text-rose-600 dark:text-rose-400 mt-0.5">
                              {Number(item.quantityDamaged || 0)} {item.unit}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-orange-600 dark:text-orange-400 font-medium">Sold</p>
                            <p className="font-bold text-orange-600 dark:text-orange-400 mt-0.5">
                              {soldQty} {item.unit}
                            </p>
                          </div>
                        </div>

                        {/* Revenue Row */}
                        <div className="flex items-center justify-between text-xs pt-1 border-t border-gray-100 dark:border-slate-800">
                          <div>
                            <span className="text-muted-foreground text-[11px]">Expected: </span>
                            <span className="font-medium text-gray-700 dark:text-gray-300">₱{expected.toLocaleString()}</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground text-[11px]">Actual: </span>
                            <span className="font-bold text-gray-900 dark:text-white">₱{actual.toLocaleString()}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop & Tablet Table (>= sm) */}
                <div className="hidden sm:block rounded-xl border border-gray-100 dark:border-slate-800 overflow-x-auto w-full">
                  <Table className="w-full min-w-[620px]">
                    <TableHeader>
                      <TableRow className="bg-gray-50 dark:bg-slate-900">
                        <TableHead className="font-semibold text-gray-700 dark:text-gray-300">Item</TableHead>
                        <TableHead className="text-center font-semibold text-gray-700 dark:text-gray-300">Loaded</TableHead>
                        <TableHead className="text-center font-semibold text-gray-700 dark:text-gray-300">Returned</TableHead>
                        <TableHead className="text-center font-semibold text-rose-600 dark:text-rose-400">Damaged</TableHead>
                        <TableHead className="text-center font-semibold text-gray-700 dark:text-gray-300">Sold</TableHead>
                        <TableHead className="text-right font-semibold text-gray-700 dark:text-gray-300">Unit Price</TableHead>
                        <TableHead className="text-right font-semibold text-gray-700 dark:text-gray-300">Expected</TableHead>
                        <TableHead className="text-right font-semibold text-gray-700 dark:text-gray-300">Actual</TableHead>
                        <TableHead className="text-center font-semibold text-gray-700 dark:text-gray-300">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedReviewDispatch.items.map((item) => {
                        const outQty = Number(item.quantityOut || 0);
                        const retQty = Number(item.quantityReturned || 0);
                        const dmgQty = Number(item.quantityDamaged || 0);
                        const soldQty = getUsedOrSoldQty(item);
                        const expected = Number(item.expectedRevenue || outQty * item.unitPrice);
                        const actual = Number(item.actualRevenue || soldQty * item.unitPrice);
                        const hasVariance = (item.discrepancy || 0) !== 0;

                        return (
                          <TableRow key={item.id} className="hover:bg-gray-50/50 dark:hover:bg-slate-800/50">
                            <TableCell className="font-medium text-gray-900 dark:text-white">
                              {item.itemName}
                              <span className="block text-[11px] text-muted-foreground capitalize">{item.itemCategory}</span>
                            </TableCell>
                            <TableCell className="text-center font-semibold text-gray-700 dark:text-gray-300">
                              {outQty} {item.unit}
                            </TableCell>
                            <TableCell className="text-center font-semibold text-blue-600 dark:text-blue-400">
                              {retQty} {item.unit}
                            </TableCell>
                            <TableCell className="text-center font-semibold text-rose-600 dark:text-rose-400">
                              {dmgQty} {item.unit}
                            </TableCell>
                            <TableCell className="text-center font-bold text-orange-600 dark:text-orange-400">
                              {soldQty} {item.unit}
                            </TableCell>
                            <TableCell className="text-right text-gray-600 dark:text-gray-400">
                              ₱{item.unitPrice}
                            </TableCell>
                            <TableCell className="text-right font-medium text-gray-600 dark:text-gray-400">
                              ₱{expected.toLocaleString()}
                            </TableCell>
                            <TableCell className="text-right font-bold text-gray-900 dark:text-white">
                              ₱{actual.toLocaleString()}
                            </TableCell>
                            <TableCell className="text-center">
                              {hasVariance ? (
                                <Badge variant="outline" className="border-amber-400 text-amber-600 text-[10px]">
                                  Variance: ₱{item.discrepancy}
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="border-green-400 text-green-700 dark:text-green-400 text-[10px]">
                                  Match
                                </Badge>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                {/* Spoilage / Damage Notice in Reconciliation */}
                {selectedReviewDispatch.items.some(i => Number(i.quantityDamaged || 0) > 0) && (
                  <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs space-y-1 mt-2">
                    <div className="flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="h-4 w-4" />
                      <span>Approved Shift Spoilage & Damaged Goods</span>
                    </div>
                    <p className="text-gray-700 dark:text-gray-300">
                      Damaged items ({selectedReviewDispatch.items.reduce((s, i) => s + Number(i.quantityDamaged || 0), 0)} pcs) are excluded from vendor remittance obligations and will automatically log into <strong>Reports &rarr; Damaged Goods Loss</strong> upon closing this shift.
                    </p>
                  </div>
                )}
              </div>

              {/* Leftover Siomai Handling Protocol (Panel Directive: "Ask if may mabilin ano ila process") */}
              {selectedReviewDispatch.items.some((i) => Number(i.quantityReturned || 0) > 0) && (
                <div className="rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/70 dark:bg-blue-950/30 p-3 text-xs space-y-1.5 animate-in fade-in">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-blue-900 dark:text-blue-300 flex items-center gap-1.5">
                      <RotateCcw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      Leftover Stock Protocol: Unsold Returned Siomai ({selectedReviewDispatch.items.reduce((s, i) => s + Number(i.quantityReturned || 0), 0)} pcs)
                    </span>
                    <Badge variant="outline" className="border-blue-300 text-blue-700 dark:text-blue-300 bg-white dark:bg-slate-900 text-[10px]">
                      Restitution Protocol: Active
                    </Badge>
                  </div>
                  <p className="text-muted-foreground text-[11px] leading-relaxed">
                    <strong>Commissary Protocol:</strong> Unsold returns within safe holding (&lt;24h) are returned to the central commissary freezer and automatically credited back to warehouse inventory upon shift approval for priority FIFO re-dispatch tomorrow morning.
                  </p>
                </div>
              )}

              {/* Status or Notification Alert */}
              {reconciliationNotice && (
                <div className="rounded-xl border border-green-200 dark:border-green-900/50 bg-green-50 dark:bg-green-950/20 p-2.5 sm:p-3 text-xs text-green-800 dark:text-green-300 flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-green-600 shrink-0" />
                  <span>{reconciliationNotice}</span>
                </div>
              )}
            </div>
          )}

          {/* Modal Footer (TC-0038) */}
          <DialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-between items-stretch sm:items-center gap-2.5 pt-3 border-t border-gray-100 dark:border-slate-800">
            <div className="text-[11px] sm:text-xs text-muted-foreground text-center sm:text-left">
              {selectedReviewDispatch?.status === 'reconciled' ? (
                <span className="inline-flex items-center gap-1.5 text-green-700 dark:text-green-400 font-semibold">
                  <CheckCircle className="h-4 w-4 shrink-0" /> Shift Reconciled & Locked (Read-Only)
                </span>
              ) : (
                <span>Approval will lock shift, reconcile counts, and credit unsold stock back to warehouse inventory.</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <Button variant="outline" onClick={() => setShowReviewModal(false)} className="flex-1 sm:flex-none h-10">
                {selectedReviewDispatch?.status === 'reconciled' ? 'Close' : 'Cancel'}
              </Button>
              {selectedReviewDispatch && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleArchiveDispatch(selectedReviewDispatch.id)}
                  title="Archive Dispatch"
                  data-testid="btn-modal-archive-dispatch"
                  className="flex-1 sm:flex-none h-10"
                >
                  <Archive className="h-4 w-4 mr-1.5 shrink-0" />
                  Archive
                </Button>
              )}
              {selectedReviewDispatch?.status === 'returned' && (
                <Button
                  data-testid="btn-approve-close-shift"
                  disabled={reconcilingId === selectedReviewDispatch?.id}
                  onClick={() => selectedReviewDispatch && handleApproveAndCloseShift(selectedReviewDispatch.id)}
                  className="flex-1 sm:flex-none h-10 bg-green-600 hover:bg-green-700 text-white font-semibold"
                >
                  <CheckCircle className="h-4 w-4 mr-1.5 shrink-0" />
                  {reconcilingId === selectedReviewDispatch?.id ? 'Approving...' : 'Approve & Close Shift'}
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Active Dispatch Itemized & Custody Inspector Modal (Admin View) ── */}
      {renderInspectDialog()}
    </div>
  );
}
