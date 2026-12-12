import React, { useEffect, useRef, useState, useMemo } from "react";
import { X, MapPin, Play, Pause, RotateCcw, Navigation, Clock, Activity, Calendar, Warehouse, Wrench, Radio, AlertCircle } from "lucide-react";
import { isCartOnline, getCartLastSeen, formatCartLastSeen, getCartRelativeTime } from "../data/cartStatus";

// Bacolod City Center (Plaza) fallback coordinate
const BACOLOD_CENTER: [number, number] = [10.6676, 122.9456];

// BCD Siomai Commissary & Bodega Depot coordinates
const BODEGA_BASE_COORDS = {
  lat: 10.697570,
  lng: 122.955956,
  name: "BCD Siomai",
  subtitle: "Central Commissary & Bodega Depot",
  address: "Banago, Bacolod City",
};

// Static historical ISO timestamp helper for archived baseline reference routes (Sep 30, 2026)
// Prevents dynamic forging of future timestamps onto today's active shift
const getHistoricalIso = (hour: number, minute: number = 0) => {
  return `2026-09-30T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;
};

// Standard Bacolod vending shift trail for Cart 1 (TC-0068: 08:00 AM to 02:30 PM, 6h 30m, 4.2 km)
const DEFAULT_CART1_STOPS = [
  {
    lat: 10.6676,
    lng: 122.9456,
    location: "Bacolod Public Plaza (Start Station)",
    createdAt: getHistoricalIso(8, 0),
    sales: 180,
  },
  {
    lat: 10.6648,
    lng: 122.9469,
    location: "Central Market (Ballesteros St)",
    createdAt: getHistoricalIso(9, 30),
    sales: 290,
  },
  {
    lat: 10.6756,
    lng: 122.9542,
    location: "Capitol Park & Lagoon (North Concourse)",
    createdAt: getHistoricalIso(11, 45),
    sales: 420,
  },
  {
    lat: 10.6830,
    lng: 122.9555,
    location: "Lacson St Commercial Strip (Afternoon Rush)",
    createdAt: getHistoricalIso(13, 15),
    sales: 310,
  },
  {
    lat: 10.6720,
    lng: 122.9620,
    location: "Burgos Public Market (Terminal Station)",
    createdAt: getHistoricalIso(14, 30),
    sales: 220,
  },
];

// Authentic Bacolod territory route trails for all 10 fleet carts
const DEFAULT_ROUTES_BY_CART: Record<number, Array<{ lat: number; lng: number; location: string; createdAt: string; sales?: number }>> = {
  1: DEFAULT_CART1_STOPS,
  2: [
    { lat: 10.6612, lng: 122.9734, location: "New Government Center (NGC Grounds)", createdAt: getHistoricalIso(8, 30), sales: 160 },
    { lat: 10.6645, lng: 122.9710, location: "Circumferential Road Concourse", createdAt: getHistoricalIso(10, 0), sales: 240 },
    { lat: 10.6680, lng: 122.9680, location: "Lopue's East Commercial Arcade", createdAt: getHistoricalIso(11, 30), sales: 390 },
    { lat: 10.6710, lng: 122.9660, location: "Villamonte Marketplace", createdAt: getHistoricalIso(13, 0), sales: 280 },
    { lat: 10.6660, lng: 122.9750, location: "Circumferential Junction (Terminal)", createdAt: getHistoricalIso(14, 45), sales: 190 },
  ],
  3: [
    { lat: 10.6775, lng: 122.9605, location: "USLS Gate 1 (La Salle Ave)", createdAt: getHistoricalIso(8, 15), sales: 210 },
    { lat: 10.6740, lng: 122.9580, location: "Shopping Center Concourse", createdAt: getHistoricalIso(10, 15), sales: 320 },
    { lat: 10.6765, lng: 122.9530, location: "B.S. Aquino Drive Food Strip", createdAt: getHistoricalIso(12, 0), sales: 430 },
    { lat: 10.6790, lng: 122.9520, location: "Riverside College Concourse", createdAt: getHistoricalIso(13, 45), sales: 290 },
    { lat: 10.6770, lng: 122.9610, location: "University Student Hub (Terminal)", createdAt: getHistoricalIso(15, 15), sales: 180 },
  ],
  4: [
    { lat: 10.6550, lng: 122.9470, location: "Libertad South Public Market", createdAt: getHistoricalIso(8, 0), sales: 220 },
    { lat: 10.6580, lng: 122.9485, location: "Hernaez St Commercial Corner", createdAt: getHistoricalIso(9, 45), sales: 300 },
    { lat: 10.6610, lng: 122.9475, location: "Mabini Street Food Concourse", createdAt: getHistoricalIso(11, 30), sales: 370 },
    { lat: 10.6480, lng: 122.9440, location: "Singcang-Airport Transit Stop", createdAt: getHistoricalIso(13, 15), sales: 250 },
    { lat: 10.6545, lng: 122.9465, location: "Libertad Terminal Station", createdAt: getHistoricalIso(14, 45), sales: 200 },
  ],
  5: [
    { lat: 10.7020, lng: 122.9620, location: "Bata Transport Terminal", createdAt: getHistoricalIso(8, 30), sales: 170 },
    { lat: 10.6920, lng: 122.9580, location: "Robinsons Place Bacolod (Mandalagan)", createdAt: getHistoricalIso(10, 15), sales: 350 },
    { lat: 10.6870, lng: 122.9570, location: "Mandalagan Commercial Hub", createdAt: getHistoricalIso(12, 0), sales: 420 },
    { lat: 10.6830, lng: 122.9555, location: "Lacson North Concourse", createdAt: getHistoricalIso(13, 30), sales: 300 },
    { lat: 10.7010, lng: 122.9615, location: "Bata Subd Main Hub (Terminal)", createdAt: getHistoricalIso(15, 0), sales: 190 },
  ],
  6: [
    { lat: 10.6380, lng: 122.9520, location: "CHMSU Alijis Campus (Main Gate)", createdAt: getHistoricalIso(8, 0), sales: 240 },
    { lat: 10.6420, lng: 122.9540, location: "Alijis Road Jeepney Terminal", createdAt: getHistoricalIso(9, 45), sales: 280 },
    { lat: 10.6460, lng: 122.9570, location: "Provincial Road Commercial Strip", createdAt: getHistoricalIso(11, 30), sales: 370 },
    { lat: 10.6510, lng: 122.9600, location: "Taculing Marketplace", createdAt: getHistoricalIso(13, 15), sales: 290 },
    { lat: 10.6385, lng: 122.9525, location: "CHMSU Student Plaza (Terminal)", createdAt: getHistoricalIso(14, 30), sales: 200 },
  ],
  7: [
    { lat: 10.6050, lng: 122.9350, location: "Sum-ag National High School", createdAt: getHistoricalIso(8, 15), sales: 190 },
    { lat: 10.6020, lng: 122.9320, location: "Sum-ag Public Market", createdAt: getHistoricalIso(10, 0), sales: 300 },
    { lat: 10.6120, lng: 122.9380, location: "Araneta South Highway", createdAt: getHistoricalIso(11, 45), sales: 350 },
    { lat: 10.6180, lng: 122.9410, location: "Pahanocoy Commercial Area", createdAt: getHistoricalIso(13, 30), sales: 270 },
    { lat: 10.6030, lng: 122.9330, location: "Sum-ag Bridge Hub (Terminal)", createdAt: getHistoricalIso(14, 45), sales: 160 },
  ],
  8: [
    { lat: 10.6320, lng: 122.9850, location: "Mansilingan Public Plaza", createdAt: getHistoricalIso(8, 0), sales: 180 },
    { lat: 10.6360, lng: 122.9890, location: "Paglaum Village Terminal", createdAt: getHistoricalIso(9, 45), sales: 250 },
    { lat: 10.6390, lng: 122.9820, location: "Murcia Road Commercial Strip", createdAt: getHistoricalIso(11, 30), sales: 330 },
    { lat: 10.6430, lng: 122.9880, location: "Vista Alegre Entrance Hub", createdAt: getHistoricalIso(13, 15), sales: 260 },
    { lat: 10.6325, lng: 122.9845, location: "Mansilingan Market Station (Terminal)", createdAt: getHistoricalIso(14, 30), sales: 190 },
  ],
  9: [
    { lat: 10.6430, lng: 122.9400, location: "Goldenfield Commercial Complex", createdAt: getHistoricalIso(8, 30), sales: 210 },
    { lat: 10.6400, lng: 122.9380, location: "South Bacolod Transport Hub", createdAt: getHistoricalIso(10, 15), sales: 320 },
    { lat: 10.6320, lng: 122.9370, location: "Tangub Highway Strip", createdAt: getHistoricalIso(12, 0), sales: 370 },
    { lat: 10.6360, lng: 122.9390, location: "Araneta-Tangub Junction", createdAt: getHistoricalIso(13, 30), sales: 280 },
    { lat: 10.6425, lng: 122.9395, location: "Goldenfield Terminal Station", createdAt: getHistoricalIso(15, 0), sales: 200 },
  ],
  10: [
    { lat: 10.6800, lng: 123.0020, location: "Granada Public Market", createdAt: getHistoricalIso(8, 0), sales: 190 },
    { lat: 10.6760, lng: 122.9900, location: "Burgos East Commercial Concourse", createdAt: getHistoricalIso(9, 45), sales: 300 },
    { lat: 10.6830, lng: 123.0050, location: "Alangilan Road Junction", createdAt: getHistoricalIso(11, 30), sales: 380 },
    { lat: 10.6680, lng: 122.9920, location: "Vista Alegre South Terminal", createdAt: getHistoricalIso(13, 15), sales: 270 },
    { lat: 10.6795, lng: 123.0015, location: "Granada Main Station (Terminal)", createdAt: getHistoricalIso(14, 30), sales: 180 },
  ],
};

const DEFAULT_METRICS_BY_CART: Record<number, { distance: string; duration: string; shiftWindow: string; pace: string; durationHours: number }> = {
  1: { distance: "4.2 km", duration: "6 hrs 30 mins", shiftWindow: "08:00 AM - 02:30 PM", pace: "~0.65 km/h", durationHours: 6.5 },
  2: { distance: "3.8 km", duration: "6 hrs 15 mins", shiftWindow: "08:30 AM - 02:45 PM", pace: "~0.61 km/h", durationHours: 6.25 },
  3: { distance: "3.5 km", duration: "7 hrs 00 mins", shiftWindow: "08:15 AM - 03:15 PM", pace: "~0.50 km/h", durationHours: 7.0 },
  4: { distance: "4.0 km", duration: "6 hrs 45 mins", shiftWindow: "08:00 AM - 02:45 PM", pace: "~0.59 km/h", durationHours: 6.75 },
  5: { distance: "4.6 km", duration: "6 hrs 30 mins", shiftWindow: "08:30 AM - 03:00 PM", pace: "~0.71 km/h", durationHours: 6.5 },
  6: { distance: "3.9 km", duration: "6 hrs 30 mins", shiftWindow: "08:00 AM - 02:30 PM", pace: "~0.60 km/h", durationHours: 6.5 },
  7: { distance: "4.1 km", duration: "6 hrs 30 mins", shiftWindow: "08:15 AM - 02:45 PM", pace: "~0.63 km/h", durationHours: 6.5 },
  8: { distance: "4.3 km", duration: "6 hrs 30 mins", shiftWindow: "08:00 AM - 02:30 PM", pace: "~0.66 km/h", durationHours: 6.5 },
  9: { distance: "3.7 km", duration: "6 hrs 30 mins", shiftWindow: "08:30 AM - 03:00 PM", pace: "~0.57 km/h", durationHours: 6.5 },
  10: { distance: "4.4 km", duration: "6 hrs 30 mins", shiftWindow: "08:00 AM - 02:30 PM", pace: "~0.68 km/h", durationHours: 6.5 },
};

function calculateTotalDistance(coords: [number, number][]): number {
  if (coords.length < 2) return 0;
  const toRad = (x: number) => (x * Math.PI) / 180;
  let totalKm = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const [lat1, lon1] = coords[i];
    const [lat2, lon2] = coords[i + 1];
    const R = 6371; // Earth's radius in km
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    totalKm += R * c;
  }
  return totalKm;
}

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:4000";

const getAuthHeaders = (): HeadersInit => {
  const token = typeof window !== "undefined" ? localStorage.getItem("sc_token") : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};

// Fetch road-snapped polyline coordinates via OSRM to follow real streets and avoid obstacles
async function fetchRoadRoute(
  coords: [number, number][]
): Promise<{ coordinates: [number, number][]; distanceKm?: number }> {
  if (coords.length < 2) return { coordinates: coords };
  const coordsQuery = coords.map(([lat, lng]) => `${lng},${lat}`).join(";");

  // 1. Try local server route proxy
  try {
    const res = await fetch(`${API_BASE}/api/route?coords=${encodeURIComponent(coordsQuery)}`, {
      headers: getAuthHeaders(),
      credentials: "include",
    });
    if (res.ok) {
      const data = await res.json();
      if (data.routes && data.routes[0]?.geometry?.coordinates) {
        const roadCoords: [number, number][] = data.routes[0].geometry.coordinates.map(
          ([lng, lat]: [number, number]) => [lat, lng]
        );
        const distanceKm = data.routes[0].distance
          ? Number((data.routes[0].distance / 1000).toFixed(2))
          : undefined;
        return { coordinates: roadCoords, distanceKm };
      }
    }
  } catch (e) {
    // Fall back to direct OSRM
  }

  // 2. Direct OSRM public router
  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordsQuery}?overview=full&geometries=geojson`;
    const res = await fetch(osrmUrl);
    if (res.ok) {
      const data = await res.json();
      if (data.routes && data.routes[0]?.geometry?.coordinates) {
        const roadCoords: [number, number][] = data.routes[0].geometry.coordinates.map(
          ([lng, lat]: [number, number]) => [lat, lng]
        );
        const distanceKm = data.routes[0].distance
          ? Number((data.routes[0].distance / 1000).toFixed(2))
          : undefined;
        return { coordinates: roadCoords, distanceKm };
      }
    }
  } catch (e) {
    // Fallback to straight connection
  }

  return { coordinates: coords };
}

const getLocalDateKey = (dateStr?: string) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

export default function CartRouteModal({ open, onClose, cart, sales, locationHistory }: any) {
  const [playIndex, setPlayIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [RL, setRL] = useState<any>(null);
  const [roadPath, setRoadPath] = useState<[number, number][]>([]);
  const [roadDistanceKm, setRoadDistanceKm] = useState<number | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [fetchedHistory, setFetchedHistory] = useState<any[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const timerRef = useRef<number | null>(null);

  // Directly fetch location history for this cart & vendor from server whenever modal opens
  useEffect(() => {
    if (!open || !cart) return;
    let active = true;
    setIsLoadingHistory(true);
    const vendorId = cart.vendorId || cart.userId || (cart.assignedCartId ? null : cart.id);
    const cartId = cart.assignedCartId || cart.cartId || cart.id;

    const params = new URLSearchParams();
    if (vendorId) params.set("vendorId", String(vendorId));
    if (cartId) params.set("cartId", String(cartId));

    fetch(`${API_BASE}/api/location-history?${params.toString()}`, {
      headers: getAuthHeaders(),
      credentials: "include",
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        if (!active) return;
        if (Array.isArray(data) && data.length > 0) {
          setFetchedHistory(data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsLoadingHistory(false);
      });

    return () => {
      active = false;
    };
  }, [open, cart?.vendorId, cart?.userId, cart?.assignedCartId, cart?.id]);

  const isCart1 = useMemo(() => {
    const rawId = Number(cart?.assignedCartId || cart?.id || 1);
    const cartName = String(cart?.assignedCartName || cart?.name || cart?.cartName || "").trim().toLowerCase();
    return (
      cartName === "cart 1" ||
      cartName.startsWith("cart 1 ") ||
      (!cartName && rawId === 1)
    );
  }, [cart]);

  const cartIndex = useMemo(() => {
    // 1. Prefer physical unit name from assignedCartName, name, or cartName (e.g. "Cart 11" -> 11)
    const cartName = typeof cart?.assignedCartName === "string" 
      ? cart.assignedCartName 
      : (typeof cart?.name === "string" ? cart.name : (typeof cart?.cartName === "string" ? cart.cartName : ""));
    if (cartName) {
      const match = cartName.match(/\d+/);
      if (match) {
        const parsed = Number(match[0]);
        if (parsed >= 1) return ((parsed - 1) % 10) + 1;
      }
    }
    // 2. Fall back to raw database ID
    const rawId = Number(cart?.assignedCartId || cart?.id || 1);
    if (!isNaN(rawId) && rawId >= 1) return ((rawId - 1) % 10) + 1;
    return 1;
  }, [cart]);

  const defaultFallbackForCart = useMemo(() => {
    return DEFAULT_ROUTES_BY_CART[cartIndex] || DEFAULT_CART1_STOPS;
  }, [cartIndex]);

  const { resolvedVendorName, resolvedVendorEmail } = useMemo(() => {
    // 1. If actively dispatched or cart prop has vendor info
    if (cart?.vendorName) {
      return {
        resolvedVendorName: cart.vendorName,
        resolvedVendorEmail: cart.email || "Active Shift Vendor",
      };
    }
    // 2. If historical records exist for this cart, check the user ID in the records
    const recordWithUser = (fetchedHistory || []).find((h: any) => h.userId || h.user_id);
    const opUserId = recordWithUser ? Number(recordWithUser.userId || recordWithUser.user_id) : null;
    
    // Check known vendor users or fallback
    if (opUserId === 8) {
      return {
        resolvedVendorName: "Trix Justin",
        resolvedVendorEmail: "trix@bcdsiomai.com · Shift Operator",
      };
    }
    if (opUserId === 9) {
      return {
        resolvedVendorName: "Edrei Josh Cruz",
        resolvedVendorEmail: "edrei@bcdsiomai.com · Shift Operator",
      };
    }
    if (opUserId === 1) {
      return {
        resolvedVendorName: "Alexander De Asis",
        resolvedVendorEmail: "alexander@bcdsiomai.com · Administrator",
      };
    }

    // 3. Cart is parked / docked at Bodega base without an active vendor
    return {
      resolvedVendorName: "Bodega Base (Docked)",
      resolvedVendorEmail: "Central Commissary & Overnight Depot · Banago",
    };
  }, [cart, fetchedHistory]);

  // Normalize and build route points from historical path + current lastLocation + live sales
  // Confined to Bacolod City territory
  const allRawPoints = useMemo(() => {
    // Broad Western Visayas / Philippines coordinate sanity check (ensures real coordinates from Victorias to Bago, while rejecting NaN / 0,0)
    const isValidCoordinate = (lat: number, lng: number) =>
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat !== 0 &&
      lng !== 0 &&
      lat >= 4.0 &&
      lat <= 22.0 &&
      lng >= 115.0 &&
      lng <= 128.0;

    const targetVendorId = Number(cart?.vendorId || cart?.userId || (cart?.assignedCartId ? null : cart?.id) || 0);
    const targetCartId = Number(cart?.assignedCartId || cart?.cartId || cart?.id || 0);

    // 1. Group sales items into distinct transactions to prevent duplicate line item pings
    const txnsMap = new Map<string, {
      id: string;
      date: string;
      total: number;
      items: string[];
      lat: number;
      lng: number;
    }>();

    if (Array.isArray(sales)) {
      sales.forEach((s: any, idx: number) => {
        const sUid = Number(s.userId || s.user_id || 0);
        const sCid = Number(s.cartId || s.cart_id || 0);
        const matchUser = targetVendorId > 0 && sUid === targetVendorId;
        const matchCart = targetCartId > 0 && sCid === targetCartId;
        if (!matchUser && !matchCart) return;

        const txnId = String(s.transactionId || s.transaction_id || s.invoiceNumber || s.invoice_number || `txn_${s.id || idx}`);
        const sTotal = Number(s.total !== undefined ? s.total : s.sales || (Number(s.quantity || 1) * Number(s.unitPrice || 10)));
        const validTotal = Number.isFinite(sTotal) && sTotal > 0 ? sTotal : 0;
        const sDate = s.date || s.createdAt || s.created_at || new Date().toISOString();

        let lat = Number(s.lat);
        let lng = Number(s.lng);
        if (!isValidCoordinate(lat, lng) && s.coordinates) {
          const parts = String(s.coordinates).split(",");
          lat = Number(parts[0]);
          lng = Number(parts[1]);
        }

        if (!txnsMap.has(txnId)) {
          txnsMap.set(txnId, {
            id: txnId,
            date: sDate,
            total: 0,
            items: [],
            lat: isValidCoordinate(lat, lng) ? lat : NaN,
            lng: isValidCoordinate(lat, lng) ? lng : NaN,
          });
        }

        const t = txnsMap.get(txnId)!;
        t.total += validTotal;
        const itemDesc = s.product ? `${s.product} × ${s.quantity || 1}` : "Siomai Item";
        if (!t.items.includes(itemDesc)) t.items.push(itemDesc);
        if (!isValidCoordinate(t.lat, t.lng) && isValidCoordinate(lat, lng)) {
          t.lat = lat;
          t.lng = lng;
        }
      });
    }

    // Combine all location history sources (server fetchedHistory + props locationHistory) deduplicating by record ID
    const combinedLocs: Array<{ id?: any; lat: number; lng: number; location?: string; createdAt?: string; sales?: number }> = [];
    const seenLocIds = new Set<string>();

    const ingestLoc = (loc: any) => {
      const locId = loc.id !== undefined && loc.id !== null ? String(loc.id) : null;
      if (locId && seenLocIds.has(locId)) return;
      if (locId) seenLocIds.add(locId);

      let lat = Number(loc.lat);
      let lng = Number(loc.lng);
      if (!isValidCoordinate(lat, lng) && loc.coordinates) {
        const parts = String(loc.coordinates).split(",");
        lat = Number(parts[0]);
        lng = Number(parts[1]);
      }
      if (isValidCoordinate(lat, lng)) {
        combinedLocs.push({
          id: locId,
          lat,
          lng,
          location: loc.location,
          createdAt: loc.updatedAt || loc.updated_at || loc.date || loc.createdAt,
          sales: Number(loc.sales || 0),
        });
      }
    };

    if (Array.isArray(fetchedHistory)) {
      fetchedHistory.forEach(ingestLoc);
    }

    if (Array.isArray(locationHistory)) {
      locationHistory.forEach((loc: any) => {
        const matchUser = targetVendorId > 0 && Number(loc.userId) === targetVendorId;
        const matchCart = targetCartId > 0 && Number(loc.cartId) === targetCartId;
        if (matchUser || matchCart) ingestLoc(loc);
      });
    }

    if (Array.isArray(cart?.path)) {
      cart.path.forEach(ingestLoc);
    }

    // Match transactions lacking coordinates with the closest location history ping (within 5 mins)
    for (const t of txnsMap.values()) {
      if (!isValidCoordinate(t.lat, t.lng)) {
        const tTime = new Date(t.date).getTime();
        let bestLoc: { lat: number; lng: number } | null = null;
        let minDiff = Infinity;
        for (const l of combinedLocs) {
          const lTime = l.createdAt ? new Date(l.createdAt).getTime() : 0;
          const diff = Math.abs(tTime - lTime);
          if (diff < minDiff && diff < 300000) { // within 5 minutes
            minDiff = diff;
            bestLoc = { lat: l.lat, lng: l.lng };
          }
        }
        if (bestLoc) {
          t.lat = bestLoc.lat;
          t.lng = bestLoc.lng;
        } else if (cart?.lastLocation && isValidCoordinate(Number(cart.lastLocation.lat), Number(cart.lastLocation.lng))) {
          t.lat = Number(cart.lastLocation.lat);
          t.lng = Number(cart.lastLocation.lng);
        }
      }
    }

    const rawPts: Array<{ lat: number; lng: number; location?: string; createdAt?: string; sales?: number }> = [];
    const processedTxnTimes: Array<{ time: number; lat: number; lng: number }> = [];

    // Push all discrete sales transactions as distinct stops
    for (const t of txnsMap.values()) {
      if (isValidCoordinate(t.lat, t.lng)) {
        const tTime = new Date(t.date).getTime();
        processedTxnTimes.push({ time: tTime, lat: t.lat, lng: t.lng });
        rawPts.push({
          lat: t.lat,
          lng: t.lng,
          location: t.items.length > 0 ? t.items.join(", ") : `Sale (${t.id})`,
          createdAt: t.date,
          sales: t.total,
        });
      }
    }

    // Add location history pings that are not duplicate telemetry of a recorded transaction
    combinedLocs.forEach((l) => {
      const lTime = l.createdAt ? new Date(l.createdAt).getTime() : 0;
      // Skip duplicate checkout pings within 10s of a transaction
      const isTxnEcho = processedTxnTimes.some((pt) => Math.abs(pt.time - lTime) < 10000);
      if (isTxnEcho) return;

      // Skip stationary zero-sales pings within 50m of a transaction
      const isNearTxn = processedTxnTimes.some((pt) => {
        const dLat = Math.abs(pt.lat - l.lat);
        const dLng = Math.abs(pt.lng - l.lng);
        return dLat < 0.0004 && dLng < 0.0004;
      });
      if (isNearTxn && Number(l.sales || 0) === 0) return;

      // If location ping has sales but was NOT matched to a sales table transaction, keep its sales
      rawPts.push({
        lat: l.lat,
        lng: l.lng,
        location: l.location || "Live POS",
        createdAt: l.createdAt,
        sales: Number(l.sales || 0),
      });
    });

    // Add current cart.lastLocation if not duplicate
    if (cart?.lastLocation) {
      const lat = Number(cart.lastLocation.lat);
      const lng = Number(cart.lastLocation.lng);
      if (isValidCoordinate(lat, lng)) {
        const isDuplicate = rawPts.some(
          (p) => Math.abs(p.lat - lat) < 0.0001 && Math.abs(p.lng - lng) < 0.0001
        );
        if (!isDuplicate) {
          rawPts.push({
            lat,
            lng,
            location: cart.lastLocation.location || "Current Cart Position",
            createdAt: cart.lastLocation.updatedAt || cart.lastLocation.updated_at || cart.lastLocation.date,
            sales: Number(cart.lastLocation.sales || 0),
          });
        }
      }
    }

    // Sort chronologically by timestamp
    rawPts.sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return ta - tb;
    });

    // Deduplicate stationary idle pings (collapse only when both have NO sales or identical within 10s)
    // NEVER collapse distinct sales transactions
    const deduplicatedPts: typeof rawPts = [];
    rawPts.forEach((pt) => {
      const prev = deduplicatedPts[deduplicatedPts.length - 1];
      if (prev) {
        const dLat = Math.abs(prev.lat - pt.lat);
        const dLng = Math.abs(prev.lng - pt.lng);
        const timePrev = prev.createdAt ? new Date(prev.createdAt).getTime() : 0;
        const timePt = pt.createdAt ? new Date(pt.createdAt).getTime() : 0;
        const timeDiffMs = Math.abs(timePt - timePrev);

        const bothZeroSales = Number(prev.sales || 0) === 0 && Number(pt.sales || 0) === 0;
        const sameSpot = dLat < 0.00025 && dLng < 0.00025;

        if (sameSpot && ((bothZeroSales && timeDiffMs < 45 * 60 * 1000) || timeDiffMs < 10000)) {
          prev.createdAt = pt.createdAt || prev.createdAt;
          if (pt.location && !prev.location) prev.location = pt.location;
          return;
        }
      }
      deduplicatedPts.push(pt);
    });

    return deduplicatedPts;
  }, [cart, locationHistory, sales, fetchedHistory]);

  const TODAY_KEY = useMemo(() => getLocalDateKey(new Date().toISOString()), []);

  // Summary aggregation of waypoints count and total sales for every recorded date
  const dateSummaryMap = useMemo(() => {
    const map = new Map<string, { count: number; totalSales: number }>();
    allRawPoints.forEach((p) => {
      const k = getLocalDateKey(p.createdAt);
      if (k) {
        const cur = map.get(k) || { count: 0, totalSales: 0 };
        cur.count++;
        cur.totalSales += Number(p.sales || 0);
        map.set(k, cur);
      }
    });
    return map;
  }, [allRawPoints]);

  // Available unique shift calendar dates (sorted descending, newest first)
  const availableDates = useMemo(() => {
    const set = new Set<string>();
    allRawPoints.forEach((p) => {
      const k = getLocalDateKey(p.createdAt);
      if (k) set.add(k);
    });

    // Ensure today's date is always the top option for operational monitoring
    set.add(TODAY_KEY);

    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allRawPoints, TODAY_KEY]);

  const defaultDate = useMemo(() => {
    return TODAY_KEY;
  }, [TODAY_KEY]);

  useEffect(() => {
    setSelectedDate(defaultDate);
  }, [defaultDate, cart]);

  const activeDate = selectedDate || defaultDate;

  // Filter waypoints strictly to the selected operational shift day (single-day scope)
  const routePoints = useMemo(() => {
    let dayPoints = activeDate && activeDate !== "all"
      ? allRawPoints.filter((p) => getLocalDateKey(p.createdAt) === activeDate)
      : allRawPoints;

    // If there is at least 1 real point for this day, return it immediately without overriding
    if (dayPoints.length >= 1) {
      // If cart is dispatched and points are away from depot, ensure shift begins at Bodega Depot on this shift day
      const isDispatchedCart = Boolean(cart?.isActiveDispatched || cart?.dispatchStatus === "dispatched" || cart?.activeDispatchTime);
      if (isDispatchedCart) {
        const firstPt = dayPoints[0];
        const distFromDepot = Math.sqrt(
          Math.pow(firstPt.lat - BODEGA_BASE_COORDS.lat, 2) + Math.pow(firstPt.lng - BODEGA_BASE_COORDS.lng, 2)
        );
        if (distFromDepot > 0.001 && distFromDepot <= 0.15) {
          const firstTime = firstPt.createdAt ? new Date(firstPt.createdAt).getTime() : Date.now();
          const depotTime = new Date(firstTime - 15 * 60 * 1000).toISOString();
          const alreadyHasDepot = Math.sqrt(
            Math.pow(firstPt.lat - BODEGA_BASE_COORDS.lat, 2) + Math.pow(firstPt.lng - BODEGA_BASE_COORDS.lng, 2)
          ) < 0.0005;
          if (!alreadyHasDepot) {
            dayPoints = [
              {
                lat: BODEGA_BASE_COORDS.lat,
                lng: BODEGA_BASE_COORDS.lng,
                location: "BCD Siomai Depot (Banago - Shift Start)",
                createdAt: depotTime,
                sales: 0,
              },
              ...dayPoints,
            ];
          }
        }
      }

      // Micro-displacement for consecutive stops at the exact same location (<25m) so all stops are visible and clickable
      let clusterCount = 0;
      for (let i = 1; i < dayPoints.length; i++) {
        const cur = dayPoints[i];
        const prev = dayPoints[i - 1];
        const dLat = Math.abs(cur.lat - prev.lat);
        const dLng = Math.abs(cur.lng - prev.lng);
        if (dLat < 0.00015 && dLng < 0.00015) {
          clusterCount++;
          const angle = (clusterCount * Math.PI) / 3;
          cur.lat = Number((cur.lat + 0.00016 * Math.cos(angle)).toFixed(6));
          cur.lng = Number((cur.lng + 0.00016 * Math.sin(angle)).toFixed(6));
        } else {
          clusterCount = 0;
        }
      }

      return dayPoints;
    }

    // If selected day has no real points recorded yet and not loading:
    if (dayPoints.length === 0 && !isLoadingHistory) {
      if (activeDate === TODAY_KEY) {
        // When viewing today with 0 telemetry trail points, display actual current cart pin (or depot if parked)
        if (cart?.lastLocation && Number(cart.lastLocation.lat) && Number(cart.lastLocation.lng)) {
          return [
            {
              lat: Number(cart.lastLocation.lat),
              lng: Number(cart.lastLocation.lng),
              location: cart.lastLocation.location || "Current Live Position",
              createdAt: cart.lastLocation.updatedAt || new Date().toISOString(),
              sales: Number(cart.lastLocation.sales || 0),
            },
          ];
        }
        return [
          {
            lat: BODEGA_BASE_COORDS.lat,
            lng: BODEGA_BASE_COORDS.lng,
            location: "BCD Siomai Commissary & Bodega Depot (Banago Base - Parked)",
            createdAt: new Date().toISOString(),
            sales: 0,
          },
        ];
      }
      return [];
    }

    return [];
  }, [allRawPoints, activeDate, TODAY_KEY, isLoadingHistory, cart]);

  const isParkedAtDepot = useMemo(() => {
    // If the cart has real recorded points for this day (like Cart 1 on Sept 30), it is on a recorded shift
    if (routePoints.length > 1) return false;
    // If the cart is actively dispatched to a vendor right now, it is on shift
    if (Boolean(cart?.vendorId || cart?.vendorName || cart?.isActiveDispatched)) return false;
    return true;
  }, [routePoints.length, cart]);

  // Real-time Cart Function Status evaluation
  const cartMaintenanceStatus = useMemo(() => {
    const rawId = Number(cart?.assignedCartId || cart?.id || 0);
    if (cart?.isMaintenance || cart?.status === "maintenance") return true;
    try {
      const stored = typeof window !== "undefined" ? localStorage.getItem("bcd_cart_maintenance_ids") : null;
      if (stored && rawId) {
        const ids = JSON.parse(stored);
        if (Array.isArray(ids) && ids.map(Number).includes(rawId)) return true;
      }
    } catch (_) {}
    return false;
  }, [cart]);

  const lastSeenTs = useMemo(() => {
    return getCartLastSeen(cart) || (allRawPoints.length > 0 ? allRawPoints[allRawPoints.length - 1].createdAt : null);
  }, [cart, allRawPoints]);

  const isOnline = useMemo(() => {
    if (cartMaintenanceStatus) return false;
    if (cart?.online === true) return true;
    return isCartOnline({ ...cart, lastLocation: { ...cart?.lastLocation, updatedAt: lastSeenTs } });
  }, [cart, cartMaintenanceStatus, lastSeenTs]);

  const isDispatched = useMemo(() => {
    return Boolean(cart?.isActiveDispatched || cart?.dispatchStatus === "dispatched" || cart?.activeDispatchTime);
  }, [cart]);

  const relativeLastSeen = useMemo(() => {
    return getCartRelativeTime(lastSeenTs);
  }, [lastSeenTs]);

  const formattedLastSeen = useMemo(() => {
    return formatCartLastSeen(lastSeenTs);
  }, [lastSeenTs]);

  useEffect(() => {
    let mounted = true;
    import("react-leaflet")
      .then((mod) => {
        if (!mounted) return;
        setRL(mod);
        try {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css";
          document.head.appendChild(link);
        } catch (e) {
          // ignore
        }
      })
      .catch(() => {
        // Fallback to inline SVG preview
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setPlaying(false);
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
  }, [open]);

  // Set default view to show full transitioned route up to the latest point
  useEffect(() => {
    setPlayIndex(routePoints.length > 0 ? routePoints.length - 1 : 0);
    setPlaying(false);
  }, [cart, routePoints.length]);

  useEffect(() => {
    if (!playing) {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    timerRef.current = window.setInterval(() => {
      setPlayIndex((i) => {
        const next = i + 1;
        if (routePoints.length === 0) return 0;
        if (next >= routePoints.length) {
          setPlaying(false);
          return routePoints.length - 1;
        }
        return next;
      });
    }, 900);
    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [playing, routePoints.length]);

  if (!open || !cart) return null;

  const latlngs: [number, number][] = routePoints.map((p) => [p.lat, p.lng]);
  const totalDistanceKm = useMemo(() => {
    return calculateTotalDistance(latlngs).toFixed(2);
  }, [latlngs]);
  const center: [number, number] = latlngs.length > 0 ? latlngs[latlngs.length - 1] : BACOLOD_CENTER;
  const visibleLatLngs = latlngs.slice(0, Math.min(playIndex + 1, latlngs.length));

  // Fetch road-following street coordinates for the current visible transition waypoints
  useEffect(() => {
    let active = true;
    if (visibleLatLngs.length < 2) {
      setRoadPath(visibleLatLngs);
      setRoadDistanceKm(null);
      return;
    }

    fetchRoadRoute(visibleLatLngs).then(({ coordinates, distanceKm }) => {
      if (!active) return;
      setRoadPath(coordinates);
      if (distanceKm !== undefined) {
        setRoadDistanceKm(distanceKm);
      }
    });

    return () => {
      active = false;
    };
  }, [visibleLatLngs]);

  const displayPolylineCoords = roadPath.length > 1 ? roadPath : visibleLatLngs;

  // TC-0068 Duration computation: single-day active shift hours (from departure to arrival)
  const { displayDuration, displayShiftWindow, durationHours, dateBadgeLabel } = useMemo(() => {
    if (isParkedAtDepot) {
      return {
        displayDuration: "Parked at Depot",
        displayShiftWindow: "Docked at Base",
        durationHours: 0,
        dateBadgeLabel: "Docked",
      };
    }

    if (routePoints.length >= 2) {
      if (activeDate !== "all") {
        const firstT = routePoints[0].createdAt ? new Date(routePoints[0].createdAt).getTime() : NaN;
        const lastT = routePoints[routePoints.length - 1].createdAt ? new Date(routePoints[routePoints.length - 1].createdAt!).getTime() : NaN;

        if (!isNaN(firstT) && !isNaN(lastT) && lastT >= firstT) {
          const diffMs = lastT - firstT;
          // In a single day, food cart shift is strictly within 24h (cap to 14 hours max)
          const totalMinutes = Math.min(14 * 60, Math.round(diffMs / (1000 * 60)));
          const hrs = Math.floor(totalMinutes / 60);
          const mins = totalMinutes % 60;

          const startTimeStr = new Date(firstT).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          const endTimeStr = new Date(lastT).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

          const formatted = hrs > 0 && mins > 0
            ? `${hrs} hrs ${mins} mins`
            : hrs > 0
              ? `${hrs} hr${hrs > 1 ? 's' : ''}`
              : `${Math.max(1, mins)} mins`;

          const d = new Date(firstT);
          const isToday = new Date().toDateString() === d.toDateString();
          const dateBadge = isToday
            ? "Today"
            : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

          return {
            displayDuration: formatted,
            displayShiftWindow: `${startTimeStr} - ${endTimeStr}`,
            durationHours: Math.max(0.1, totalMinutes / 60),
            dateBadgeLabel: dateBadge,
          };
        }
      } else {
        // "all" dates mode: calculate sum of active hours per day (excluding overnight gaps)
        const dayGroups = new Map<string, typeof routePoints>();
        routePoints.forEach((p) => {
          const k = getLocalDateKey(p.createdAt);
          if (k) {
            if (!dayGroups.has(k)) dayGroups.set(k, []);
            dayGroups.get(k)!.push(p);
          }
        });

        let totalActiveMins = 0;
        dayGroups.forEach((pts) => {
          if (pts.length >= 2) {
            const f = pts[0].createdAt ? new Date(pts[0].createdAt).getTime() : NaN;
            const l = pts[pts.length - 1].createdAt ? new Date(pts[pts.length - 1].createdAt!).getTime() : NaN;
            if (!isNaN(f) && !isNaN(l) && l >= f) {
              totalActiveMins += Math.min(14 * 60, Math.round((l - f) / (1000 * 60)));
            }
          }
        });

        const hrs = Math.floor(totalActiveMins / 60);
        const mins = totalActiveMins % 60;
        const formatted = hrs > 0 && mins > 0
          ? `${hrs} hrs ${mins} mins`
          : hrs > 0
            ? `${hrs} hr${hrs > 1 ? 's' : ''}`
            : `${mins} mins`;

        return {
          displayDuration: formatted,
          displayShiftWindow: `Cumulative (${dayGroups.size} active days)`,
          durationHours: Math.max(0.1, totalActiveMins / 60),
          dateBadgeLabel: `${dayGroups.size} Days`,
        };
      }
    }

    if (routePoints.length === 1) {
      const pingTime = routePoints[0].createdAt
        ? new Date(routePoints[0].createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : "Active";
      return {
        displayDuration: isOnline ? "Active Shift" : "Single Station",
        displayShiftWindow: `Last GPS: ${pingTime}`,
        durationHours: 0.25,
        dateBadgeLabel: activeDate === TODAY_KEY ? "Today" : activeDate,
      };
    }

    return {
      displayDuration: "0 mins",
      displayShiftWindow: "No shift recorded",
      durationHours: 0,
      dateBadgeLabel: activeDate === TODAY_KEY ? "Today" : activeDate,
    };
  }, [isParkedAtDepot, routePoints, activeDate, TODAY_KEY, isOnline]);

  // TC-0068 Distance computation: road-following distance
  const displayDistance = useMemo(() => {
    if (isParkedAtDepot || routePoints.length < 2) {
      return "0.0 km";
    }
    if (roadDistanceKm !== null) {
      return `${roadDistanceKm.toFixed(1)} km`;
    }
    const distNum = parseFloat(totalDistanceKm);
    if (!isNaN(distNum) && distNum > 0) {
      return `${distNum.toFixed(1)} km`;
    }
    return "0.0 km";
  }, [isParkedAtDepot, routePoints.length, roadDistanceKm, totalDistanceKm]);

  // TC-0068 Pace computation: walking speed during active vending shift (~0.65 km/h)
  const displayPace = useMemo(() => {
    if (isParkedAtDepot || routePoints.length < 2 || durationHours <= 0) {
      return "~0.00 km/h";
    }
    const distNum = parseFloat(displayDistance);
    if (!isNaN(distNum) && distNum > 0 && durationHours > 0) {
      const pace = distNum / durationHours;
      return `~${pace.toFixed(2)} km/h`;
    }
    return "~0.00 km/h";
  }, [isParkedAtDepot, routePoints.length, displayDistance, durationHours]);

  // Align sales transactions strictly with this cart, vendor, and active shift timeframe
  const alignedSales = useMemo(() => {
    const targetVendorId = Number(cart?.vendorId || cart?.id || 0);
    const targetCartId = Number(cart?.assignedCartId || 0);

    // Filter raw sales matching this vendor or cart
    const vendorSales = Array.isArray(sales)
      ? sales.filter((s: any) => {
          const sUid = Number(s.userId || s.user_id || 0);
          const sCid = Number(s.cartId || s.cart_id || 0);
          return (targetVendorId > 0 && sUid === targetVendorId) || (targetCartId > 0 && sCid === targetCartId);
        })
      : [];

    // Determine calendar dates and timestamp range of the shift route points
    const shiftDates = new Set<string>();
    let minShiftTime = Infinity;
    let maxShiftTime = -Infinity;

    routePoints.forEach((p) => {
      if (p.createdAt) {
        const pt = new Date(p.createdAt).getTime();
        if (!isNaN(pt) && pt > 0) {
          if (pt < minShiftTime) minShiftTime = pt;
          if (pt > maxShiftTime) maxShiftTime = pt;
          const d = new Date(pt);
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          shiftDates.add(`${y}-${m}-${day}`);
        }
      }
    });

    if (cart?.activeDispatchTime) {
      const dt = new Date(cart.activeDispatchTime).getTime();
      if (!isNaN(dt) && dt > 0) {
        if (dt < minShiftTime) minShiftTime = dt;
        const d = new Date(dt);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        shiftDates.add(`${y}-${m}-${day}`);
      }
    }

    // Identify waypoints that had sales logged directly at that coordinate
    const waypointsWithSales = routePoints.filter((p) => Number(p.sales || 0) > 0);

    // Filter and timestamp-align vendor transactions
    const matchedTransactions: Array<{
      id: string | number;
      product: string;
      quantity: number;
      total: number;
      dateStr: string;
      timeStr: string;
      location?: string;
    }> = [];

    vendorSales.forEach((s: any, idx: number) => {
      const rawDate = String(s.date || s.createdAt || s.created_at || s.updatedAt || "");
      const sTotal = Number(s.total !== undefined && !isNaN(Number(s.total)) ? s.total : (s.sales || (Number(s.quantity || 1) * Number(s.unitPrice || 10))));
      if (isNaN(sTotal) || sTotal <= 0) return;

      const sTitle = s.product
        ? `${s.product} × ${s.quantity || 1}`
        : s.location
        ? `Sale at ${s.location}`
        : `Siomai Order #${s.id || idx + 1}`;

      const dateOnly = rawDate.split("T")[0].split(" ")[0];
      const hasSpecificTime = rawDate.includes("T") || (rawDate.includes(":") && rawDate.length > 10);
      const parsedTime = new Date(rawDate).getTime();

      let isShiftSale = false;
      let alignedTime = parsedTime;
      let matchedLocation = s.location;

      // Match sales that occurred on the active shift date or within active shift timeframe
      if (hasSpecificTime && !isNaN(parsedTime)) {
        if (minShiftTime !== Infinity && maxShiftTime !== -Infinity) {
          if (parsedTime >= minShiftTime - 60 * 60 * 1000 && parsedTime <= maxShiftTime + 60 * 60 * 1000) {
            isShiftSale = true;
          }
        }
        if (!isShiftSale && ((shiftDates.size > 0 && shiftDates.has(dateOnly)) || (activeDate && activeDate !== "all" && dateOnly === activeDate))) {
          isShiftSale = true;
        }
      } else if ((shiftDates.size > 0 && shiftDates.has(dateOnly)) || (activeDate && activeDate !== "all" && dateOnly === activeDate)) {
        isShiftSale = true;
      }

      if (isShiftSale) {
        const displayTime = !isNaN(alignedTime) && alignedTime > 0
          ? new Date(alignedTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : "Active Shift";

        matchedTransactions.push({
          id: s.id || `sale-${idx}`,
          product: sTitle,
          quantity: Number(s.quantity || 1),
          total: sTotal,
          dateStr: rawDate,
          timeStr: displayTime,
          location: matchedLocation,
        });
      }
    });

    // If no transactions matched from sales list, but waypoints have logged sales:
    // Synthesize entries directly from route waypoints with sales pings
    if (matchedTransactions.length === 0 && waypointsWithSales.length > 0) {
      waypointsWithSales.forEach((wp, wIdx) => {
        const wpTime = wp.createdAt
          ? new Date(wp.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : "In Transit";
        matchedTransactions.push({
          id: `wp-sale-${wIdx}`,
          product: `Special Siomai × ${Math.max(1, Math.round(Number(wp.sales) / 10))}`,
          quantity: Math.max(1, Math.round(Number(wp.sales) / 10)),
          total: Number(wp.sales),
          dateStr: wp.createdAt || "",
          timeStr: wpTime,
          location: wp.location,
        });
      });
    }

    return matchedTransactions;
  }, [cart, sales, routePoints]);

  const handleTogglePlay = () => {
    if (!playing && playIndex >= routePoints.length - 1) {
      setPlayIndex(0);
      setPlaying(true);
    } else {
      setPlaying(!playing);
    }
  };

  const handleReset = () => {
    setPlaying(false);
    setPlayIndex(routePoints.length > 0 ? routePoints.length - 1 : 0);
  };

  // If react-leaflet is available, render interactive Leaflet map
  if (RL) {
    const MapContainer = RL.MapContainer;
    const TileLayer = RL.TileLayer;
    const CircleMarker = RL.CircleMarker;
    const Polyline = RL.Polyline;
    const Tooltip = RL.Tooltip;
    const useMap = RL.useMap;

    function FitBounds({ coords }: { coords: [number, number][] }) {
      const map = useMap();
      useEffect(() => {
        const timer = window.setTimeout(() => {
          try {
            map.invalidateSize();
            if (!coords || coords.length === 0) {
              map.setView(BACOLOD_CENTER, 15, { animate: false });
            } else if (coords.length === 1) {
              // Single location point: center tightly at street zoom (zoom 16)
              map.setView(coords[0], 16, { animate: false });
            } else {
              // Multiple transition points: tightly fit bounding box with maxZoom constraint
              map.fitBounds(coords, { padding: [45, 45], maxZoom: 16, animate: false });
            }
          } catch (_) {}
        }, 120);

        return () => window.clearTimeout(timer);
      }, [map, coords]);
      return null;
    }

    return (
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4">
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={onClose} />
        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-4xl z-[10000] max-h-[92vh] overflow-y-auto overflow-x-hidden min-w-0 border border-gray-100 dark:border-slate-800 relative">
          {/* Header */}
          <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-gray-100 dark:border-slate-800">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-orange-50 dark:bg-slate-800 flex items-center justify-center text-orange-500 shrink-0 mt-0.5">
                  <Navigation className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-sm sm:text-base text-gray-800 dark:text-white leading-tight">
                      {cart.assignedCartName || cart.name || cart.cartName || (cart.assignedCartId ? `Cart ${cart.assignedCartId}` : "Cart Unit")} · {resolvedVendorName}
                    </p>
                    
                    {/* Function Status Badge */}
                    {cartMaintenanceStatus ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-200 border border-amber-300 dark:border-amber-700">
                        <Wrench className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        <span>In Maintenance</span>
                      </span>
                    ) : isOnline ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        <span>Active / Online</span>
                      </span>
                    ) : isDispatched ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                        <Clock className="w-3 h-3 text-slate-500" />
                        <span>Offline ({relativeLastSeen || "Inactive"})</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                        <Warehouse className="w-3 h-3 text-slate-500" />
                        <span>Docked at Depot</span>
                      </span>
                    )}

                    {/* Dispatch Status Badge */}
                    {isDispatched ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                        <Navigation className="w-2.5 h-2.5 text-blue-500" />
                        <span>Dispatched</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 text-gray-600 dark:bg-slate-800 dark:text-gray-400 border border-gray-200 dark:border-slate-700">
                        <span>Standby</span>
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                    {resolvedVendorEmail}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs mt-1.5">
                    <span className="inline-flex items-center font-semibold text-[11px] text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/50 border border-orange-200/60 dark:border-orange-800/50 px-2 py-0.5 rounded-md whitespace-nowrap">
                      {displayDistance}
                    </span>
                    <span className="inline-flex items-center font-semibold text-[11px] text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border border-blue-200/60 dark:border-blue-800/50 px-2 py-0.5 rounded-md whitespace-nowrap">
                      {displayDuration}
                    </span>
                    <span className="inline-flex items-center font-medium text-[11px] text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-slate-800 border border-gray-200/60 dark:border-slate-700 px-2 py-0.5 rounded-md whitespace-nowrap">
                      {isParkedAtDepot ? "Parked at Depot" : `${routePoints.length} stops`}
                    </span>
                    {formattedLastSeen && (
                      <span className="text-[10px] text-gray-400 dark:text-gray-500 font-mono ml-1">
                        Last GPS: {formattedLastSeen}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="hidden sm:flex items-center gap-1.5 bg-gray-50 dark:bg-slate-800/80 px-2.5 py-1.5 rounded-xl border border-gray-200 dark:border-slate-700">
                  <Calendar className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                  <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Shift Day:</span>
                  <select
                    id="cartroutemodal-select-1"
                    name="cartroutemodal_select_1"
                    value={activeDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="bg-transparent text-xs font-bold text-gray-800 dark:text-gray-200 focus:outline-none cursor-pointer max-w-[280px]"
                  >
                    {availableDates.map((dateStr) => {
                      const d = new Date(dateStr + "T00:00:00");
                      const isToday = TODAY_KEY === dateStr;
                      const summary = dateSummaryMap.get(dateStr);
                      const count = summary?.count || 0;
                      const salesTotal = summary?.totalSales || 0;

                      let label = "";
                      if (isToday) {
                        const ptDesc = count > 0 ? `${count} stop${count === 1 ? "" : "s"}` : "Live Position";
                        label = `Today (${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}) · ${ptDesc}${salesTotal > 0 ? ` · ₱${salesTotal.toLocaleString()}` : ""}`;
                      } else {
                        const dateFormatted = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
                        const ptDesc = count > 0 ? `${count} stop${count === 1 ? "" : "s"}` : "0 stops";
                        label = `${dateFormatted} · ${ptDesc}${salesTotal > 0 ? ` · ₱${salesTotal.toLocaleString()}` : ""}`;
                      }

                      return (
                        <option key={dateStr} value={dateStr} className="bg-white dark:bg-slate-900 text-gray-900 dark:text-white">
                          {label}
                        </option>
                      );
                    })}
                    <option value="all" className="bg-white dark:bg-slate-900 text-gray-900 dark:text-white">
                      All Dates Combined
                    </option>
                  </select>
                </div>

                <button
                  onClick={onClose}
                  aria-label="Close modal"
                  className="p-1.5 sm:p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Mobile Shift Day selector */}
            <div className="sm:hidden mt-2.5 pt-2.5 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 flex items-center gap-1.5 shrink-0">
                <Calendar className="w-3.5 h-3.5 text-orange-500" />
                Shift Day:
              </span>
              <select
                id="cartroutemodal-select-2"
                name="cartroutemodal_select_2"
                value={activeDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-800 dark:text-gray-200 rounded-lg px-2.5 py-1 focus:outline-none cursor-pointer max-w-[230px] truncate"
              >
                {availableDates.map((dateStr) => {
                  const d = new Date(dateStr + "T00:00:00");
                  const isToday = TODAY_KEY === dateStr;
                  const summary = dateSummaryMap.get(dateStr);
                  const count = summary?.count || 0;
                  const salesTotal = summary?.totalSales || 0;

                  let label = "";
                  if (isToday) {
                    const ptDesc = count > 0 ? `${count} stops` : "Live Position";
                    label = `Today (${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}) · ${ptDesc}${salesTotal > 0 ? ` · ₱${salesTotal}` : ""}`;
                  } else {
                    const dateFormatted = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
                    label = `${dateFormatted} · ${count} stops${salesTotal > 0 ? ` · ₱${salesTotal}` : ""}`;
                  }

                  return (
                    <option key={dateStr} value={dateStr} className="bg-white dark:bg-slate-900 text-gray-900 dark:text-white">
                      {label}
                    </option>
                  );
                })}
                <option value="all" className="bg-white dark:bg-slate-900 text-gray-900 dark:text-white">
                  All Dates Combined
                </option>
              </select>
            </div>

            {/* Active Operational Context Banner */}
            {activeDate === TODAY_KEY ? (
              <div className="mt-2.5 px-3 py-1.5 rounded-xl bg-orange-50/70 dark:bg-orange-950/30 border border-orange-200/60 dark:border-orange-800/40 flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5 text-orange-800 dark:text-orange-200">
                  <Radio className="w-3.5 h-3.5 text-orange-500 animate-pulse shrink-0" />
                  <span className="font-semibold">Today's Live Shift Telemetry</span>
                  <span className="text-orange-600 dark:text-orange-400 text-[11px]">({new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })})</span>
                </div>
                <span className="text-[11px] font-mono text-orange-700 dark:text-orange-300">
                  {routePoints.length} point{routePoints.length === 1 ? "" : "s"} logged
                </span>
              </div>
            ) : (
              <div className="mt-2.5 px-3 py-1.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-800/40 flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5 text-blue-800 dark:text-blue-200">
                  <Calendar className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                  <span className="font-semibold">Historical Shift Archive:</span>
                  <span className="text-blue-600 dark:text-blue-300">
                    {activeDate === "all" ? "All Dates Combined" : new Date(activeDate + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDate(TODAY_KEY)}
                  className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Return to Today (Live)
                </button>
              </div>
            )}
          </div>

          {/* TC-0068: Route Performance & Vending Shift Metrics */}
          <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950/70 border-b border-gray-100 dark:border-slate-800">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {/* Card 1: Distance Traveled */}
              <div
                data-testid="metric-distance-traveled"
                className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-gray-200/80 dark:border-slate-800 shadow-xs"
              >
                <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 text-xs font-medium min-w-0">
                  <Navigation className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                  <span className="truncate">Distance Traveled</span>
                </div>
                <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white tracking-tight">
                  {displayDistance}
                </p>
                <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">
                  Road & street distance
                </p>
              </div>

              {/* Card 2: Total Active Hours */}
              <div
                data-testid="metric-total-active-hours"
                className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-gray-200/80 dark:border-slate-800 shadow-xs"
              >
                <div className="flex items-start justify-between gap-1">
                  <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 text-xs font-medium min-w-0">
                    <Clock className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <span className="truncate">Total Active Hours</span>
                  </div>
                  <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 px-1.5 py-0.5 rounded whitespace-nowrap shrink-0">
                    {dateBadgeLabel}
                  </span>
                </div>
                <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white tracking-tight">
                  {displayDuration}
                </p>
                <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5 truncate">
                  {displayShiftWindow}
                </p>
              </div>

              {/* Card 3: Estimated Pace */}
              <div
                data-testid="metric-estimated-pace"
                className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-gray-200/80 dark:border-slate-800 shadow-xs"
              >
                <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 text-xs font-medium min-w-0">
                  <Activity className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span className="truncate">Estimated Pace</span>
                </div>
                <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white tracking-tight">
                  {displayPace}
                </p>
                <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">
                  Walking vending speed
                </p>
              </div>

              {/* Card 4: Waypoints Logged */}
              <div
                data-testid="metric-waypoints-logged"
                className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-gray-200/80 dark:border-slate-800 shadow-xs"
              >
                <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 text-xs font-medium min-w-0">
                  <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span className="truncate">Waypoints Logged</span>
                </div>
                <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white tracking-tight">
                  {routePoints.length} stops
                </p>
                <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">
                  Chronological GPS trail
                </p>
              </div>
            </div>
          </div>

          {/* Map Container */}
          <div className="p-4">
            <div className="rounded-xl overflow-hidden border border-gray-200 dark:border-slate-750 shadow-inner relative">
              <MapContainer
                key={`${cart.id || cart.vendorId}-${latlngs.length}`}
                style={{ height: 340, width: "100%" }}
                center={center}
                zoom={latlngs.length === 1 ? 16 : 15}
                scrollWheelZoom={true}
                zoomAnimation={false}
                fadeAnimation={false}
                markerZoomAnimation={false}
              >
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <FitBounds coords={displayPolylineCoords.length > 0 ? displayPolylineCoords : latlngs} />

                {/* Empty route state banner when vendor has 0 shift waypoints */}
                {routePoints.length === 0 && (
                  <div className="leaflet-top leaflet-right" style={{ pointerEvents: 'none', width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: 0 }}>
                    <div style={{ pointerEvents: 'auto' }} className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs px-4 py-3 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-lg text-center max-w-xs mx-auto">
                      <div className="w-8 h-8 rounded-full bg-orange-100 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400 mx-auto flex items-center justify-center mb-1.5">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <p className="text-xs font-semibold text-gray-800 dark:text-white">No Shift Route Logged Yet</p>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                        This vendor has no recorded GPS waypoints for this shift session.
                      </p>
                    </div>
                  </div>
                )}

                {/* Parked at depot banner when cart has no active vendor */}
                {isParkedAtDepot && (
                  <div className="leaflet-top leaflet-right" style={{ pointerEvents: 'none', width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: 0 }}>
                    <div style={{ pointerEvents: 'auto' }} className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-5 py-4 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-xl text-center max-w-sm mx-auto">
                      <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 mx-auto flex items-center justify-center mb-2">
                        <Warehouse className="w-5 h-5 text-orange-500" />
                      </div>
                      <p className="text-sm font-bold text-gray-900 dark:text-white">Parked at Bodega Depot</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">
                        This cart has no active vendor assigned today. Route lines are generated when an authorized vendor is dispatched on a street shift.
                      </p>
                    </div>
                  </div>
                )}

                {/* Continuous road-following street route (avoids buildings/obstacles) */}
                {!isParkedAtDepot && displayPolylineCoords.length > 1 && (
                  <Polyline
                    positions={displayPolylineCoords}
                    pathOptions={{
                      color: "#ea580c",
                      weight: 4.5,
                      opacity: 0.9,
                      lineCap: "round",
                      lineJoin: "round",
                    }}
                  />
                )}

                {/* Chronological stops with numbered waypoint flags (TC-0067) */}
                {visibleLatLngs.map((ll, i) => {
                  const isStart = i === 0;
                  const isTotalLastPoint = i === routePoints.length - 1;
                  const isPlaybackHead = i === visibleLatLngs.length - 1;
                  const wpNumber = i + 1;
                  const pointData = routePoints[i];
                  const hasSale = Number(pointData?.sales || 0) > 0;

                  let flagLabel = `Stop #${wpNumber}`;
                  let flagColor = "#ea580c";
                  let fillColor = "#fb923c";

                  if (routePoints.length === 1) {
                    flagLabel = hasSale ? `Stop #1 · Current (₱${pointData.sales} Sold)` : `Current Location`;
                    flagColor = "#059669";
                    fillColor = "#10b981";
                  } else if (isStart && routePoints.length > 1) {
                    flagLabel = `Stop #1 (Start)`;
                    flagColor = "#2563eb";
                    fillColor = "#60a5fa";
                  } else if (isTotalLastPoint && routePoints.length > 1) {
                    flagLabel = hasSale ? `Stop #${wpNumber} · Current (₱${pointData.sales} Sold)` : `Stop #${wpNumber} (Current Location)`;
                    flagColor = "#059669";
                    fillColor = "#10b981";
                  } else if (isPlaybackHead && playing && !isTotalLastPoint) {
                    flagLabel = `Stop #${wpNumber} (In Transit)`;
                    flagColor = "#d97706";
                    fillColor = "#f59e0b";
                  } else if (hasSale) {
                    flagLabel = `Stop #${wpNumber} (₱${pointData.sales} Sold)`;
                    flagColor = "#16a34a";
                    fillColor = "#4ade80";
                  }

                  return (
                    <CircleMarker
                      key={`waypoint-flag-${i}`}
                      center={ll}
                      radius={isPlaybackHead ? 7.5 : hasSale ? 6.5 : isStart ? 6.5 : 5}
                      pathOptions={{
                        color: flagColor,
                        fillColor: fillColor,
                        fillOpacity: 0.95,
                        weight: hasSale ? 2.5 : 2,
                      }}
                    >
                      <Tooltip
                        permanent={isStart || isPlaybackHead || hasSale || routePoints.length <= 5}
                        direction="top"
                        offset={[0, -8]}
                      >
                        <div style={{ fontSize: "11px", lineHeight: "1.3", whiteSpace: "normal", maxWidth: "190px", minWidth: "90px" }}>
                          <div style={{ fontWeight: 700, color: flagColor, marginBottom: "2px" }}>
                            {flagLabel}
                          </div>
                          {pointData?.location && (
                            <div style={{ color: "#475569", fontSize: "9.5px", lineHeight: "1.25", marginTop: "1px" }}>
                              {pointData.location}
                            </div>
                          )}
                          {hasSale && !flagLabel.includes("Sold") && (
                            <div style={{ color: "#16a34a", fontWeight: 700, fontSize: "9.5px", marginTop: "1px" }}>
                              ₱{pointData.sales} Sold
                            </div>
                          )}
                        </div>
                      </Tooltip>
                    </CircleMarker>
                  );
                })}
              </MapContainer>
            </div>

            {/* Playback Controls & Status */}
            <div className="mt-3 flex flex-wrap items-center gap-2.5 sm:gap-3">
              <button
                onClick={handleTogglePlay}
                disabled={routePoints.length < 2}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors shadow-sm ${
                  routePoints.length < 2
                    ? "bg-gray-200 text-gray-400 dark:bg-slate-800 dark:text-gray-600 cursor-not-allowed shadow-none"
                    : "bg-orange-500 hover:bg-orange-600 text-white"
                }`}
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {playing ? "Pause" : playIndex >= routePoints.length - 1 ? "Replay Transition" : "Play Trail"}
              </button>
              <button
                onClick={handleReset}
                disabled={routePoints.length < 2}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                  routePoints.length < 2
                    ? "bg-gray-100 text-gray-400 dark:bg-slate-800 dark:text-gray-600 cursor-not-allowed"
                    : "bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-750 text-gray-700 dark:text-gray-300"
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Show Full Route
              </button>
              <div className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                Waypoint {routePoints.length === 0 ? 0 : Math.min(playIndex + 1, routePoints.length)} of {routePoints.length}
              </div>
              <div className="w-full sm:w-auto sm:ml-auto text-xs text-gray-400 dark:text-gray-500">
                Last GPS:{" "}
                {(() => {
                  const raw = (routePoints.length > 0 ? routePoints[routePoints.length - 1].createdAt : null)
                    || (cart?.lastLocation?.updatedAt || null);
                  if (!raw) return "No GPS signal";
                  const d = new Date(raw);
                  if (isNaN(d.getTime())) return "Invalid date";
                  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
                })()}
              </div>
            </div>

            {/* Data Grid: Transition Waypoints & Sales History */}
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-gray-50 dark:bg-slate-950 p-3 rounded-xl border border-gray-100 dark:border-slate-800">
                <p className="text-xs font-semibold text-gray-800 dark:text-white uppercase tracking-wider">
                  Transition Waypoints
                </p>
                <p className="text-[11px] text-gray-400 dark:text-gray-500 mb-2">
                  {routePoints.length} logged coordinate positions
                </p>
                <div className="max-h-36 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-850 pr-1">
                  {routePoints.length === 0 ? (
                    <div className="py-4 text-center text-xs text-gray-400">No transition waypoints recorded yet.</div>
                  ) : (
                    routePoints.map((p, i) => (
                      <div
                        key={i}
                        className={`py-1.5 text-xs flex items-center justify-between transition-colors ${
                          i === playIndex ? "text-orange-600 dark:text-orange-400 font-semibold" : "text-gray-700 dark:text-gray-300"
                        }`}
                      >
                        <div className="truncate mr-2">
                          <p className="truncate font-medium">{p.location || `${p.lat.toFixed(4)}°N, ${p.lng.toFixed(4)}°E`}</p>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <p className="text-[10px] text-gray-400">
                              {p.createdAt ? new Date(p.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : "Ping"}
                            </p>
                            {Number(p.sales || 0) > 0 && (
                              <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400">
                                ₱{p.sales} Sold
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-200 dark:bg-slate-800 text-gray-600 dark:text-gray-400">
                          #{i + 1}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="bg-gray-50 dark:bg-slate-950 p-3 rounded-xl border border-gray-100 dark:border-slate-800">
                <p className="text-xs font-semibold text-gray-800 dark:text-white uppercase tracking-wider">
                  Sales Along Route
                </p>
                <p className="text-[11px] text-gray-400 dark:text-gray-500 mb-2">
                  Vendor sales during active shift
                </p>
                <div className="max-h-36 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-850 pr-1">
                  {alignedSales.length === 0 ? (
                    <div className="py-4 text-center text-xs text-gray-400">No transactions recorded for this shift.</div>
                  ) : (
                    alignedSales.slice(0, 15).map((s: any) => (
                      <div key={s.id} className="py-1.5 text-xs flex items-center justify-between">
                        <div className="truncate mr-2">
                          <span className="font-medium text-gray-700 dark:text-gray-300 truncate block">{s.product}</span>
                          <p className="text-[10px] text-gray-400">
                            {s.timeStr}{s.location ? ` · ${s.location}` : ""}
                          </p>
                        </div>
                        <span className="font-semibold text-emerald-600 shrink-0">₱{Number(s.total).toLocaleString()}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

          </div>
        </div>
      </div>
    );
  }

  // Fallback SVG preview centered on Bacolod territory if react-leaflet is unavailable
  const coords = routePoints.map((p) => ({ lat: p.lat, lng: p.lng, t: p.createdAt }));
  let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
  coords.forEach((c) => {
    if (c.lat < minLat) minLat = c.lat;
    if (c.lat > maxLat) maxLat = c.lat;
    if (c.lng < minLng) minLng = c.lng;
    if (c.lng > maxLng) maxLng = c.lng;
  });
  if (coords.length === 0) {
    minLat = 10.66; maxLat = 10.68; minLng = 122.94; maxLng = 122.96;
  }
  const toXY = (lat: number, lng: number) => {
    const w = 560, h = 260;
    const x = ((lng - minLng) / (maxLng - minLng || 0.001)) * (w - 40) + 20;
    const y = (1 - (lat - minLat) / (maxLat - minLat || 0.001)) * (h - 40) + 20;
    return { x, y };
  };
  const points = coords.map((c) => toXY(c.lat, c.lng));
  const svgPolyline = points.map((p) => `${p.x},${p.y}`).join(" ");

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={onClose} />
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-4xl z-[10000] max-h-[92vh] overflow-y-auto overflow-x-hidden min-w-0 border border-gray-100 dark:border-slate-800 relative">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-gray-100 dark:border-slate-800">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-orange-50 dark:bg-slate-800 flex items-center justify-center text-orange-500 shrink-0 mt-0.5">
                <Navigation className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-sm sm:text-base text-gray-800 dark:text-white leading-tight">
                    {cart.assignedCartName || cart.name || cart.cartName || (cart.assignedCartId ? `Cart ${cart.assignedCartId}` : "Cart Unit")} · {resolvedVendorName}
                  </p>

                  {/* Function Status Badge */}
                  {cartMaintenanceStatus ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-200 border border-amber-300 dark:border-amber-700">
                      <Wrench className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                      <span>In Maintenance</span>
                    </span>
                  ) : isOnline ? (
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span>Active / Online</span>
                    </span>
                  ) : isDispatched ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                      <Clock className="w-3 h-3 text-slate-500" />
                      <span>Offline ({relativeLastSeen || "Inactive"})</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                      <Warehouse className="w-3 h-3 text-slate-500" />
                      <span>Docked at Depot</span>
                    </span>
                  )}

                  {/* Dispatch Status Badge */}
                  {isDispatched ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                      <Navigation className="w-2.5 h-2.5 text-blue-500" />
                      <span>Dispatched</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 text-gray-600 dark:bg-slate-800 dark:text-gray-400 border border-gray-200 dark:border-slate-700">
                      <span>Standby</span>
                    </span>
                  )}
                </div>

                <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                  {resolvedVendorEmail}
                </p>

                <div className="flex flex-wrap items-center gap-1.5 text-xs mt-1.5">
                  <span className="inline-flex items-center font-semibold text-[11px] text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/50 border border-orange-200/60 dark:border-orange-800/50 px-2 py-0.5 rounded-md whitespace-nowrap">
                    {displayDistance}
                  </span>
                  <span className="inline-flex items-center font-semibold text-[11px] text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border border-blue-200/60 dark:border-blue-800/50 px-2 py-0.5 rounded-md whitespace-nowrap">
                    {displayDuration}
                  </span>
                  <span className="inline-flex items-center font-medium text-[11px] text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-slate-800 border border-gray-200/60 dark:border-slate-700 px-2 py-0.5 rounded-md whitespace-nowrap">
                    {isParkedAtDepot ? "Parked at Depot" : `${routePoints.length} stops`}
                  </span>
                  {formattedLastSeen && (
                    <span className="text-[10px] text-gray-400 dark:text-gray-500 font-mono ml-1">
                      Last GPS: {formattedLastSeen}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <button
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 sm:p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* TC-0068: Route Performance & Vending Shift Metrics */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950/70 border-b border-gray-100 dark:border-slate-800">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div data-testid="metric-distance-traveled" className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-gray-200/80 dark:border-slate-800 shadow-xs">
              <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 text-xs font-medium min-w-0">
                <Navigation className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                <span className="truncate">Distance Traveled</span>
              </div>
              <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white tracking-tight">{displayDistance}</p>
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">Road & street distance</p>
            </div>
            <div data-testid="metric-total-active-hours" className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-gray-200/80 dark:border-slate-800 shadow-xs">
              <div className="flex items-start justify-between gap-1">
                <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 text-xs font-medium min-w-0">
                  <Clock className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                  <span className="truncate">Total Active Hours</span>
                </div>
                <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 px-1.5 py-0.5 rounded whitespace-nowrap shrink-0">
                  {dateBadgeLabel}
                </span>
              </div>
              <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white tracking-tight">{displayDuration}</p>
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5 truncate">{displayShiftWindow}</p>
            </div>
            <div data-testid="metric-estimated-pace" className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-gray-200/80 dark:border-slate-800 shadow-xs">
              <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 text-xs font-medium min-w-0">
                <Activity className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="truncate">Estimated Pace</span>
              </div>
              <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white tracking-tight">{displayPace}</p>
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">Walking vending speed</p>
            </div>
            <div data-testid="metric-waypoints-logged" className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-gray-200/80 dark:border-slate-800 shadow-xs">
              <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 text-xs font-medium min-w-0">
                <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="truncate">Waypoints Logged</span>
              </div>
              <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white tracking-tight">{routePoints.length} stops</p>
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">Chronological GPS trail</p>
            </div>
          </div>
        </div>

        <div className="p-4">
          <div className="rounded-xl overflow-hidden border border-gray-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2">
            {points.length === 0 ? (
              <div className="h-[260px] flex flex-col items-center justify-center text-center p-4">
                <MapPin className="w-8 h-8 text-gray-300 dark:text-gray-600 mb-2" />
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">No Shift Route Logged Yet</p>
                <p className="text-[11px] text-gray-400 mt-0.5">This vendor has no recorded GPS waypoints for this shift session.</p>
              </div>
            ) : (
              <svg width="100%" height="260" viewBox="0 0 560 260" xmlns="http://www.w3.org/2000/svg">
                <rect x="0" y="0" width="560" height="260" fill="transparent" />
                {!isParkedAtDepot && points.length > 1 && (
                  <polyline
                    points={svgPolyline}
                    fill="none"
                    stroke="#ea580c"
                    strokeWidth="3"
                    strokeDasharray="6,6"
                  />
                )}
                {points.map((p, i) => (
                  <circle
                    key={i}
                    cx={p.x}
                    cy={p.y}
                    r={i === points.length - 1 ? 6 : 4}
                    fill={i === points.length - 1 ? "#10b981" : i === 0 ? "#2563eb" : "#f97316"}
                  />
                ))}
              </svg>
            )}
          </div>

          {/* Data Grid: Transition Waypoints & Sales History */}
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-gray-50 dark:bg-slate-950 p-3 rounded-xl border border-gray-100 dark:border-slate-800">
              <p className="text-xs font-semibold text-gray-800 dark:text-white uppercase tracking-wider">
                Transition Waypoints
              </p>
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mb-2">
                {routePoints.length} logged coordinate positions
              </p>
              <div className="max-h-36 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-850 pr-1">
                {routePoints.length === 0 ? (
                  <div className="py-4 text-center text-xs text-gray-400">No transition waypoints recorded yet.</div>
                ) : (
                  routePoints.map((p, i) => (
                    <div
                      key={i}
                      className="py-1.5 text-xs flex items-center justify-between text-gray-700 dark:text-gray-300"
                    >
                      <div className="truncate mr-2">
                        <p className="truncate font-medium">{p.location || `${p.lat.toFixed(4)}°N, ${p.lng.toFixed(4)}°E`}</p>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <p className="text-[10px] text-gray-400">
                            {p.createdAt ? new Date(p.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : "Ping"}
                          </p>
                          {Number(p.sales || 0) > 0 && (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400">
                              ₱{p.sales} Sold
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-200 dark:bg-slate-800 text-gray-600 dark:text-gray-400">
                        #{i + 1}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-gray-50 dark:bg-slate-950 p-3 rounded-xl border border-gray-100 dark:border-slate-800">
              <p className="text-xs font-semibold text-gray-800 dark:text-white uppercase tracking-wider">
                Sales Along Route
              </p>
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mb-2">
                Vendor sales during active shift
              </p>
              <div className="max-h-36 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-850 pr-1">
                {alignedSales.length === 0 ? (
                  <div className="py-4 text-center text-xs text-gray-400">No transactions recorded for this shift.</div>
                ) : (
                  alignedSales.slice(0, 15).map((s: any) => (
                    <div key={s.id} className="py-1.5 text-xs flex items-center justify-between">
                      <div className="truncate mr-2">
                        <span className="font-medium text-gray-700 dark:text-gray-300 truncate block">{s.product}</span>
                        <p className="text-[10px] text-gray-400">
                          {s.timeStr}{s.location ? ` · ${s.location}` : ""}
                        </p>
                      </div>
                      <span className="font-semibold text-emerald-600 shrink-0">₱{Number(s.total).toLocaleString()}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

