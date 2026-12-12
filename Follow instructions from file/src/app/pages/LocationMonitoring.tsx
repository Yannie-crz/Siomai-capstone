import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { MapPin, Navigation, Clock, Plus, X, ExternalLink, Grid3X3, AlertTriangle, ChevronDown, ChevronUp, Wrench, Search, CheckCircle2, Warehouse, ShoppingCart, Target } from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useApp } from "../context/AppContext";
import { getQuadrantKey, getQuadrantBounds, GRID_CONFIG, getQuadrantLabel, resolveLocationName, BACOLOD_LANDMARKS, KNOWN_AREA_LABELS, parseQuadrantKey, getNearestAreaLabel, formatQuadrantCode, formatQuadrantTag, formatQuadrantWithLandmark, isLandmassQuadrant } from "../utils/quadrant";
import { CART_ONLINE_THRESHOLD_MINUTES, getCartLastSeen, isCartOnline, getCartRelativeTime, formatCartLastSeen } from "../data/cartStatus";
import CartRouteModal from "../components/CartRouteModal";
// Using real data from Supabase only - no mock data fallback

// Ensure global window.L is unified with bundled Leaflet instance
if (typeof window !== "undefined") {
  (window as any).L = L;
  // Guard against Leaflet bounds clipping edge-case when renderer bounds are not yet populated
  if ((L as any)?.Bounds?.prototype) {
    const origIntersects = (L as any).Bounds.prototype.intersects;
    (L as any).Bounds.prototype.intersects = function (b: any) {
      if (!b) return false;
      try {
        const bounds = (L as any).toBounds ? (L as any).toBounds(b) : b;
        if (!bounds || !bounds.min || !bounds.max || !this.min || !this.max) {
          return false;
        }
        return origIntersects.call(this, bounds);
      } catch {
        return false;
      }
    };
  }
}

const OSMMap = ({
  lat,
  lng,
  label,
  quadrantLabel,
  height = "h-72",
}: {
  lat: number;
  lng: number;
  label: string;
  quadrantLabel?: string;
  height?: string;
}) => {
  const pad = 0.012;
  const bbox = `${lng - pad}%2C${lat - pad * 0.7}%2C${lng + pad}%2C${lat + pad * 0.7}`;
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat}%2C${lng}`;

  return (
    <div className={`relative ${height} rounded-2xl overflow-hidden border border-gray-200 dark:border-slate-800 bg-gray-100 dark:bg-slate-800`}>
      <iframe
        src={src}
        title={`Map: ${label}`}
        className="w-full h-full border-0"
        loading="lazy"
      />
      {/* Overlay pin label */}
      <div className="absolute bottom-3 left-3 bg-white dark:bg-slate-900/95 backdrop-blur-sm rounded-xl px-3 py-2 shadow-md flex items-center gap-2">
        <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
        <div>
          <p className="text-xs font-semibold text-gray-800 dark:text-white">{label}</p>
          <p className="text-xs text-gray-400 dark:text-gray-500">{lat.toFixed(4)}° N, {lng.toFixed(4)}° E</p>
          {quadrantLabel && (
            <p className="text-[11px] text-orange-600 mt-0.5">Area: {quadrantLabel}</p>
          )}
        </div>
      </div>
      <a
        href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`}
        target="_blank"
        rel="noopener noreferrer"
        className="absolute top-3 right-3 bg-white dark:bg-slate-900/90 backdrop-blur-sm rounded-lg p-1.5 shadow hover:bg-white dark:bg-slate-900 transition-colors"
        title="Open in OpenStreetMap"
      >
        <ExternalLink className="w-3.5 h-3.5 text-gray-600 dark:text-gray-400" />
      </a>
    </div>
  );
};

export const BODEGA_BASE_COORDS = {
  lat: 10.697570,
  lng: 122.955956,
  name: "BCD Siomai",
  subtitle: "Central Commissary & Bodega Depot",
  address: "Banago, Bacolod City",
};

/**
 * Calculates compact spiderfy fan-out coordinates around BCD Siomai Bodega Depot
 */
export function getSpiderfiedCoords(dockedIndex: number, totalDocked: number) {
  if (totalDocked <= 1) {
    return {
      lat: BODEGA_BASE_COORDS.lat + 0.00035,
      lng: BODEGA_BASE_COORDS.lng + 0.00045,
    };
  }

  // Up to 8 carts: single neat ring right around the depot lot
  if (totalDocked <= 8) {
    const angle = (dockedIndex * (2 * Math.PI / totalDocked)) + Math.PI / 4;
    const radiusLat = 0.00038; // ~40m
    const radiusLng = 0.00048; // ~50m
    return {
      lat: BODEGA_BASE_COORDS.lat + Math.sin(angle) * radiusLat,
      lng: BODEGA_BASE_COORDS.lng + Math.cos(angle) * radiusLng,
    };
  }

  // More than 8 carts: 2 compact concentric rings with staggered angles
  if (dockedIndex < 6) {
    const angle = (dockedIndex * (2 * Math.PI / 6)) + Math.PI / 6;
    const radiusLat = 0.00036; // ~38m
    const radiusLng = 0.00046; // ~48m
    return {
      lat: BODEGA_BASE_COORDS.lat + Math.sin(angle) * radiusLat,
      lng: BODEGA_BASE_COORDS.lng + Math.cos(angle) * radiusLng,
    };
  } else {
    const outerCount = totalDocked - 6;
    const outerIndex = dockedIndex - 6;
    const angle = (outerIndex * (2 * Math.PI / outerCount)) + Math.PI / 10;
    const radiusLat = 0.00060; // ~65m
    const radiusLng = 0.00075; // ~80m
    return {
      lat: BODEGA_BASE_COORDS.lat + Math.sin(angle) * radiusLat,
      lng: BODEGA_BASE_COORDS.lng + Math.cos(angle) * radiusLng,
    };
  }
}

interface CartMapLocation {
  lat: number;
  lng: number;
  label: string;
  id?: number;
  cartId?: number;
  cartName?: string;
  vendorName?: string;
  online?: boolean;
  isMaintenance?: boolean;
  isDockedAtBodega?: boolean;
  status?: string;
  lastSeen?: string;
  quadrantLabel?: string;
  sales?: number;
  locationText?: string;
}

function createBodegaMarkerIcon(L: any, dockedCount: number = 0, isDropbarOpen: boolean = false) {
  const svgHtml = `
    <div class="cart-pin-wrapper bodega-depot-wrapper" style="width: 50px; height: 58px; position: relative;">
      <div class="cart-pin-pulse-ring" style="background: rgba(234, 88, 12, 0.45); top: 5px; left: 10px; width: 30px; height: 30px;"></div>
      <svg width="50" height="58" viewBox="0 0 50 58" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="bodegaGrad" x1="25" y1="2" x2="25" y2="56" gradientUnits="userSpaceOnUse">
            <stop stop-color="#ea580c"/>
            <stop offset="1" stop-color="#c2410c"/>
          </linearGradient>
          <filter id="bodegaShadow" x="0" y="0" width="50" height="62" filterUnits="userSpaceOnUse">
            <feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="rgba(194, 65, 12, 0.45)" flood-opacity="0.45"/>
          </filter>
        </defs>
        <path d="M25 2C14.5 2 6 10.5 6 21C6 35 25 56 25 56C25 56 44 35 44 21C44 10.5 35.5 2 25 2Z" fill="url(#bodegaGrad)" filter="url(#bodegaShadow)"/>
        <circle cx="25" cy="20" r="14.5" fill="#ffffff"/>
        <!-- Warehouse / Depot Building Icon with BCD -->
        <g transform="translate(15,10) scale(0.85)" stroke="#ea580c" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none">
          <path d="M3 9l9-6 9 6v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9z" />
          <polyline points="9 21 9 12 15 12 15 21" />
        </g>
      </svg>
      ${dockedCount > 0 ? `
        <div class="bodega-docked-pill ${isDropbarOpen ? 'spiderfied' : ''}" title="${isDropbarOpen ? 'Click to close parked fleet dropbar' : 'Click to view parked fleet inside base (Dropbar)'}">
          <span style="font-size: 9px; font-weight: 800;">P</span>
          <span>${dockedCount}</span>
          <span style="font-size: 8px; opacity: 0.85;">${isDropbarOpen ? '✕' : '▾'}</span>
        </div>
      ` : ''}
    </div>
  `;

  return L.divIcon({
    className: "cart-pin-marker bodega-depot-marker",
    html: svgHtml,
    iconSize: [50, 68],
    iconAnchor: [25, 56],
    popupAnchor: [0, -54],
    tooltipAnchor: [0, -54],
  });
}

function createCartMarkerIcon(L: any, isOnline: boolean, isMaintenance?: boolean, isDocked?: boolean) {
  let primaryColor = isOnline ? "#10b981" : "#64748b";
  let stopColor = isOnline ? "#059669" : "#475569";
  let pulseHtml = isOnline ? `<div class="cart-pin-pulse-ring"></div>` : "";
  let shadowColor = isOnline ? "rgba(5, 150, 105, 0.35)" : "rgba(0, 0, 0, 0.28)";

  if (isMaintenance) {
    primaryColor = "#f59e0b";
    stopColor = "#d97706";
    pulseHtml = `<div class="cart-pin-maintenance-pulse-ring"></div>`;
    shadowColor = "rgba(217, 119, 6, 0.4)";
  }

  const gradId = isMaintenance ? "maint" : isOnline ? "on" : "off";
  const gradSuffix = isDocked ? "dock" : isOnline ? "on" : "off";

  let innerIconSvg = "";
  if (isMaintenance) {
    innerIconSvg = `
      <g transform="translate(13,9) scale(0.75)" stroke="#b45309" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none">
        <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
      </g>
    `;
  } else {
    innerIconSvg = `
      <g transform="translate(13,9) scale(0.75)" stroke="${primaryColor}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M2.05 2.05h2l2.66 12.42A2 2 0 0 0 8.71 16h9.58a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" fill="none"/>
      </g>
      <circle cx="19" cy="24.75" r="1.6" fill="${primaryColor}"/>
      <circle cx="27.25" cy="24.75" r="1.6" fill="${primaryColor}"/>
    `;
  }

  // Parked/docked carts get a sleek compact 34x40 pin to reduce visual clutter and prevent collisions
  const width = isDocked ? 34 : 44;
  const height = isDocked ? 40 : 52;
  const anchorX = Math.round(width / 2);
  const anchorY = isDocked ? 38 : 50;

  const svgHtml = `
    <div class="cart-pin-wrapper ${isMaintenance ? "cart-pin-maintenance" : isOnline ? "cart-pin-active" : "cart-pin-inactive"} ${isDocked ? "cart-pin-docked" : ""}" style="width: ${width}px; height: ${height}px;">
      ${pulseHtml}
      <svg width="${width}" height="${height}" viewBox="0 0 44 52" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="pinGrad_${gradId}_${gradSuffix}" x1="22" y1="2" x2="22" y2="50" gradientUnits="userSpaceOnUse">
            <stop stop-color="${primaryColor}"/>
            <stop offset="1" stop-color="${stopColor}"/>
          </linearGradient>
          <filter id="pinShadow_${gradId}_${gradSuffix}" x="0" y="0" width="44" height="56" filterUnits="userSpaceOnUse">
            <feDropShadow dx="0" dy="4" stdDeviation="3.5" flood-color="${shadowColor}" flood-opacity="0.35"/>
          </filter>
        </defs>
        <path d="M22 2C12.6 2 5 9.6 5 19C5 31.5 22 50 22 50C22 50 39 31.5 39 19C39 9.6 31.4 2 22 2Z" fill="url(#pinGrad_${gradId}_${gradSuffix})" filter="url(#pinShadow_${gradId}_${gradSuffix})"/>
        <circle cx="22" cy="18" r="13" fill="#ffffff"/>
        ${innerIconSvg}
      </svg>
    </div>
  `;

  return L.divIcon({
    className: `cart-pin-marker ${isMaintenance ? "maint-pin" : ""} ${isDocked ? "docked-pin" : ""}`,
    html: svgHtml,
    iconSize: [width, height],
    iconAnchor: [anchorX, anchorY],
    popupAnchor: [0, -anchorY],
    tooltipAnchor: [0, -anchorY],
  });
}

function buildCartTooltipHtml(loc: CartMapLocation) {
  const isOnline = Boolean(loc.online ?? (loc.status === "active"));
  const isMaint = Boolean(loc.isMaintenance);
  const isDocked = Boolean(loc.isDockedAtBodega);
  const cartTitle = loc.cartName || loc.label?.split(" - ")[0] || "Food Cart";
  const vendorName = loc.vendorName || (loc.label?.includes(" - ") ? loc.label.split(" - ")[1] : "Assigned Vendor");
  const locText = loc.locationText || `${loc.lat.toFixed(4)}° N, ${loc.lng.toFixed(4)}° E`;
  const timeStr = formatCartLastSeen(loc.lastSeen);

  let badgeClass = "badge-offline";
  let badgeLabel = "Offline (Last Seen)";
  if (isMaint) {
    badgeClass = "badge-maintenance";
    badgeLabel = "In Maintenance";
  } else if (isDocked) {
    badgeClass = "badge-offline";
    badgeLabel = "Offline (Parked)";
  } else if (isOnline) {
    badgeClass = "badge-online";
    badgeLabel = "Active on Route";
  }

  return `
    <div class="cart-map-hover-card">
      <div class="cart-tooltip-header">
        <span class="cart-tooltip-title">${cartTitle}</span>
        <span class="cart-tooltip-badge ${badgeClass}">
          <span class="pulse-dot"></span>${badgeLabel}
        </span>
      </div>
      <div class="cart-tooltip-vendor">${vendorName}</div>
      <div class="cart-tooltip-meta">
        <div class="cart-tooltip-row">
          <span class="cart-tooltip-label">Location:</span>
          <span class="cart-tooltip-val">${locText}</span>
        </div>
        ${isMaint ? `
        <div class="cart-tooltip-row">
          <span class="cart-tooltip-label">Status:</span>
          <span class="cart-tooltip-val" style="color:#d97706;font-weight:700;">Repairs Needed</span>
        </div>` : ""}
        ${loc.quadrantLabel ? `
        <div class="cart-tooltip-row">
          <span class="cart-tooltip-label">Area:</span>
          <span class="cart-tooltip-val" style="color:#ea580c;font-weight:600;">${loc.quadrantLabel}</span>
        </div>` : ""}
        ${loc.sales !== undefined && loc.sales > 0 ? `
        <div class="cart-tooltip-row">
          <span class="cart-tooltip-label">Sales:</span>
          <span class="cart-tooltip-val" style="color:#10b981;font-weight:700;">₱${Number(loc.sales).toLocaleString()}</span>
        </div>` : ""}
        ${timeStr ? `
        <div class="cart-tooltip-row">
          <span class="cart-tooltip-label">${isDocked ? "Last Active:" : "Last Seen:"}</span>
          <span class="cart-tooltip-val">${timeStr}</span>
        </div>` : ""}
      </div>
    </div>
  `;
}

// Boundary to prevent any Leaflet rendering issue from crashing entire React page
class MapErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; errorMsg: string }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMsg: "" };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, errorMsg: error?.message || "Map render error" };
  }
  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("Map render caught by MapErrorBoundary:", error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="h-[420px] sm:h-[520px] rounded-2xl border border-orange-200 dark:border-orange-900/40 bg-orange-50/50 dark:bg-slate-900 p-6 flex flex-col items-center justify-center text-center gap-3">
          <AlertTriangle className="w-10 h-10 text-orange-500 animate-pulse" />
          <h3 className="text-base font-bold text-gray-800 dark:text-white">Map View Recovery</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md">
            The map coordinate renderer was refreshed. Click below to reload the interactive map.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMsg: "" })}
            className="px-4 py-2 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-xs font-semibold shadow-xs cursor-pointer transition-colors"
          >
            Reload Interactive Map
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Multi-marker map for showing all carts with dynamic status pins and hover cards
const MultiCartMap = ({
  locations,
  allFleetLocations,
  showGrid,
  transactionPoints = [],
  replayStep,
  height = "h-72",
  focusedQuadrant,
  isVendorView = false,
  cartStatusFilter = "all",
}: {
  locations: Array<CartMapLocation>;
  allFleetLocations?: Array<CartMapLocation>;
  showGrid: boolean;
  transactionPoints?: Array<{ lat: number; lng: number; label: string; sales: number; at: string }>;
  replayStep?: number;
  height?: string;
  focusedQuadrant?: string | null;
  isVendorView?: boolean;
  cartStatusFilter?: "all" | "online" | "offline" | "maintenance";
}) => {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const gridLayerRef = useRef<any>(null);
  const cartMarkersLayerRef = useRef<any>(null);
  const spiderLegsLayerRef = useRef<any>(null);
  const txnPointsLayerRef = useRef<any>(null);
  const bodegaLayerRef = useRef<any>(null);
  const hasFittedBoundsRef = useRef<boolean>(false);
  const hasCenteredVendorRef = useRef<boolean>(false);
  const bodegaDropbarRef = useRef<HTMLDivElement>(null);
  const [isBodegaDropbarOpen, setIsBodegaDropbarOpen] = useState<boolean>(() => cartStatusFilter === "offline");
  const [dropbarSearch, setDropbarSearch] = useState<string>("");
  const [dropbarTab, setDropbarTab] = useState<"all" | "ready" | "maintenance">("all");

  useEffect(() => {
    if (cartStatusFilter === "offline") {
      setIsBodegaDropbarOpen(true);
    } else {
      setIsBodegaDropbarOpen(false);
    }
  }, [cartStatusFilter]);

  // Close Bodega dropbar when clicking outside
  useEffect(() => {
    if (!isBodegaDropbarOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (bodegaDropbarRef.current && !bodegaDropbarRef.current.contains(e.target as Node)) {
        setIsBodegaDropbarOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isBodegaDropbarOpen]);

  // Initialize Leaflet map instance ONCE on mount
  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;
    const L = (window as any).L;
    if (!L) return;

    const validLocs = locations.filter((loc) =>
      Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng))
    );
    const initialCenter = validLocs.length > 0
      ? [validLocs[0].lat, validLocs[0].lng]
      : [BODEGA_BASE_COORDS.lat, BODEGA_BASE_COORDS.lng];

    const map = L.map(mapRef.current, {
      zoomControl: false,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
    }).setView(initialCenter, 13);
    mapInstanceRef.current = map;

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap contributors",
    }).addTo(map);

    L.control.zoom({ position: "bottomright" }).addTo(map);
    L.control.scale({ metric: true, imperial: false, position: "bottomleft" }).addTo(map);

    gridLayerRef.current = L.layerGroup().addTo(map);
    cartMarkersLayerRef.current = L.layerGroup().addTo(map);
    spiderLegsLayerRef.current = L.layerGroup().addTo(map);
    txnPointsLayerRef.current = L.layerGroup().addTo(map);
    bodegaLayerRef.current = L.layerGroup().addTo(map);

    const handleClosePopups = () => {
      map.closePopup();
    };
    const handleToggleDropbar = () => {
      setIsBodegaDropbarOpen((prev) => !prev);
    };

    window.addEventListener("closeMapPopups", handleClosePopups);
    window.addEventListener("toggleBodegaSpiderfy", handleToggleDropbar);
    window.addEventListener("toggleBodegaDropbar", handleToggleDropbar);

    // Dismiss open tooltips helper
    const dismissAllTooltips = () => {
      map.eachLayer((layer: any) => {
        if (typeof layer.closeTooltip === "function") {
          layer.closeTooltip();
        }
      });
    };

    // Clicking map background collapses dropbar and dismisses open tooltips
    map.on("click", (e: any) => {
      dismissAllTooltips();
      if (!e.originalEvent?.defaultPrevented) {
        setIsBodegaDropbarOpen(false);
      }
    });

    // Dismiss open popups and tooltips immediately when user pans, zooms, touches, or opens a popup
    map.on("dragstart movestart touchstart zoomstart popupopen", () => {
      dismissAllTooltips();
    });

    const resizeTimer = setTimeout(() => {
      if (mapInstanceRef.current === map) {
        map.invalidateSize();
      }
    }, 100);

    return () => {
      clearTimeout(resizeTimer);
      window.removeEventListener("closeMapPopups", handleClosePopups);
      window.removeEventListener("toggleBodegaSpiderfy", handleToggleDropbar);
      window.removeEventListener("toggleBodegaDropbar", handleToggleDropbar);
      if (gridLayerRef.current) {
        gridLayerRef.current.clearLayers();
        gridLayerRef.current = null;
      }
      if (cartMarkersLayerRef.current) {
        cartMarkersLayerRef.current.clearLayers();
        cartMarkersLayerRef.current = null;
      }
      if (spiderLegsLayerRef.current) {
        spiderLegsLayerRef.current.clearLayers();
        spiderLegsLayerRef.current = null;
      }
      if (txnPointsLayerRef.current) {
        txnPointsLayerRef.current.clearLayers();
        txnPointsLayerRef.current = null;
      }
      if (bodegaLayerRef.current) {
        bodegaLayerRef.current.clearLayers();
        bodegaLayerRef.current = null;
      }
      try {
        map.stop();
        map.off();
        map.remove();
      } catch (_) {}
      mapInstanceRef.current = null;
      hasFittedBoundsRef.current = false;
      hasCenteredVendorRef.current = false;
    };
  }, []);

  // Dynamic layer updates in-place without destroying the map
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !gridLayerRef.current || !cartMarkersLayerRef.current || !txnPointsLayerRef.current) return;

    const validLocations = locations.filter((loc) =>
      Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng))
    );
    const validTransactionPoints = transactionPoints.filter((point) =>
      Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))
    );

    // Update Spatial Grid
    gridLayerRef.current.clearLayers();

    if (showGrid) {
      const rows = Math.ceil((GRID_CONFIG.maxLat - GRID_CONFIG.minLat) / GRID_CONFIG.cellSize);
      const cols = Math.ceil((GRID_CONFIG.maxLng - GRID_CONFIG.minLng) / GRID_CONFIG.cellSize);
      const activeQuadrants = new Set(validLocations.map((loc) => getQuadrantKey(loc.lat, loc.lng)));

      // 1. Pre-aggregate sales & transaction volume per quadrant key
      const quadrantStats = new Map<string, { totalSales: number; txnCount: number }>();
      validTransactionPoints.forEach((pt) => {
        const qKey = getQuadrantKey(pt.lat, pt.lng);
        const cur = quadrantStats.get(qKey) || { totalSales: 0, txnCount: 0 };
        quadrantStats.set(qKey, {
          totalSales: cur.totalSales + Number(pt.sales || 0),
          txnCount: cur.txnCount + 1,
        });
      });

      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const key = `Q${String(row).padStart(2, "0")}${String(col).padStart(2, "0")}`;
          const gridCode = `Grid R${row}-C${col}`;
          const bounds = getQuadrantBounds(key);
          if (!bounds) continue;

          const isFocused = Boolean(
            focusedQuadrant &&
            focusedQuadrant !== "all" &&
            (key === focusedQuadrant ||
             gridCode.toLowerCase() === focusedQuadrant.toLowerCase() ||
             `q-r${row}-c${col}` === focusedQuadrant.toLowerCase())
          );
          const isActive = activeQuadrants.has(key);
          const stats = quadrantStats.get(key) || { totalSales: 0, txnCount: 0 };
          const isHotSpot = stats.totalSales >= 1500 || stats.txnCount >= 5;
          const isWarmSpot = stats.totalSales > 0 || stats.txnCount > 0;

          // Only remove boxes that are fully water area (e.g. open sea in Guimaras Strait/Visayan Sea)
          // Always preserve seaside, coastline, inland boxes, and any box with an active or focused cart
          if (!isLandmassQuadrant(row, col) && !isActive && !isFocused && !isWarmSpot) {
            continue;
          }

          // Dynamic border coloring based on sales velocity and cart activity:
          // Focused: Vibrant Orange (#ea580c)
          // Hot Spot (High Sales): Emerald Green (#10b981)
          // Warm Spot (Active Sales): Amber Gold (#f59e0b)
          // Active Cart Present: Cyan (#06b6d4)
          // Idle / Low Activity: Crisp Slate Gray (#9ca3af)
          let strokeColor = "#9ca3af";
          let weight = 1;
          let spotLabel = "Idle / Low Activity";
          let badgeBg = "#f1f5f9";
          let badgeText = "#475569";

          if (isFocused) {
            strokeColor = "#ea580c";
            weight = 3.5;
            spotLabel = "Selected / Focused Area";
            badgeBg = "#ffedd5";
            badgeText = "#c2410c";
          } else if (isHotSpot) {
            strokeColor = "#10b981";
            weight = 3;
            spotLabel = "Hot Spot (High Sales)";
            badgeBg = "#d1fae5";
            badgeText = "#047857";
          } else if (isWarmSpot) {
            strokeColor = "#f59e0b";
            weight = 2.5;
            spotLabel = "Active Selling Zone";
            badgeBg = "#fef3c7";
            badgeText = "#b45309";
          } else if (isActive) {
            strokeColor = "#06b6d4";
            weight = 2;
            spotLabel = "Cart Present";
            badgeBg = "#cffafe";
            badgeText = "#0e7490";
          }

          const areaLabel = getQuadrantLabel(key);

          L.rectangle(
            [[bounds.minLat, bounds.minLng], [bounds.maxLat, bounds.maxLng]],
            {
              color: strokeColor,
              weight,
              dashArray: !isHotSpot && !isWarmSpot && !isFocused && !isActive ? "4, 4" : undefined,
              fillColor: isFocused ? "#ea580c" : isHotSpot ? "#10b981" : undefined,
              fillOpacity: isFocused ? 0.12 : isHotSpot ? 0.04 : 0, // Transparent interior preserves map view
            }
          )
            .bindPopup(
              `<div style="font-size:12px;font-family:sans-serif;line-height:1.5;min-width:200px;padding:4px;">
                <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #e2e8f0;padding-bottom:5px;margin-bottom:6px;">
                  <div style="font-weight:700;color:#0f172a;font-size:13px;">
                    ${gridCode}
                  </div>
                  <span style="font-size:10px;font-weight:700;padding:2px 6px;border-radius:6px;background:${badgeBg};color:${badgeText};">
                    ${spotLabel}
                  </span>
                </div>
                <div style="color:#64748b;font-size:11px;margin-bottom:6px;">
                  <strong style="color:#0f172a;">Landmark Area:</strong> <span style="color:#ea580c;font-weight:600;">${areaLabel}</span>
                </div>
                <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:6px;margin-bottom:6px;">
                  <div style="display:flex;justify-content:space-between;margin-bottom:3px;">
                    <span style="color:#64748b;">Recorded Sales:</span>
                    <strong style="color:${stats.totalSales > 0 ? "#047857" : "#64748b"};">₱${stats.totalSales.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                  </div>
                  <div style="display:flex;justify-content:space-between;">
                    <span style="color:#64748b;">Transactions:</span>
                    <strong style="color:#0f172a;">${stats.txnCount} order${stats.txnCount === 1 ? '' : 's'}</strong>
                  </div>
                </div>
                <div style="color:#64748b;font-size:10px;">
                  <span>Bounds: ${bounds.minLat.toFixed(2)}°-${bounds.maxLat.toFixed(2)}° N, ${bounds.minLng.toFixed(2)}°-${bounds.maxLng.toFixed(2)}° E</span>
                </div>
              </div>`,
              { maxWidth: 280, autoPan: false }
            )
            .addTo(gridLayerRef.current);
        }
      }
    }

    // Update Cart Markers
    cartMarkersLayerRef.current.clearLayers();
    if (spiderLegsLayerRef.current) {
      spiderLegsLayerRef.current.clearLayers();
    }
    if (bodegaLayerRef.current) {
      bodegaLayerRef.current.clearLayers();
    } else {
      bodegaLayerRef.current = L.layerGroup().addTo(map);
    }

    // Separate active/field carts from parked bodega carts
    const allCartsPool = allFleetLocations && allFleetLocations.length > 0 ? allFleetLocations : validLocations;
    const totalFleetDocked = allCartsPool.filter((l) => l.isDockedAtBodega && !isVendorView).length;
    const dockedLocations = validLocations.filter((l) => l.isDockedAtBodega && !isVendorView);
    const activeLocations = validLocations.filter((l) => !l.isDockedAtBodega || isVendorView);
    const dockedCount = totalFleetDocked;
    const maintCount = allCartsPool.filter((l) => l.isMaintenance).length;

    // 1. Permanent BCD Siomai Bodega Base Station Marker
    const bodegaMarker = L.marker([BODEGA_BASE_COORDS.lat, BODEGA_BASE_COORDS.lng], {
      title: BODEGA_BASE_COORDS.name,
      icon: createBodegaMarkerIcon(L, dockedCount, isBodegaDropbarOpen),
      zIndexOffset: 600,
    }).addTo(bodegaLayerRef.current);

    bodegaMarker.on("click", (e: any) => {
      bodegaMarker.closeTooltip();
      L.DomEvent.stopPropagation(e);
      if (dockedCount > 0) {
        setIsBodegaDropbarOpen((prev) => !prev);
      }
    });

    bodegaMarker.bindTooltip(`
      <div class="cart-map-hover-card" style="border-left: 4px solid #ea580c; min-width: 250px;">
        <div class="cart-tooltip-header">
          <span class="cart-tooltip-title" style="color: #ea580c; font-size: 14px;">${BODEGA_BASE_COORDS.name}</span>
          <span class="cart-tooltip-badge" style="background: #fff7ed; color: #ea580c; border: 1px solid #fdba74;">
            Main Base
          </span>
        </div>
        <div class="cart-tooltip-vendor">${BODEGA_BASE_COORDS.subtitle}</div>
        <div class="cart-tooltip-meta">
          <div class="cart-tooltip-row">
            <span class="cart-tooltip-label">Address:</span>
            <span class="cart-tooltip-val">${BODEGA_BASE_COORDS.address}</span>
          </div>
          <div class="cart-tooltip-row">
            <span class="cart-tooltip-label">Coordinates:</span>
            <span class="cart-tooltip-val">${BODEGA_BASE_COORDS.lat.toFixed(6)}° N, ${BODEGA_BASE_COORDS.lng.toFixed(6)}° E</span>
          </div>
          <div class="cart-tooltip-row">
            <span class="cart-tooltip-label">Parked Fleet:</span>
            <span class="cart-tooltip-val" style="color: #64748b; font-weight: 700;">${dockedCount} Carts Offline</span>
          </div>
          ${maintCount > 0 ? `
          <div class="cart-tooltip-row">
            <span class="cart-tooltip-label">Maintenance:</span>
            <span class="cart-tooltip-val" style="color: #d97706; font-weight: 700;">${maintCount} Under Repair</span>
          </div>` : ""}
          ${dockedCount > 0 ? `
          <div style="margin-top: 6px; padding-top: 6px; border-top: 1px dashed rgba(226, 232, 240, 0.9); font-size: 11px; color: #ea580c; font-weight: 600; text-align: center;">
            ${isBodegaDropbarOpen ? "Close parked fleet dropbar" : `Click marker to open dropbar with ${dockedCount} parked carts`}
          </div>` : ""}
        </div>
      </div>
    `, {
      direction: "top",
      offset: [0, -52],
      opacity: 1,
      className: "cart-status-leaflet-tooltip",
    });

    bodegaMarker.bindPopup(`
      <div style="font-size: 12px; min-width: 220px; max-width: 290px; padding: 2px;">
        <p style="font-weight: bold; margin: 0; color: #ea580c; font-size: 13px;">${BODEGA_BASE_COORDS.name}</p>
        <p style="margin: 2px 0 6px 0; color: #64748b; font-size: 11px;">${BODEGA_BASE_COORDS.subtitle}</p>
        <div style="display: inline-block; font-size: 10px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #fff7ed; color: #c2410c; border: 1px solid #fed7aa; margin-bottom: 6px;">
          ${BODEGA_BASE_COORDS.address} (${BODEGA_BASE_COORDS.lat.toFixed(4)}° N, ${BODEGA_BASE_COORDS.lng.toFixed(4)}° E)
        </div>
        <p style="margin: 2px 0 0 0; color: #475569; font-size: 11px;">Primary hub where food carts load siomai inventory at start of shift and park overnight after shift closing.</p>
        <div style="margin-top: 8px; padding: 6px 8px; background: #f8fafc; border-radius: 6px; border: 1px solid #e2e8f0; font-size: 11px;">
          <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
            <span style="color: #64748b;">Parked Fleet:</span>
            <strong style="color: #64748b;">${dockedCount} carts</strong>
          </div>
          <div style="display: flex; justify-content: space-between;">
            <span style="color: #64748b;">Under Repair:</span>
            <strong style="color: ${maintCount > 0 ? '#d97706' : '#10b981'};">${maintCount} carts</strong>
          </div>
        </div>
        ${dockedCount > 0 ? `
        <button 
          type="button" 
          onclick="window.dispatchEvent(new CustomEvent('toggleBodegaDropbar'))" 
          style="margin-top: 8px; width: 100%; padding: 6px 8px; font-size: 11px; font-weight: 600; color: #fff; background: #ea580c; border: none; border-radius: 6px; cursor: pointer;"
        >
          ${isBodegaDropbarOpen ? "Close Fleet Dropbar" : `View ${dockedCount} Carts Inside Base`}
        </button>
        ` : ""}
      </div>
    `, {
      maxWidth: 290,
      minWidth: 210,
    });

    // 2. Render Active & Field Cart Markers (always visible on street locations)
    const markers: any[] = [];
    activeLocations.forEach((loc) => {
      const isOnline = Boolean(loc.online ?? (loc.status === "active"));
      const isMaint = Boolean(loc.isMaintenance);
      const isDocked = Boolean(loc.isDockedAtBodega);
      const icon = createCartMarkerIcon(L, isOnline, isMaint, isDocked);
      const marker = L.marker([loc.lat, loc.lng], { title: loc.label, icon }).addTo(cartMarkersLayerRef.current);

      marker.bindTooltip(buildCartTooltipHtml(loc), {
        direction: "top",
        offset: [0, -48],
        opacity: 1,
        className: "cart-status-leaflet-tooltip",
      });

      marker.on("click", () => {
        marker.closeTooltip();
      });

      const popupLastSeen = formatCartLastSeen(loc.lastSeen);
      marker.bindPopup(`
        <div style="font-size: 12px; min-width: 180px; max-width: 260px; padding: 2px;">
          <p style="font-weight: bold; margin: 0; color: #0f172a; word-break: break-word;">${loc.cartName || loc.label}</p>
          <p style="margin: 2px 0 6px 0; color: #64748b; font-size: 11px; word-break: break-word;">Vendor: ${loc.vendorName || "Assigned Vendor"}</p>
          <div style="display: inline-block; font-size: 10px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: ${isMaint ? "#fffbeb" : isOnline ? "#ecfdf5" : "#f1f5f9"}; color: ${isMaint ? "#b45309" : isOnline ? "#059669" : "#64748b"}; border: 1px solid ${isMaint ? "#fde68a" : isOnline ? "#a7f3d0" : "#cbd5e1"}; margin-bottom: 6px;">
            ${isMaint ? "UNDER MAINTENANCE" : isOnline ? "● ACTIVE ON ROUTE" : isDocked ? "○ OFFLINE (PARKED AT DEPOT)" : "○ OFFLINE (LAST SEEN ON ROUTE)"}
          </div>
          <p style="margin: 2px 0 0 0; color: #475569; font-size: 11px;">${loc.lat.toFixed(4)}° N, ${loc.lng.toFixed(4)}° E</p>
          ${loc.quadrantLabel ? `<p style="margin: 2px 0 0 0; color: #ea580c; font-weight: 600; font-size: 11px; word-break: break-word;">Area: ${loc.quadrantLabel}</p>` : ""}
          ${popupLastSeen ? `<p style="margin: 2px 0 0 0; color: #64748b; font-size: 11px; word-break: break-word;">Status Note: <strong>${popupLastSeen}</strong></p>` : ""}
          ${loc.cartId ? `
          <button 
            type="button" 
            onclick="window.dispatchEvent(new CustomEvent('toggleCartMaintenanceQuick', { detail: { cartId: ${loc.cartId} } }))" 
            style="margin-top: 6px; width: 100%; padding: 6px 8px; font-size: 11px; font-weight: 600; color: ${isMaint ? '#15803d' : '#b45309'}; background: ${isMaint ? '#dcfce7' : '#fef3c7'}; border: 1px solid ${isMaint ? '#86efac' : '#fde68a'}; border-radius: 6px; cursor: pointer;"
          >
            ${isMaint ? 'Mark as Repaired & Ready' : 'Report Cart Maintenance'}
          </button>
          ` : ""}
          ${(loc.vendorId || loc.userId || loc.cartId || loc.id) ? `
          <button 
            type="button" 
            onclick="window.dispatchEvent(new CustomEvent('openCartRoute', { detail: { vendorId: ${loc.vendorId || loc.userId || 'null'}, cartId: ${loc.cartId || 'null'}, fallbackId: ${loc.id || 'null'} } }))" 
            style="margin-top: 6px; width: 100%; padding: 6px 8px; font-size: 11px; font-weight: 600; color: #fff; background: #ea580c; border: none; border-radius: 6px; cursor: pointer;"
          >
            View Route History
          </button>
          ` : ""}
        </div>
      `, {
        maxWidth: 280,
        minWidth: 190,
        autoPan: true,
        autoPanPadding: [20, 20],
        autoPanPaddingTopLeft: [20, 20],
      });
      markers.push(marker);
    });

    // 3. Parked carts are cleanly listed inside the interactive Bodega Depot Dropbar overlay
    // (eliminates circular street pin clutter)

    // Update Transaction Points
    txnPointsLayerRef.current.clearLayers();
    const visiblePoints = validTransactionPoints.slice(
      0,
      Math.max(0, Math.min(validTransactionPoints.length, replayStep ?? validTransactionPoints.length))
    );
    visiblePoints.forEach((point, idx) => {
      const isLatest = idx === visiblePoints.length - 1;
      const dot = L.marker([point.lat, point.lng], {
        icon: L.divIcon({
          className: "sales-activity-marker",
          html: `<span class="sales-activity-dot${isLatest ? " sales-activity-dot-latest" : ""}"></span>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        }),
        title: point.label,
      }).addTo(txnPointsLayerRef.current);
      dot.bindPopup(`
        <div style="font-size: 12px;">
          <p style="font-weight: 700; margin: 0;">${point.label}</p>
          <p style="margin: 4px 0 0 0; color: #666;">Sales: ₱${Number(point.sales || 0).toLocaleString()}</p>
          <p style="margin: 2px 0 0 0; color: #666;">${new Date(point.at).toLocaleString()}</p>
        </div>
      `);
    });

    // Viewport positioning:
    if (isVendorView && validLocations.length > 0) {
      if (!hasCenteredVendorRef.current) {
        hasCenteredVendorRef.current = true;
        const activeLoc = validLocations[0];
        if (activeLoc.online) {
          map.setView([activeLoc.lat, activeLoc.lng], Math.max(map.getZoom(), 16), { animate: true });
        } else {
          map.setView([activeLoc.lat, activeLoc.lng], 15);
        }
      }
    } else if (!hasFittedBoundsRef.current && markers.length > 0) {
      hasFittedBoundsRef.current = true;
      const group = L.featureGroup(markers);
      map.fitBounds(group.getBounds().pad(0.1));
    }
  }, [locations, showGrid, transactionPoints, replayStep, focusedQuadrant, isVendorView, isBodegaDropbarOpen, allFleetLocations]);

  // Recenter map on cart listener
  useEffect(() => {
    const handleRecenter = (e: any) => {
      if (e?.detail?.lat && e?.detail?.lng && mapInstanceRef.current) {
        mapInstanceRef.current.flyTo([e.detail.lat, e.detail.lng], 16, { animate: true });
      }
    };
    window.addEventListener("recenterMapOnCart", handleRecenter);
    return () => window.removeEventListener("recenterMapOnCart", handleRecenter);
  }, []);

  // 4. Fly to quadrant if focused
  useEffect(() => {
    if (!focusedQuadrant || focusedQuadrant === "all" || !mapInstanceRef.current) return;
    const bounds = getQuadrantBounds(focusedQuadrant);
    if (bounds) {
      mapInstanceRef.current.flyToBounds(
        [[bounds.minLat, bounds.minLng], [bounds.maxLat, bounds.maxLng]],
        { padding: [50, 50], maxZoom: 16 }
      );
    }
  }, [focusedQuadrant]);

  const dockedFleet = useMemo(() => {
    const pool = allFleetLocations && allFleetLocations.length > 0 ? allFleetLocations : locations;
    return pool.filter((l) => l.isDockedAtBodega && !isVendorView);
  }, [allFleetLocations, locations, isVendorView]);

  const filteredDockedFleet = useMemo(() => {
    return dockedFleet.filter((c) => {
      if (dropbarTab === "ready" && c.isMaintenance) return false;
      if (dropbarTab === "maintenance" && !c.isMaintenance) return false;
      if (dropbarSearch.trim()) {
        const q = dropbarSearch.toLowerCase();
        const matchName = (c.cartName || c.label || "").toLowerCase().includes(q);
        const matchVendor = (c.vendorName || "").toLowerCase().includes(q);
        const matchId = String(c.cartId || "").includes(q);
        return matchName || matchVendor || matchId;
      }
      return true;
    });
  }, [dockedFleet, dropbarTab, dropbarSearch]);

  const readyCount = useMemo(() => dockedFleet.filter((c) => !c.isMaintenance).length, [dockedFleet]);
  const maintCount = useMemo(() => dockedFleet.filter((c) => c.isMaintenance).length, [dockedFleet]);

  return (
    <div className="relative w-full z-0">
      {/* Quick toggle pill when dropbar is closed */}
      {!isBodegaDropbarOpen && dockedFleet.length > 0 && !isVendorView && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsBodegaDropbarOpen(true);
          }}
          className="absolute top-3 right-3 z-[400] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-gray-200/90 dark:border-slate-800 shadow-sm px-3.5 py-1.5 rounded-xl flex items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-all cursor-pointer group"
          title="Click to view parked carts inside the main commissary base"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500" />
          <span>Bodega Base <span className="text-gray-400 dark:text-gray-500 font-normal">·</span> <strong className="font-semibold text-gray-900 dark:text-white">{dockedFleet.length} Docked</strong></span>
          <ChevronDown className="w-3.5 h-3.5 text-gray-400 group-hover:text-gray-600 dark:group-hover:text-gray-200 transition-colors" />
        </button>
      )}

      {/* Bodega Depot Parked Fleet Dropbar Drawer */}
      {isBodegaDropbarOpen && dockedFleet.length > 0 && !isVendorView && (
        <div 
          ref={bodegaDropbarRef}
          className="absolute top-3 right-3 z-[450] w-[calc(100%-24px)] sm:w-96 max-h-[470px] bg-white/98 dark:bg-slate-900/98 backdrop-blur-md border border-gray-200 dark:border-slate-800 rounded-2xl shadow-xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="p-3.5 border-b border-gray-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-gray-100 dark:bg-slate-800 border border-gray-200/70 dark:border-slate-700/70 flex items-center justify-center shrink-0">
                <Warehouse className="w-4 h-4 text-gray-700 dark:text-gray-300" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h4 className="text-xs font-semibold text-gray-900 dark:text-white truncate">
                    Bodega Base Fleet
                  </h4>
                  <span className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-gray-400 text-[10px] font-medium shrink-0">
                    {dockedFleet.length} docked
                  </span>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                  Banago Commissary & Overnight Depot
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsBodegaDropbarOpen(false);
              }}
              className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Close Dropbar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Search & Segmented Filter Tabs */}
          <div className="p-3 border-b border-gray-100 dark:border-slate-800 space-y-2.5 bg-gray-50/50 dark:bg-slate-900/50">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                id="locationmonitoring-input-1"
                name="locationmonitoring_input_1"
                type="text"
                value={dropbarSearch}
                onChange={(e) => setDropbarSearch(e.target.value)}
                placeholder="Search cart or vendor..."
                className="w-full pl-8 pr-7 py-1.5 text-xs rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-gray-800 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-gray-300 dark:focus:ring-slate-700"
              />
              {dropbarSearch && (
                <button
                  type="button"
                  onClick={() => setDropbarSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-xs"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Segmented Control - Uniform with top map filter pills */}
            <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setDropbarTab("all")}
                className={`flex-1 py-1 text-xs font-semibold rounded-lg transition-colors cursor-pointer text-center ${
                  dropbarTab === "all"
                    ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                }`}
              >
                All ({dockedFleet.length})
              </button>
              <button
                type="button"
                onClick={() => setDropbarTab("ready")}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1 text-xs font-semibold rounded-lg transition-colors cursor-pointer text-center ${
                  dropbarTab === "ready"
                    ? "bg-white dark:bg-slate-900 text-green-700 dark:text-green-400 shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-green-600 dark:hover:text-green-400"
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                Ready ({readyCount})
              </button>
              <button
                type="button"
                onClick={() => setDropbarTab("maintenance")}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1 text-xs font-semibold rounded-lg transition-colors cursor-pointer text-center ${
                  dropbarTab === "maintenance"
                    ? "bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-amber-600 dark:hover:text-amber-400"
                }`}
              >
                <Wrench className="w-3 h-3 text-amber-500" />
                Repair ({maintCount})
              </button>
            </div>
          </div>

          {/* Scrollable Cart List */}
          <div className="overflow-y-auto flex-1 max-h-[260px] p-2 space-y-1">
            {filteredDockedFleet.map((c) => (
              <div 
                key={c.cartId || c.label} 
                className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl transition-colors ${
                  c.isMaintenance 
                    ? "bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/50 dark:border-amber-800/40"
                    : "hover:bg-gray-50 dark:hover:bg-slate-800/50"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 ${
                    c.isMaintenance 
                      ? "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400" 
                      : "bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-gray-400"
                  }`}>
                    {c.isMaintenance ? <Wrench className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /> : <ShoppingCart className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-gray-800 dark:text-gray-100 truncate">
                        {c.cartName || c.label?.split(" - ")[0]}
                      </span>
                      {c.isMaintenance ? (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          Repair
                        </span>
                      ) : (
                        <span className="text-[10px] text-gray-400 dark:text-gray-500 font-normal">
                          · Docked
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-gray-400 dark:text-gray-500 truncate">
                      {c.vendorName || "Unassigned"}
                    </p>
                  </div>
                </div>

                {c.cartId && (
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent('toggleCartMaintenanceQuick', { detail: { cartId: c.cartId } }))}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-medium shrink-0 transition-all cursor-pointer ${
                      c.isMaintenance
                        ? "bg-green-50 text-green-700 dark:bg-green-950/70 dark:text-green-300 border border-green-200 dark:border-green-800 hover:bg-green-100"
                        : "text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                    }`}
                    title={c.isMaintenance ? "Mark as Repaired & Ready" : "Report for Maintenance"}
                  >
                    {c.isMaintenance ? "Mark Ready" : "Maint"}
                  </button>
                )}
              </div>
            ))}
            {filteredDockedFleet.length === 0 && (
              <div className="py-8 text-center text-xs text-gray-400 dark:text-gray-500">
                No parked carts match the filter.
              </div>
            )}
          </div>

          {/* Dropbar Footer */}
          <div className="px-3.5 py-2.5 bg-gray-50/70 dark:bg-slate-950/70 border-t border-gray-100 dark:border-slate-800 text-[11px] text-gray-500 dark:text-gray-400 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
              Banago Central Commissary
            </span>
            <span className="text-gray-400 dark:text-gray-500 text-[10px]">Overnight Fleet Depot</span>
          </div>
        </div>
      )}

      <div 
        ref={mapRef}
        className={`${height} rounded-2xl overflow-hidden border border-gray-200 dark:border-slate-800 bg-gray-100 dark:bg-slate-800`}
        style={{ minHeight: "400px" }}
      />
    </div>
  );
};

export function LocationMonitoring() {
  const { locationHistory, addLocation, activeLocation, currentUser, carts, isAdmin, isVendor, sales, maintenanceCartIds, toggleCartMaintenance, isCartInMaintenance } = useApp();

  // Stably sort carts deterministically by assigned cart ID, then vendor ID
  const sortedCarts = useMemo(() => {
    return [...(carts || [])].sort((a: any, b: any) => {
      const aCartId = Number(a.assignedCartId || a.id || 999999);
      const bCartId = Number(b.assignedCartId || b.id || 999999);
      if (aCartId !== bCartId) return aCartId - bCartId;
      const aVendorId = Number(a.vendorId || 0);
      const bVendorId = Number(b.vendorId || 0);
      return aVendorId - bVendorId;
    });
  }, [carts]);

  const vendorAssignedCart = useMemo(() => {
    if (!isVendor) return null;
    return (carts || []).find((c: any) => Number(c.vendorId) === Number(currentUser?.id) && c.isActiveDispatched) || null;
  }, [isVendor, carts, currentUser?.id]);

  const vendorNameById = useMemo(
    () => new Map(sortedCarts.map((cart: any) => [Number(cart.vendorId), cart.vendorName || null])),
    [sortedCarts]
  );

  const cartNameByVendorId = useMemo(
    () => new Map(sortedCarts.map((cart: any) => [Number(cart.vendorId), cart.assignedCartName || null])),
    [sortedCarts]
  );

  const [showModal, setShowModal] = useState(false);
  const [liveCoords, setLiveCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [isToggling, setIsToggling] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastPushedCoordsRef = useRef<{ lat: number; lng: number; time: number } | null>(null);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const [mobileView, setMobileView] = useState<"cards" | "table">(() => {
    if (typeof window === "undefined") return "cards";
    return (localStorage.getItem("bcd_mobile_view") as "cards" | "table") || "cards";
  });
  const [showQuadrantGrid, setShowQuadrantGrid] = useState(true);
  const [selectedQuadrantFilter, setSelectedQuadrantFilter] = useState<string>("all");
  const [cartStatusFilter, setCartStatusFilter] = useState<"all" | "online" | "offline" | "maintenance">("all");
  const [selectedCartIndicator, setSelectedCartIndicator] = useState<string>("all");
  const [isDark, setIsDark] = useState(false);
  const [isReplayingTransactions, setIsReplayingTransactions] = useState(false);
  const [transactionReplayStep, setTransactionReplayStep] = useState(0);
  const [showAdvancedCoords, setShowAdvancedCoords] = useState(false);
  const [selectedLandmark, setSelectedLandmark] = useState<string>("");
  const [selectedVendorId, setSelectedVendorId] = useState<string>("");
  const [isDetectingGps, setIsDetectingGps] = useState(false);
  const [gpsDetectionMsg, setGpsDetectionMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [form, setForm] = useState({
    location: "",
    date: new Date().toISOString().split("T")[0],
    sales: "",
    lat: "10.6676",
    lng: "122.9456",
  });
  const [selectedCartForRoute, setSelectedCartForRoute] = useState<any>(null);
  const [showRouteModal, setShowRouteModal] = useState(false);

  const maintenanceCount = useMemo(() => {
    return sortedCarts.filter((c: any) => isCartInMaintenance(Number(c.assignedCartId))).length;
  }, [sortedCarts, isCartInMaintenance]);

  useEffect(() => {
    const handleQuickMaint = (e: any) => {
      const cartId = Number(e?.detail?.cartId);
      if (cartId) {
        const cartItem = sortedCarts.find((c: any) => Number(c.assignedCartId) === cartId);
        toggleCartMaintenance(cartId, cartItem?.assignedCartName || `Cart ${cartId}`);
      }
    };
    window.addEventListener('toggleCartMaintenanceQuick', handleQuickMaint);
    return () => window.removeEventListener('toggleCartMaintenanceQuick', handleQuickMaint);
  }, [sortedCarts, toggleCartMaintenance]);

  useEffect(() => {
    const handleOpenRoute = (e: any) => {
      // Close any background map popups so they don't bleed through
      window.dispatchEvent(new CustomEvent('closeMapPopups'));
      const vendorId = e?.detail?.vendorId ? Number(e.detail.vendorId) : null;
      const cartId = e?.detail?.cartId ? Number(e.detail.cartId) : null;
      const fallbackId = e?.detail?.fallbackId ? Number(e.detail.fallbackId) : null;
      if (!vendorId && !cartId && !fallbackId) return;

      const targetCart = (sortedCarts || []).find(
        (c: any) =>
          (vendorId && Number(c.vendorId) === vendorId) ||
          (cartId && Number(c.assignedCartId || c.id) === cartId) ||
          (fallbackId && (Number(c.vendorId) === fallbackId || Number(c.assignedCartId || c.id) === fallbackId))
      );
      if (targetCart) {
        setSelectedCartForRoute({
          ...targetCart,
          vendorId: targetCart.vendorId || vendorId || fallbackId,
          assignedCartId: targetCart.assignedCartId || cartId,
        });
        setShowRouteModal(true);
      } else {
        // Find if this vendor has an active location or history
        const userLoc = (locationHistory || []).find(
          (l: any) =>
            (vendorId && Number((l as any).userId) === vendorId) ||
            (cartId && Number((l as any).cartId) === cartId) ||
            (fallbackId && Number((l as any).userId) === fallbackId)
        );
        const matchedCart = (carts || []).find((c: any) => Number(c.id) === cartId || Number(c.assignedCartId) === cartId);
        const resolvedCartName = matchedCart?.assignedCartName || matchedCart?.name || (cartId ? `Cart ${cartId}` : "Cart Unit");
        setSelectedCartForRoute({
          vendorId: vendorId || fallbackId,
          assignedCartId: cartId,
          id: cartId || vendorId || fallbackId,
          vendorName: userLoc?.vendorName || (vendorId === Number(currentUser?.id) ? currentUser?.name : (cartId ? resolvedCartName : `Vendor #${vendorId || fallbackId}`)),
          email: userLoc?.vendorEmail || (vendorId === Number(currentUser?.id) ? currentUser?.email : ""),
          assignedCartName: resolvedCartName,
          lastLocation: userLoc || null,
          path: userLoc ? [{ lat: userLoc.lat, lng: userLoc.lng, location: userLoc.location, createdAt: userLoc.updatedAt || userLoc.date }] : [],
        });
        setShowRouteModal(true);
      }
    };
    window.addEventListener("openCartRoute", handleOpenRoute);
    return () => window.removeEventListener("openCartRoute", handleOpenRoute);
  }, [sortedCarts, locationHistory, currentUser]);

  useEffect(() => {
    const darkMode = localStorage.getItem('darkMode') === 'true';
    setIsDark(darkMode);
    const handleStorageChange = () => {
      setIsDark(localStorage.getItem('darkMode') === 'true');
    };
    const handleDarkModeChange = (e: any) => {
      setIsDark(e.detail.isDark);
    };
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('darkModeChange', handleDarkModeChange);
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('darkModeChange', handleDarkModeChange);
    };
  }, []);

  // Use shared quadrant label function showing real-world landmark alongside quadrant code
  const getQuadrantLabelWithCoords = (quadrantKey?: string, lat?: number, lng?: number): string => {
    const hasCoords = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
    const key = hasCoords ? getQuadrantKey(Number(lat), Number(lng)) : quadrantKey;
    return key ? formatQuadrantWithLandmark(key, lat, lng) : "Unknown Area";
  };

  // Derive GPS enabled state directly from activeLocation (server source of truth)
  const isGpsEnabled = activeLocation?.status === 'active' && Number(activeLocation?.userId) === Number(currentUser?.id);

  const parseCoords = (c?: any) => {
    if (!c) return null;
    if (typeof c === 'object') {
      const lat = Number(c.lat ?? c.latitude);
      const lng = Number(c.lng ?? c.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
      return null;
    }
    if (typeof c !== 'string') return null;
    const parts = c.split(',').map((s) => Number(s.trim()));
    if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) return { lat: parts[0], lng: parts[1] };
    return null;
  };

  const formatCoordinatesDisplay = (coordsInput: any): string => {
    const parsed = parseCoords(coordsInput);
    if (!parsed) {
      if (typeof coordsInput === "string" && coordsInput.trim()) {
        return coordsInput.length > 25 ? `${coordsInput.slice(0, 22)}...` : coordsInput;
      }
      return "Coordinates pending";
    }
    return `${parsed.lat.toFixed(4)}° N, ${parsed.lng.toFixed(4)}° E`;
  };

  const getDisplayLocationName = (loc: any): string => {
    if (!loc) return "Bacolod Central";
    try {
      const parsed = parseCoords(loc.coordinates);
      const lat = Number.isFinite(Number(loc.lat)) ? Number(loc.lat) : parsed?.lat;
      const lng = Number.isFinite(Number(loc.lng)) ? Number(loc.lng) : parsed?.lng;
      return resolveLocationName(loc.location, lat, lng, loc.quadrantKey);
    } catch {
      return String(loc.location || "Bacolod Central");
    }
  };

  // Sync coordinates when activeLocation changes
  useEffect(() => {
    if (isGpsEnabled) {
      const coords = parseCoords(activeLocation.coordinates);
      if (coords) setLiveCoords(coords);
    } else {
      setLiveCoords(null);
    }
  }, [isGpsEnabled, activeLocation?.coordinates]);

  useEffect(() => {
    localStorage.setItem("bcd_mobile_view", mobileView);
  }, [mobileView]);

  const isGenericPlaceholder = (locStr?: string | null) =>
    !locStr || ["live gps", "offline", "unknown", "unknown location"].includes(locStr.trim().toLowerCase());

  const getDistanceMeters = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371e3;
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;
    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  const enableTracking = async () => {
    if (isToggling) return;
    setIsToggling(true);
    setGpsError(null);

    if (isVendor && !vendorAssignedCart) {
      setGpsError("Cannot enable GPS tracking: No food cart is currently dispatched to your account. Ask your administrator to assign a cart in Dispatch.");
      setIsToggling(false);
      return;
    }
    
    try {
      // 1. Initial immediate GPS fix
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation?.getCurrentPosition(resolve, reject, {
          timeout: 10000,
          enableHighAccuracy: true,
          maximumAge: 5000,
        });
      }).catch(() => null);
      
      if (!position?.coords) {
        setGpsError("Unable to access GPS. Please allow location permission and try again.");
        return;
      }

      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      setLiveCoords({ lat, lng });
      const resolvedArea = resolveLocationName(null, lat, lng);
      lastPushedCoordsRef.current = { lat, lng, time: Date.now() };
      
      await addLocation({ 
        userId: currentUser?.id, 
        lat, 
        lng, 
        location: resolvedArea || 'Bacolod Public Plaza', 
        coordinates: `${lat},${lng}`, 
        sales: 0, 
        status: 'active' 
      });

      // Dispatch recenter immediately to pan map directly to the vendor's acquired coordinates
      window.dispatchEvent(new CustomEvent('recenterMapOnCart', { detail: { lat, lng } }));

      // 2. Clear any lingering previous watch
      if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }

      // 3. Start continuous real-time watchPosition so cart follows vendor as they physically move
      if (typeof navigator !== "undefined" && navigator.geolocation) {
        watchIdRef.current = navigator.geolocation.watchPosition(
          async (pos) => {
            const nextLat = pos.coords.latitude;
            const nextLng = pos.coords.longitude;
            setLiveCoords({ lat: nextLat, lng: nextLng });

            const last = lastPushedCoordsRef.current;
            const now = Date.now();
            // Push update to server ONLY if vendor actually moved >= 25 meters (accounting for GPS jitter)
            // Or if stationary, send a light heartbeat at most once every 5 minutes to keep active status fresh
            const hasMovedSignificantly = movedDist >= 25;
            const isHeartbeatInterval = timeDiff >= 5 * 60 * 1000;

            if (hasMovedSignificantly || isHeartbeatInterval) {
              lastPushedCoordsRef.current = { lat: nextLat, lng: nextLng, time: now };
              const area = resolveLocationName(null, nextLat, nextLng);
              await addLocation({
                userId: currentUser?.id,
                lat: nextLat,
                lng: nextLng,
                location: area || 'Bacolod Route',
                coordinates: `${nextLat},${nextLng}`,
                sales: Number(activeLocation?.sales || 0),
                status: 'active',
              });
            }
          },
          (err) => {
            console.warn('[GPS Watch] Continuous position notice:', err.message);
          },
          { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
        );
      }
    } catch (e) {
      console.error('Enable tracking error:', e);
    } finally {
      setIsToggling(false);
    }
  };

  const disableTracking = async () => {
    if (isToggling) return;
    setIsToggling(true);
    setLiveCoords(null);
    setGpsError(null);

    if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    lastPushedCoordsRef.current = null;

    try {
      // Set location status to inactive in Supabase
      if (activeLocation) {
        const coords = parseCoords(activeLocation.coordinates);
        await addLocation({
          userId: currentUser?.id,
          lat: coords?.lat ?? 10.6676,
          lng: coords?.lng ?? 122.9456,
          location: activeLocation.location,
          coordinates: activeLocation.coordinates,
          sales: activeLocation.sales,
          status: 'inactive',
        });
      }
    } catch (e) {
      console.error('Disable tracking error:', e);
    } finally {
      setIsToggling(false);
    }
  };

  // ---- 15-Minute Automatic GPS Inactivity Shutdown (TC-0008 & WB-SYS-07) ----
  const [gpsInactivityNotice, setGpsInactivityNotice] = useState<string | null>(null);
  const GPS_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
  const gpsIdleTimerRef = useRef<NodeJS.Timeout | null>(null);

  const resetGpsIdleTimer = useCallback(() => {
    if (gpsIdleTimerRef.current) clearTimeout(gpsIdleTimerRef.current);
    if (!isGpsEnabled || !isVendor) return;

    gpsIdleTimerRef.current = setTimeout(async () => {
      await disableTracking();
      setGpsInactivityNotice("GPS tracking was automatically turned off after 15 minutes of vendor inactivity.");
      setTimeout(() => setGpsInactivityNotice(null), 10000);
    }, GPS_IDLE_TIMEOUT_MS);
  }, [isGpsEnabled, isVendor]);

  useEffect(() => {
    if (!isGpsEnabled || !isVendor) {
      if (gpsIdleTimerRef.current) clearTimeout(gpsIdleTimerRef.current);
      return;
    }

    resetGpsIdleTimer();

    const activityEvents = ["mousedown", "mousemove", "keydown", "touchstart", "scroll"];
    const handleActivity = () => resetGpsIdleTimer();

    activityEvents.forEach((ev) => window.addEventListener(ev, handleActivity, { passive: true }));

    return () => {
      if (gpsIdleTimerRef.current) clearTimeout(gpsIdleTimerRef.current);
      activityEvents.forEach((ev) => window.removeEventListener(ev, handleActivity));
    };
  }, [isGpsEnabled, isVendor, resetGpsIdleTimer]);

  const handleSelectLandmark = (landmarkLabel: string) => {
    setSelectedLandmark(landmarkLabel);
    if (!landmarkLabel) return;
    if (landmarkLabel === "custom") {
      setGpsDetectionMsg({ text: "Custom location mode. Enter location description below." });
      return;
    }
    const found = BACOLOD_LANDMARKS.find((lm) => lm.label === landmarkLabel);
    if (found) {
      setForm((prev) => ({
        ...prev,
        location: found.label,
        lat: found.lat.toFixed(4),
        lng: found.lng.toFixed(4),
      }));
      setGpsDetectionMsg({ text: `Coordinates auto-assigned to ${found.label}` });
    }
  };

  const handleDetectGps = () => {
    if (!navigator.geolocation) {
      setGpsDetectionMsg({ text: "Geolocation is not supported by your browser.", isError: true });
      return;
    }
    setIsDetectingGps(true);
    setGpsDetectionMsg({ text: "Acquiring GPS fix..." });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsDetectingGps(false);
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const nearest = getNearestAreaLabel({ lat, lng });
        setForm((prev) => ({
          ...prev,
          location: prev.location && prev.location.trim() && !prev.location.includes("Bacolod") ? prev.location : nearest,
          lat: lat.toFixed(6),
          lng: lng.toFixed(6),
        }));
        setSelectedLandmark(nearest);
        setGpsDetectionMsg({
          text: `GPS Acquired: Near ${nearest} (accuracy: ±${Math.round(pos.coords.accuracy)}m)`,
        });
      },
      (err) => {
        setIsDetectingGps(false);
        setGpsDetectionMsg({
          text: `GPS error: ${err.message || "Unable to acquire location"}. You can pick a Bacolod landmark instead.`,
          isError: true,
        });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const handleAddLocation = async () => {
    if (!form.location.trim()) return;
    const latNum = Number(form.lat) || 10.6676;
    const lngNum = Number(form.lng) || 122.9456;
    const targetUserId = selectedVendorId ? Number(selectedVendorId) : currentUser?.id;
    await addLocation({
      userId: targetUserId,
      date: form.date,
      location: form.location.trim(),
      lat: latNum,
      lng: lngNum,
      coordinates: `${latNum},${lngNum}`,
      sales: Number(form.sales) || 0,
      status: "active",
    });
    setShowModal(false);
    setForm({ location: "", date: new Date().toISOString().split("T")[0], sales: "", lat: "10.6676", lng: "122.9456" });
    setSelectedLandmark("");
    setSelectedVendorId("");
    setShowAdvancedCoords(false);
    setGpsDetectionMsg(null);
  };

  // Map center: prefer live GPS, then last-known active location coordinates
  const activeCoords = parseCoords(activeLocation?.coordinates);
  const hasLocation = liveCoords || activeCoords;
  const mapLat = liveCoords?.lat ?? activeCoords?.lat ?? 10.6676;
  const mapLng = liveCoords?.lng ?? activeCoords?.lng ?? 122.9456;
  const mapLabel = isGpsEnabled && liveCoords ? "Live GPS Position" : (activeLocation?.location ?? "Enable GPS to track location");

  const assignedCartCount = isAdmin
    ? sortedCarts.filter((cart: any) => Boolean(cart.assignedCartId)).length
    : 0;

  // Get all cart locations for admin map view (showing both active and inactive with dynamic pins)
  const activeCartLocations = useMemo(
    () => {
      if (!isAdmin) return [];

      return sortedCarts
        .map((cart: any) => {
          const online = isCartOnline(cart);
          const isLocActive = !cart.lastLocation?.status || cart.lastLocation.status === "active";
          const isActive = online && isLocActive;
          const cartId = Number(cart.assignedCartId || cart.id || 0);
          const isMaint = isCartInMaintenance(cartId);

          // Cart is on field dispatch if it has an active dispatch record
          const isDispatched = Boolean(cart.isActiveDispatched) || cart.dispatchStatus === "dispatched";

          // Carts ONLY dock at the depot if NOT actively dispatched (and not in maintenance).
          // Dispatched carts on the field remain on map at their last seen coordinates even when offline!
          const isDocked = !isDispatched && !isMaint;

          let finalLat = BODEGA_BASE_COORDS.lat;
          let finalLng = BODEGA_BASE_COORDS.lng;
          let hasCoords = false;

          // 0. Check if locationHistory has a fresher location or sale ping for this cart/vendor
          const freshHistoryLoc = (locationHistory || []).find((loc: any) =>
            (cart.vendorId && Number(loc.userId) === Number(cart.vendorId)) ||
            (cartId && Number(loc.cartId) === Number(cartId))
          );
          if (freshHistoryLoc) {
            const parsed = parseCoords(freshHistoryLoc.coordinates);
            if (parsed) {
              finalLat = parsed.lat;
              finalLng = parsed.lng;
              hasCoords = true;
            } else if (Number.isFinite(Number(freshHistoryLoc.lat)) && Number.isFinite(Number(freshHistoryLoc.lng))) {
              finalLat = Number(freshHistoryLoc.lat);
              finalLng = Number(freshHistoryLoc.lng);
              hasCoords = true;
            }
          }

          // 1. Check cart's lastLocation coordinates
          if (!hasCoords && cart.lastLocation?.coordinates) {
            const parsed = parseCoords(cart.lastLocation.coordinates);
            if (parsed) {
              finalLat = parsed.lat;
              finalLng = parsed.lng;
              hasCoords = true;
            }
          }
          // 2. Check cart's lastLocation lat & lng numbers
          if (!hasCoords && Number.isFinite(Number(cart.lastLocation?.lat)) && Number.isFinite(Number(cart.lastLocation?.lng))) {
            finalLat = Number(cart.lastLocation.lat);
            finalLng = Number(cart.lastLocation.lng);
            hasCoords = true;
          }
          // 3. Check cart's latest path breadcrumb
          if (!hasCoords && Array.isArray(cart.path) && cart.path.length > 0) {
            const lastPt = cart.path[cart.path.length - 1];
            const parsed = parseCoords(lastPt?.coordinates);
            if (parsed) {
              finalLat = parsed.lat;
              finalLng = parsed.lng;
              hasCoords = true;
            } else if (Number.isFinite(Number(lastPt?.lat)) && Number.isFinite(Number(lastPt?.lng))) {
              finalLat = Number(lastPt.lat);
              finalLng = Number(lastPt.lng);
              hasCoords = true;
            }
          }

          // 4. Check latest sale transaction coordinates
          if (!hasCoords) {
            const latestCartSale = (sales || []).find((s: any) => {
              const matchUser = cart.vendorId && Number(s.userId || s.user_id) === Number(cart.vendorId);
              const matchCart = cartId && Number(s.cartId || s.cart_id) === Number(cartId);
              return (matchUser || matchCart) && (s.lat != null || s.coordinates != null);
            });
            if (latestCartSale) {
              const parsed = parseCoords(latestCartSale.coordinates);
              if (parsed) {
                finalLat = parsed.lat;
                finalLng = parsed.lng;
                hasCoords = true;
              } else if (Number.isFinite(Number(latestCartSale.lat)) && Number.isFinite(Number(latestCartSale.lng))) {
                finalLat = Number(latestCartSale.lat);
                finalLng = Number(latestCartSale.lng);
                hasCoords = true;
              }
            }
          }

          // If the cart is officially docked at the depot (not dispatched), anchor firmly at depot
          if (isDocked) {
            finalLat = BODEGA_BASE_COORDS.lat;
            finalLng = BODEGA_BASE_COORDS.lng;
          }

          const cartLabel =
            cart.assignedCartName || cart.name || (cartId ? `Cart ${cartId}` : "Cart Unit");
          const vendorLabel = cart.vendorName || (isDocked ? "Unassigned (At Depot)" : "Assigned Vendor");
          const lastSeen = getCartLastSeen(cart);
          const quadrantLabel = isDocked
            ? "Banago"
            : (cart.lastLocation || hasCoords ? getQuadrantLabelWithCoords(cart.lastLocation?.quadrantKey, finalLat, finalLng) : "Downtown");
          const cartSales = Number(cart.lastLocation?.sales || 0);

          return {
            lat: finalLat,
            lng: finalLng,
            label: `${cartLabel} - ${vendorLabel}`,
            id: cart.vendorId || cartId,
            cartId: cartId,
            vendorId: cart.vendorId || null,
            userId: cart.vendorId || null,
            cartName: cartLabel,
            vendorName: vendorLabel,
            online: isActive,
            isMaintenance: isMaint,
            isDockedAtBodega: isDocked,
            status: isMaint ? "maintenance" : isDocked ? "docked" : (isActive ? "active" : "inactive"),
            lastSeen: lastSeen || undefined,
            quadrantLabel: quadrantLabel,
            sales: cartSales,
            locationText: isDocked
              ? "BCD Siomai Depot (Banago)"
              : resolveLocationName(cart.lastLocation?.location, finalLat, finalLng, cart.lastLocation?.quadrantKey),
          };
        })
        .filter(Boolean) as Array<CartMapLocation>;
    },
    [isAdmin, sortedCarts, isCartInMaintenance, locationHistory, sales]
  );

  const filteredCartLocations = useMemo(
    () =>
      activeCartLocations.filter((loc) => {
        if (selectedQuadrantFilter !== "all") {
          const qKey = getQuadrantKey(loc.lat, loc.lng);
          const qCode = formatQuadrantCode(qKey);
          if (qKey !== selectedQuadrantFilter && qCode.toLowerCase() !== selectedQuadrantFilter.toLowerCase()) {
            return false;
          }
        }
        if (cartStatusFilter === "online" && !loc.online) {
          return false;
        }
        if (cartStatusFilter === "offline" && loc.online) {
          return false;
        }
        if (cartStatusFilter === "maintenance" && !loc.isMaintenance) {
          return false;
        }
        return true;
      }),
    [activeCartLocations, selectedQuadrantFilter, cartStatusFilter]
  );

  const availableQuadrants = useMemo(() => {
    const quadrantMap = new Map<string, { code: string; label: string; count: number }>();

    // 1. Seed with all primary landmark quadrants from KNOWN_AREA_LABELS
    KNOWN_AREA_LABELS.forEach((l) => {
      const key = getQuadrantKey(l.lat, l.lng);
      const code = formatQuadrantCode(key);
      if (!quadrantMap.has(code)) {
        quadrantMap.set(code, {
          code,
          label: l.label,
          count: 0,
        });
      } else {
        const existing = quadrantMap.get(code)!;
        if (!existing.label.includes(l.label) && existing.label.length < 42) {
          existing.label = `${existing.label} / ${l.label}`;
        }
      }
    });

    // 2. Count active carts in each quadrant & dynamically add any cart's quadrant
    activeCartLocations.forEach((loc) => {
      const key = getQuadrantKey(loc.lat, loc.lng);
      const code = formatQuadrantCode(key);
      if (!quadrantMap.has(code)) {
        const areaName = resolveLocationName(null, loc.lat, loc.lng, key);
        quadrantMap.set(code, {
          code,
          label: areaName,
          count: 1,
        });
      } else {
        quadrantMap.get(code)!.count += 1;
      }
    });

    // 3. Sort chronologically by row & col
    return Array.from(quadrantMap.values()).sort((a, b) => {
      const parsedA = parseQuadrantKey(a.code);
      const parsedB = parseQuadrantKey(b.code);
      if (!parsedA || !parsedB) return a.code.localeCompare(b.code);
      if (parsedA.row !== parsedB.row) return parsedA.row - parsedB.row;
      return parsedA.col - parsedB.col;
    });
  }, [activeCartLocations]);

  const filteredCarts = useMemo(
    () =>
      sortedCarts.filter((cart: any) => {
        const isOnline = isCartOnline(cart);
        const isMaint = isCartInMaintenance(Number(cart.assignedCartId));
        if (cartStatusFilter === "online" && !isOnline) return false;
        if (cartStatusFilter === "offline" && isOnline) return false;
        if (cartStatusFilter === "maintenance" && !isMaint) return false;
        if (selectedQuadrantFilter !== "all") {
          const cartLoc = cart.lastLocation;
          const isDispatched = Boolean(cart.isActiveDispatched) || cart.dispatchStatus === "dispatched";
          let lat: number | undefined;
          let lng: number | undefined;
          if (cartLoc) {
            const coords = parseCoords(cartLoc.coordinates);
            lat = coords?.lat ?? (Number.isFinite(Number(cartLoc.lat)) ? Number(cartLoc.lat) : undefined);
            lng = coords?.lng ?? (Number.isFinite(Number(cartLoc.lng)) ? Number(cartLoc.lng) : undefined);
          }
          if (lat == null || lng == null) {
            if (!isDispatched) {
              lat = BODEGA_BASE_COORDS.lat;
              lng = BODEGA_BASE_COORDS.lng;
            } else {
              return false;
            }
          }
          const qKey = getQuadrantKey(lat, lng);
          const qCode = formatQuadrantCode(qKey);
          if (qKey !== selectedQuadrantFilter && qCode.toLowerCase() !== selectedQuadrantFilter.toLowerCase()) {
            return false;
          }
        }
        return true;
      }),
    [sortedCarts, cartStatusFilter, selectedQuadrantFilter, isCartInMaintenance]
  );

  const displayedIndicatorCarts = useMemo(() => {
    if (selectedCartIndicator === "all") return filteredCarts;
    return filteredCarts.filter(
      (cart: any) => String(cart.assignedCartId || cart.vendorId) === String(selectedCartIndicator)
    );
  }, [filteredCarts, selectedCartIndicator]);

  const deploymentLocations = useMemo(
    () =>
      (locationHistory || [])
        .filter((loc) => loc.recordType !== "sale")
        .sort((a, b) => new Date(b.date || b.updatedAt || 0).getTime() - new Date(a.date || a.updatedAt || 0).getTime()),
    [locationHistory]
  );

  const displayLocationHistory = useMemo(
    () =>
      isAdmin
        ? deploymentLocations.map((loc) => ({
            ...loc,
            vendorName: loc.vendorName || vendorNameById.get(Number(loc.userId)) || null,
            cartName: loc.cartName || cartNameByVendorId.get(Number(loc.userId)) || null,
          }))
        : deploymentLocations,
    [isAdmin, deploymentLocations, vendorNameById, cartNameByVendorId]
  );

  const recentTransactionPoints = useMemo(
    () => {
      const pts: Array<{ lat: number; lng: number; label: string; sales: number; at: string }> = [];
      const seenKeys = new Set<string>();

      // 1. From locationHistory (sale pings)
      (locationHistory || [])
        .filter((loc) => loc.recordType === "sale")
        .forEach((loc) => {
          const fallbackCoords = parseCoords(loc.coordinates);
          const lat = Number.isFinite(Number(loc.lat)) ? Number(loc.lat) : fallbackCoords?.lat;
          const lng = Number.isFinite(Number(loc.lng)) ? Number(loc.lng) : fallbackCoords?.lng;
          const at = String(loc.updatedAt || loc.date || loc.createdAt || "");
          const salesVal = Number(loc.sales || 0);
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || !at || salesVal <= 0) return;
          const key = `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)},${salesVal},${at.slice(0, 16)}`;
          if (seenKeys.has(key)) return;
          seenKeys.add(key);
          pts.push({
            lat: Number(lat),
            lng: Number(lng),
            label: `${loc.location || "Sale Point"}${loc.vendorName ? ` · ${loc.vendorName}` : ""}`,
            sales: salesVal,
            at,
          });
        });

      // 2. From sales transactions (captures transactions recorded on POS)
      (sales || []).forEach((s: any) => {
        let lat = Number(s.lat);
        let lng = Number(s.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          const parsed = parseCoords(s.coordinates);
          if (parsed) {
            lat = parsed.lat;
            lng = parsed.lng;
          } else {
            const locMatch = (locationHistory || []).find((l: any) =>
              (s.userId && Number(l.userId) === Number(s.userId)) ||
              (s.cartId && Number(l.cartId) === Number(s.cartId))
            );
            if (locMatch) {
              const parsedLoc = parseCoords(locMatch.coordinates);
              if (parsedLoc) {
                lat = parsedLoc.lat;
                lng = parsedLoc.lng;
              } else if (Number.isFinite(Number(locMatch.lat)) && Number.isFinite(Number(locMatch.lng))) {
                lat = Number(locMatch.lat);
                lng = Number(locMatch.lng);
              }
            }
          }
        }
        const at = String(s.date || s.createdAt || "");
        const total = Number(s.total !== undefined ? s.total : s.sales || 0);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || !at || total <= 0) return;
        const key = `${lat.toFixed(4)},${lng.toFixed(4)},${total},${at.slice(0, 16)}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        const sCartName = s.cartName || (s.cartId ? ((carts || []).find((c: any) => Number(c.id) === Number(s.cartId) || Number(c.assignedCartId) === Number(s.cartId))?.name || `Cart ${s.cartId}`) : null);
        pts.push({
          lat,
          lng,
          label: `${s.product ? `${s.product} (${sCartName || "Cart"})` : (s.location || "Live Sale")}`,
          sales: total,
          at,
        });
      });

      return pts
        .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
        .slice(-50);
    },
    [locationHistory, sales]
  );

  const vendorCartLocations = useMemo(() => {
    const isDispatched = Boolean(vendorAssignedCart);
    const isOnline = isGpsEnabled && isDispatched;
    const isDocked = !isDispatched;
    const finalLat = isDocked ? BODEGA_BASE_COORDS.lat : mapLat;
    const finalLng = isDocked ? BODEGA_BASE_COORDS.lng : mapLng;
    const cartName = vendorAssignedCart?.assignedCartName || "My Food Cart";
    return [{
      lat: finalLat,
      lng: finalLng,
      label: isDocked ? "BCD Siomai Depot" : `${cartName} - ${currentUser?.name || "Vendor"}`,
      id: currentUser?.id,
      cartId: vendorAssignedCart?.assignedCartId ? Number(vendorAssignedCart.assignedCartId) : undefined,
      vendorId: currentUser?.id,
      userId: currentUser?.id,
      cartName: cartName,
      vendorName: currentUser?.name || "Vendor",
      online: isOnline,
      isDockedAtBodega: isDocked,
      status: isOnline ? "active" : isDispatched ? "inactive" : "docked",
      lastSeen: activeLocation?.updatedAt || activeLocation?.date || "",
      quadrantLabel: isDocked ? "Banago" : getQuadrantLabelWithCoords(activeLocation?.quadrantKey, finalLat, finalLng),
      sales: Number(activeLocation?.sales || 0),
      locationText: isDocked ? "BCD Siomai Depot (Banago)" : (isOnline ? getDisplayLocationName(activeLocation) : `${getDisplayLocationName(activeLocation)} (Offline / Last Seen)`),
    }];
  }, [
    isGpsEnabled,
    vendorAssignedCart,
    mapLat,
    mapLng,
    currentUser?.id,
    currentUser?.name,
    activeLocation?.updatedAt,
    activeLocation?.date,
    activeLocation?.quadrantKey,
    activeLocation?.sales,
    activeLocation?.location,
    activeLocation?.coordinates,
  ]);

  useEffect(() => {
    setIsReplayingTransactions(false);
    setTransactionReplayStep(recentTransactionPoints.length);
  }, [recentTransactionPoints.length]);

  useEffect(() => {
    if (!isReplayingTransactions) return;
    if (recentTransactionPoints.length === 0) {
      setIsReplayingTransactions(false);
      return;
    }
    setTransactionReplayStep(1);
    const timer = window.setInterval(() => {
      setTransactionReplayStep((prev) => {
        if (prev >= recentTransactionPoints.length) {
          setIsReplayingTransactions(false);
          return prev;
        }
        return prev + 1;
      });
    }, 750);
    return () => window.clearInterval(timer);
  }, [isReplayingTransactions, recentTransactionPoints.length]);

  const isLocationOnline = (loc: any) => {
    if (!loc) return false;
    const ts = loc.updatedAt || loc.updated_at || loc.date;
    if (!ts) return false;
    const minutesAgo = (Date.now() - new Date(ts).getTime()) / 60000;
    return (!loc.status || loc.status === "active") && minutesAgo >= -10 && minutesAgo <= CART_ONLINE_THRESHOLD_MINUTES;
  };

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-gray-800 dark:text-white">Location Monitoring</h2>
          <p className="text-sm text-gray-400 dark:text-gray-500">
            {isAdmin
              ? "Monitor all carts with live locator indicators"
              : "Enable or disable your cart GPS tracking"}
          </p>
        </div>

        {/* Primary Action Button (Pinned to Top-Right) */}
        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          {isVendor && (
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                onClick={isGpsEnabled ? disableTracking : enableTracking}
                disabled={isToggling || (!isGpsEnabled && isVendor && !vendorAssignedCart)}
                className={`flex w-full sm:w-auto items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  isToggling || (!isGpsEnabled && isVendor && !vendorAssignedCart)
                    ? "bg-gray-200 text-gray-400 dark:bg-slate-800 dark:text-gray-500 cursor-not-allowed"
                    : isGpsEnabled
                      ? "bg-red-500 hover:bg-red-600 text-white shadow-sm dark:shadow-slate-950 shadow-red-200"
                      : "bg-green-500 hover:bg-green-600 text-white shadow-sm dark:shadow-slate-950 shadow-green-200"
                }`}
                title={!isGpsEnabled && isVendor && !vendorAssignedCart ? "You must have an active dispatched cart before you can enable GPS tracking" : ""}
              >
                <Navigation className={`w-4 h-4 ${isToggling ? "animate-spin" : isGpsEnabled ? "animate-pulse" : ""}`} />
                {isToggling ? "Updating..." : isGpsEnabled ? "Disable GPS" : !vendorAssignedCart ? "No Cart Dispatched" : `Enable ${vendorAssignedCart.assignedCartName || "Cart"} GPS`}
              </button>
              <button
                onClick={() => {
                  setShowModal(true);
                  setSelectedLandmark("");
                  setGpsDetectionMsg(null);
                }}
                disabled={!vendorAssignedCart}
                className={`flex w-full sm:w-auto items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                  !vendorAssignedCart
                    ? "border-gray-200 dark:border-slate-800 bg-gray-100 dark:bg-slate-900 text-gray-400 dark:text-gray-500 cursor-not-allowed"
                    : "border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-slate-800"
                }`}
                title={!vendorAssignedCart ? "Requires an active dispatched cart" : "Manually log or choose your station location"}
              >
                <MapPin className="w-4 h-4 text-orange-500" />
                Set Location
              </button>
              {gpsError && (
                <span className="text-xs text-red-500">{gpsError}</span>
              )}
            </div>
          )}

          {isAdmin && (
            <button
              onClick={() => {
                setShowModal(true);
                setSelectedLandmark("");
                setGpsDetectionMsg(null);
              }}
              className="flex items-center justify-center gap-2 bg-orange-500 hover:bg-orange-600 text-white px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors shadow-sm dark:shadow-slate-950 shadow-orange-200 shrink-0"
            >
              <Plus className="w-4 h-4" />
              Log Location
            </button>
          )}
        </div>
      </div>

      {/* Vendor Unassigned Notice / Cart Assignment Card */}
      {isVendor && !vendorAssignedCart && (
        <div className="bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 shadow-xs flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-amber-900 dark:text-amber-200">No Cart Assigned for Current Shift</h4>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200 dark:bg-amber-900/80 text-amber-800 dark:text-amber-200 uppercase tracking-wide">
                Unassigned
              </span>
            </div>
            <p className="text-xs text-amber-700 dark:text-amber-300 mt-1 leading-relaxed">
              Your vendor account is currently not assigned or dispatched with any food cart. Cart GPS tracking and mobile POS transactions require an active cart dispatch issued by an administrator from the Bodega Depot.
            </p>
          </div>
        </div>
      )}

      {/* Vendor Active Cart Assignment Card */}
      {isVendor && vendorAssignedCart && (
        <div className="bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-3.5 shadow-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/10 dark:bg-emerald-400/10 flex items-center justify-center text-emerald-600 dark:text-emerald-400 font-bold text-sm">
              <ShoppingCart className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                Assigned Cart: <span className="font-bold text-sm text-emerald-900 dark:text-emerald-100">{vendorAssignedCart.assignedCartName || vendorAssignedCart.name || `Cart ${vendorAssignedCart.assignedCartId}`}</span>
              </p>
              <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                Dispatched for active route · {isGpsEnabled ? "Broadcasting live GPS" : "Ready to enable GPS"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(new CustomEvent('closeMapPopups'));
                setSelectedCartForRoute(vendorAssignedCart);
                setShowRouteModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white shadow-xs transition-colors shrink-0 cursor-pointer"
              title="View My Route History & Stops"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>View Route</span>
            </button>
            <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/80 text-emerald-800 dark:text-emerald-200 uppercase tracking-wide flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
              Dispatched
            </span>
          </div>
        </div>
      )}

      {/* Admin Dedicated Filter & View Toolbar */}
      {isAdmin && (
        <div className="bg-white dark:bg-slate-900 p-3.5 sm:p-4 rounded-2xl border border-gray-200/80 dark:border-slate-800 shadow-xs space-y-3">
          {/* Main Controls Row: View Mode, Status Filter, Zone Selector & Grid Toggle */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            {/* Left Controls: View Mode & Status Filter */}
            <div className="flex flex-wrap items-center gap-2.5">
              {/* View Mode Toggle */}
              <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setMobileView("cards")}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    mobileView === "cards" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs" : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                  }`}
                >
                  Cards
                </button>
                <button
                  type="button"
                  onClick={() => setMobileView("table")}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    mobileView === "table" ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs" : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                  }`}
                >
                  Table
                </button>
              </div>

              {/* Cart Status Filters */}
              <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-1 rounded-xl" data-testid="status-filters-header" title="Filters: [All] [Online] [Offline]">
                <button
                  type="button"
                  data-testid="filter-status-all-header"
                  onClick={() => setCartStatusFilter("all")}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    cartStatusFilter === "all"
                      ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs"
                      : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                  }`}
                  title="All Carts"
                >
                  All
                </button>
                <button
                  type="button"
                  data-testid="filter-status-online-header"
                  onClick={() => setCartStatusFilter("online")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    cartStatusFilter === "online"
                      ? "bg-white dark:bg-slate-900 text-green-700 dark:text-green-400 shadow-xs"
                      : "text-gray-500 dark:text-gray-400 hover:text-green-600 dark:hover:text-green-400"
                  }`}
                  title="Online Only"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                  Online Only
                </button>
                <button
                  type="button"
                  data-testid="filter-status-offline-header"
                  onClick={() => setCartStatusFilter("offline")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    cartStatusFilter === "offline"
                      ? "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 shadow-xs"
                      : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                  }`}
                  title="Offline Only"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-gray-400" />
                  Offline Only
                </button>
                <button
                  type="button"
                  data-testid="filter-status-maintenance-header"
                  onClick={() => setCartStatusFilter("maintenance")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    cartStatusFilter === "maintenance"
                      ? "bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs"
                      : "text-gray-500 dark:text-gray-400 hover:text-amber-600 dark:hover:text-amber-400"
                  }`}
                  title="In Maintenance Only"
                >
                  <Wrench className="w-3 h-3 text-amber-500" />
                  Maintenance{maintenanceCount > 0 ? ` (${maintenanceCount})` : ''}
                </button>
              </div>
            </div>

            {/* Right Controls: Grid Zone Selector & Grid Toggle */}
            <div className="flex items-center gap-2 w-full lg:w-auto">
              <select
                id="locationmonitoring-select-2"
                name="locationmonitoring_select_2"
                value={selectedQuadrantFilter}
                onChange={(e) => {
                  setSelectedQuadrantFilter(e.target.value);
                  if (e.target.value !== "all") {
                    setShowQuadrantGrid(true);
                  }
                }}
                className="flex-1 lg:flex-none px-3 py-1.5 rounded-lg text-xs font-semibold border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-orange-500 w-full lg:w-[280px] min-w-0 truncate shadow-xs"
                title="Filter carts by grid zone (TC-0064)"
              >
                <option value="all">All Grid Zones ({activeCartLocations.length} active carts)</option>
                {availableQuadrants.map((q) => (
                  <option key={q.code} value={q.code}>
                    {q.code} ({q.label}){q.count > 0 ? ` • ${q.count} cart${q.count > 1 ? "s" : ""}` : ""}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowQuadrantGrid((prev) => !prev)}
                className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors shadow-xs ${
                  showQuadrantGrid
                    ? isDark ? "bg-slate-800 border-slate-700 text-orange-400" : "bg-orange-50 border-orange-200 text-orange-700"
                    : "bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-700 dark:text-gray-300"
                }`}
              >
                <Grid3X3 className="w-3.5 h-3.5" />
                <span>{showQuadrantGrid ? "Hide Grid" : "Show Grid"}</span>
              </button>
            </div>
          </div>

          {/* Grid Border Activity Legend */}
          {showQuadrantGrid && (
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pt-2.5 border-t border-gray-100 dark:border-slate-800/80 text-[11px] text-gray-600 dark:text-gray-300">
              <span className="font-bold text-gray-700 dark:text-gray-200 flex items-center gap-1.5 mr-1 shrink-0">
                <Grid3X3 className="w-3.5 h-3.5 text-orange-500" />
                Grid Borders:
              </span>
              <span className="inline-flex items-center gap-1.5 bg-emerald-50/70 dark:bg-emerald-950/40 px-2 py-0.5 rounded-md border border-emerald-200/70 dark:border-emerald-800/60 text-[10.5px] sm:text-[11px]">
                <span className="w-2 h-2 rounded-xs border-2 border-emerald-500 bg-emerald-50 shrink-0" />
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">Hot Spot (&ge; ₱1.5k)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 bg-amber-50/70 dark:bg-amber-950/40 px-2 py-0.5 rounded-md border border-amber-200/70 dark:border-amber-800/60 text-[10.5px] sm:text-[11px]">
                <span className="w-2 h-2 rounded-xs border-2 border-amber-500 bg-amber-50 shrink-0" />
                <span className="font-semibold text-amber-700 dark:text-amber-400">Active Sales</span>
              </span>
              <span className="inline-flex items-center gap-1.5 bg-cyan-50/70 dark:bg-cyan-950/40 px-2 py-0.5 rounded-md border border-cyan-200/70 dark:border-cyan-800/60 text-[10.5px] sm:text-[11px]">
                <span className="w-2 h-2 rounded-xs border-2 border-cyan-500 bg-cyan-50 shrink-0" />
                <span className="font-semibold text-cyan-700 dark:text-cyan-400">Cart Present</span>
              </span>
              <span className="inline-flex items-center gap-1.5 bg-gray-50 dark:bg-slate-800/50 px-2 py-0.5 rounded-md border border-gray-200 dark:border-slate-700 text-[10.5px] sm:text-[11px]">
                <span className="w-2 h-2 rounded-xs border border-dashed border-gray-400 shrink-0" />
                <span className="font-medium text-gray-500 dark:text-gray-400">Idle / Baseline</span>
              </span>
            </div>
          )}
        </div>
      )}

      {/* GPS Inactivity Auto-Off Notification Banner */}
      {gpsInactivityNotice && (
        <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-semibold flex items-center justify-between shadow-sm animate-in fade-in slide-in-from-top-1">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0" />
            <span>{gpsInactivityNotice}</span>
          </div>
          <button onClick={() => setGpsInactivityNotice(null)} className="text-amber-700 dark:text-amber-300 hover:text-amber-900 ml-2" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Admin Cart Locator Indicators */}
      {isAdmin && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-200 dark:border-slate-800 overflow-hidden shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 border-b border-gray-200 dark:border-slate-800 bg-gray-50/60 dark:bg-slate-800/40">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-gray-800 dark:text-white">Cart Locator Indicators</h3>
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300">
                  {assignedCartCount} assigned
                </span>
              </div>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
                Online if active in last {CART_ONLINE_THRESHOLD_MINUTES} min · Use dropdown to jump directly to any cart
              </p>
            </div>

            {/* Dropdown Selector to eliminate endless scrolling */}
            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
              <label htmlFor="cart-indicator-dropdown" className="text-xs font-semibold text-gray-600 dark:text-gray-300 hidden sm:inline shrink-0">
                Select Cart:
              </label>
              <select
                id="cart-indicator-dropdown"
                value={selectedCartIndicator}
                onChange={(e) => setSelectedCartIndicator(e.target.value)}
                className="flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-semibold border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-orange-500 shadow-xs w-full sm:w-[250px] min-w-0 truncate"
              >
                <option value="all">All Carts ({filteredCarts.length})</option>
                {sortedCarts.map((cart: any) => {
                  const cartVal = String(cart.assignedCartId || cart.vendorId);
                  const cartLabel = cart.assignedCartName || cart.name || (cart.assignedCartId ? `Cart ${cart.assignedCartId}` : "Cart Unassigned");
                  const online = isCartOnline(cart);
                  return (
                    <option key={cartVal} value={cartVal}>
                      {cartLabel} · {cart.vendorName || "Unknown Vendor"} {online ? "● Online" : "○ Offline"}
                    </option>
                  );
                })}
              </select>

              {selectedCartIndicator !== "all" && (
                <button
                  type="button"
                  onClick={() => setSelectedCartIndicator("all")}
                  className="px-2.5 py-1 text-xs font-semibold text-orange-600 hover:text-orange-700 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950/50 rounded-lg transition-colors border border-orange-200 dark:border-orange-800/60 shrink-0"
                  title="Show all carts list"
                >
                  Show All
                </button>
              )}
            </div>
          </div>

          <div className={`divide-y divide-gray-100 dark:divide-slate-800/80 ${selectedCartIndicator === "all" ? "max-h-[380px] overflow-y-auto" : ""}`}>
            {displayedIndicatorCarts.length === 0 ? (
              <div className="px-4 py-8 text-sm text-gray-400 dark:text-gray-500 text-center space-y-2">
                <p>
                  {selectedCartIndicator !== "all"
                    ? `Selected cart is currently hidden by active status filter (${cartStatusFilter}).`
                    : `No ${cartStatusFilter === "online" ? "online" : cartStatusFilter === "offline" ? "offline" : ""} cart trackers available.`}
                </p>
                {selectedCartIndicator !== "all" && (
                  <button
                    type="button"
                    onClick={() => {
                      setCartStatusFilter("all");
                      setSelectedCartIndicator("all");
                    }}
                    className="inline-flex items-center text-xs font-semibold text-orange-600 hover:underline"
                  >
                    Reset filters & Show all carts
                  </button>
                )}
              </div>
            ) : (
              displayedIndicatorCarts.map((cart: any) => {
                const lastSeen = getCartLastSeen(cart);
                const online = isCartOnline(cart);
                const cartLoc = cart.lastLocation;
                const isDispatched = Boolean(cart.isActiveDispatched) || cart.dispatchStatus === "dispatched";
                const isMaint = isCartInMaintenance(Number(cart.assignedCartId || cart.id));
                const isDocked = !isDispatched && !isMaint;
                const hasAssignedCart = Boolean(cart.assignedCartId);
                const quadrantLabel = cartLoc
                  ? getQuadrantLabelWithCoords(cartLoc.quadrantKey, cartLoc.lat, cartLoc.lng)
                  : isDocked
                    ? "Banago"
                    : "Unknown";
                const cartLabel = cart.assignedCartName || cart.name || (cart.assignedCartId ? `Cart ${cart.assignedCartId}` : `Cart #${cart.id || 'Unit'}`);
                const relTime = getCartRelativeTime(lastSeen);
                const statusLabel = online
                  ? (relTime ? `Active / ${relTime}` : "Active / Online")
                  : isMaint
                    ? "In Maintenance"
                    : isDocked
                      ? "Parked at Depot"
                      : (relTime ? `Offline (Last seen ${relTime})` : "Offline (Last seen on route)");
                const locName = getDisplayLocationName(cartLoc);
                return (
                  <div key={cart.id || cart.assignedCartId || cart.vendorId} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-gray-50/50 dark:hover:bg-slate-800/40 transition-colors">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-800 dark:text-white">
                        {cartLabel} · {cart.vendorName || (isDocked ? "Unassigned (Parked at Depot)" : "Assigned Vendor")}
                      </p>
                      <p className="text-sm text-gray-600 dark:text-gray-400">
                        {isDocked
                          ? "Parked at BCD Siomai Depot (Banago)"
                          : cartLoc
                            ? (online ? `Active on ${locName}` : `Last seen on ${locName}`)
                            : "Awaiting GPS signal"}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-1.5">
                        <p className="text-xs text-gray-400 dark:text-gray-500 shrink-0">
                          {lastSeen ? formatCartLastSeen(lastSeen) : "No last seen timestamp"}
                        </p>
                        {/* Grid Zone Badge */}
                        <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md truncate max-w-full ${isDark ? 'bg-slate-800 text-orange-400 border border-slate-700' : 'bg-orange-50 text-orange-700 border border-orange-200/70'}`}>
                          <Grid3X3 className="w-3 h-3 shrink-0 text-orange-500" />
                          <span className="truncate">{quadrantLabel}</span>
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2.5 shrink-0 self-start sm:self-center mt-1 sm:mt-0">
                      <button
                        type="button"
                        onClick={() => {
                          window.dispatchEvent(new CustomEvent('closeMapPopups'));
                          setSelectedCartForRoute(cart);
                          setShowRouteModal(true);
                        }}
                        className="inline-flex items-center justify-center gap-1 w-[100px] px-2.5 py-1 rounded-full text-xs font-semibold bg-orange-50 hover:bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:hover:bg-orange-900/80 dark:text-orange-300 border border-orange-200 dark:border-orange-800 transition-colors shrink-0"
                        title="Open Route History & Distance Metrics (TC-0068)"
                      >
                        <Navigation className="w-3 h-3 text-orange-500 shrink-0" />
                        <span>View Route</span>
                      </button>
                      {cart.assignedCartId && (
                        <button
                          type="button"
                          onClick={() => toggleCartMaintenance(Number(cart.assignedCartId), cart.assignedCartName || `Cart ${cart.assignedCartId}`)}
                          className={`inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors shrink-0 ${
                            isCartInMaintenance(Number(cart.assignedCartId))
                              ? "bg-amber-100 hover:bg-amber-200 text-amber-800 border-amber-300 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-700"
                              : "bg-gray-50 hover:bg-gray-100 text-gray-600 border-gray-200 dark:bg-slate-800 dark:text-gray-300 dark:border-slate-700"
                          }`}
                          title={isCartInMaintenance(Number(cart.assignedCartId)) ? "Mark Cart as Repaired / Ready" : "Report Cart Maintenance (Repair needed)"}
                        >
                          <Wrench className="w-3 h-3 text-amber-500 shrink-0" />
                          <span>{isCartInMaintenance(Number(cart.assignedCartId)) ? "In Service" : "Service"}</span>
                        </button>
                      )}
                      <span
                        title={isCartInMaintenance(Number(cart.assignedCartId)) ? "Cart In Maintenance / Under Repair" : statusLabel}
                        className={`inline-flex items-center justify-center gap-1.5 w-[140px] px-2.5 py-1 rounded-full text-xs font-medium shrink-0 text-center ${
                          isCartInMaintenance(Number(cart.assignedCartId))
                            ? isDark ? "bg-amber-950/70 text-amber-400 border border-amber-800" : "bg-amber-50 text-amber-700 border border-amber-200"
                            : online
                              ? isDark ? "bg-slate-800 text-green-400" : "bg-green-50 text-green-700"
                              : !hasAssignedCart
                                ? isDark ? "bg-slate-800 text-blue-400" : "bg-blue-50 text-blue-700"
                                : "bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-gray-400"
                        }`}
                      >
                        <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          isCartInMaintenance(Number(cart.assignedCartId))
                            ? "bg-amber-500 animate-pulse"
                            : online
                              ? "bg-green-500 animate-pulse"
                              : !hasAssignedCart
                                ? "bg-blue-400"
                                : "bg-gray-400"
                        }`} />
                        <span className="truncate">
                          {isCartInMaintenance(Number(cart.assignedCartId)) ? "In Maintenance" : statusLabel}
                        </span>
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Active Location Banner */}
      {activeLocation && !isAdmin && vendorAssignedCart && (
        <div className="bg-gradient-to-r from-orange-500 to-red-500 rounded-2xl p-4 text-white flex flex-col sm:flex-row items-start sm:items-center gap-4">
          <div className="w-12 h-12 bg-white dark:bg-slate-900 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm">
            <MapPin className="w-6 h-6 text-orange-600 dark:text-orange-400" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold">
              Currently Deployed: {getDisplayLocationName(activeLocation)}
            </p>
            <p className="text-xs text-orange-100/90 font-mono mt-0.5 flex items-center gap-1.5">
              <Navigation className="w-3 h-3 text-orange-200 flex-shrink-0" />
              <span>{formatCoordinatesDisplay(activeLocation.coordinates)}</span>
            </p>
            {/* Grid Zone Indicator */}
            <div className="flex items-center gap-1.5 mt-1">
              <Grid3X3 className="w-3.5 h-3.5 text-orange-200" />
                <span className="text-xs text-orange-200">
                Grid Area: {getQuadrantLabelWithCoords(activeLocation.quadrantKey, activeLocation.lat, activeLocation.lng)}
              </span>
            </div>
          </div>
          <div className="text-right flex-shrink-0">
            <div className="flex items-center gap-1.5 mb-1">
              <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse" />
              <span className="text-sm font-medium">Active</span>
            </div>
                <p className="text-xs text-orange-100">Sales: ₱{activeLocation.sales.toLocaleString()}</p>
                <p className="text-xs text-orange-100 mt-1">Last updated: {new Date(activeLocation.updatedAt || activeLocation.date || Date.now()).toLocaleString()}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5">
        {/* Real OSM Map */}
        <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-gray-200 dark:border-slate-800">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
            <div>
              <h3 className="font-semibold text-gray-800 dark:text-white">Live Map</h3>
              <p className="text-xs text-gray-400 dark:text-gray-500">{isAdmin ? "All active carts with GPS" : "Powered by OpenStreetMap"}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isGpsEnabled && !isAdmin && (
                <div className={`flex items-center gap-1.5 ${isDark ? 'bg-slate-800' : 'bg-green-50'} px-2.5 py-1 rounded-full`}>
                  <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                  <span className={`text-xs ${isDark ? 'text-green-400' : 'text-green-700'} font-medium`}>Live GPS</span>
                </div>
              )}
              {isAdmin && (
                <div className="flex items-center gap-1 bg-gray-100 dark:bg-slate-800 p-1 rounded-xl shrink-0" data-testid="status-filters-map" title="Filters: [All] [Online] [Offline]">
                  <button
                    type="button"
                    data-testid="filter-status-all-map"
                    onClick={() => setCartStatusFilter("all")}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors ${
                      cartStatusFilter === "all"
                        ? "bg-white dark:bg-slate-900 text-gray-800 dark:text-white shadow-xs"
                        : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                    }`}
                    title="All Carts"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    data-testid="filter-status-online-map"
                    onClick={() => setCartStatusFilter("online")}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors ${
                      cartStatusFilter === "online"
                        ? "bg-white dark:bg-slate-900 text-green-700 dark:text-green-400 shadow-xs"
                        : "text-gray-500 dark:text-gray-400 hover:text-green-600 dark:hover:text-green-400"
                    }`}
                    title="Online Only"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                    Online Only
                  </button>
                  <button
                    type="button"
                    data-testid="filter-status-offline-map"
                    onClick={() => setCartStatusFilter("offline")}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors ${
                      cartStatusFilter === "offline"
                        ? "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 shadow-xs"
                        : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                    }`}
                    title="Offline Only"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-gray-400" />
                    Offline Only
                  </button>
                  <button
                    type="button"
                    data-testid="filter-status-maintenance-map"
                    onClick={() => setCartStatusFilter("maintenance")}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors ${
                      cartStatusFilter === "maintenance"
                        ? "bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs"
                        : "text-gray-500 dark:text-gray-400 hover:text-amber-600 dark:hover:text-amber-400"
                    }`}
                    title="In Maintenance Only"
                  >
                    <Wrench className="w-3 h-3 text-amber-500" />
                    Maintenance{maintenanceCount > 0 ? ` (${maintenanceCount})` : ''}
                  </button>
                </div>
              )}
              {isAdmin && activeCartLocations.length > 0 && (
                <div className={`flex items-center gap-1.5 ${isDark ? 'bg-slate-800' : 'bg-blue-50'} px-2.5 py-1 rounded-full shrink-0`}>
                  <div className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-pulse" />
                  <span className={`text-xs ${isDark ? 'text-blue-400' : 'text-blue-700'} font-medium`}>
                    {filteredCartLocations.length} / {activeCartLocations.length} carts
                  </span>
                </div>
              )}
              {isAdmin && recentTransactionPoints.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (isReplayingTransactions) {
                      setIsReplayingTransactions(false);
                      setTransactionReplayStep(recentTransactionPoints.length);
                      return;
                    }
                    setIsReplayingTransactions(true);
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border shrink-0 ${
                    isReplayingTransactions
                      ? isDark ? "bg-slate-800 border-slate-700 text-orange-400" : "bg-orange-50 border-orange-200 text-orange-700"
                      : isDark ? "bg-slate-800 border-slate-700 text-blue-400" : "bg-blue-50 border-blue-200 text-blue-700"
                  }`}
                >
                  <Navigation className={`w-3 h-3 ${isReplayingTransactions ? "animate-pulse" : ""}`} />
                  {isReplayingTransactions ? "Hide Sales Activity" : "Replay Sales Activity"}
                </button>
              )}
            </div>
          </div>

          {isAdmin ? (
            activeCartLocations.length > 0 ? (
              <div className="relative z-0">
                <MapErrorBoundary>
                  <MultiCartMap
                    locations={filteredCartLocations}
                    allFleetLocations={activeCartLocations}
                    showGrid={showQuadrantGrid}
                    transactionPoints={isReplayingTransactions ? recentTransactionPoints : []}
                    replayStep={isReplayingTransactions ? transactionReplayStep : 0}
                    height="h-[420px] sm:h-[520px]"
                    focusedQuadrant={selectedQuadrantFilter}
                    cartStatusFilter={cartStatusFilter}
                  />
                </MapErrorBoundary>
                {selectedQuadrantFilter !== "all" && filteredCartLocations.length === 0 && (
                  <div className="absolute top-3 left-14 z-[400] bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs px-3.5 py-1.5 rounded-xl border border-gray-200 dark:border-slate-800 shadow-md text-xs font-semibold text-gray-700 dark:text-gray-300 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
                    <span>Area focused: {selectedQuadrantFilter} · 0 carts currently in this quadrant</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="h-[420px] sm:h-[520px] rounded-2xl border-2 border-dashed border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-3">
                <MapPin className="w-10 h-10 text-gray-300" />
                <p className="text-sm text-gray-400 dark:text-gray-500 text-center px-4">
                  {cartStatusFilter === "online"
                    ? "No online carts currently active on the map."
                    : cartStatusFilter === "offline"
                    ? "No offline carts found."
                    : "No carts with GPS enabled yet."}
                </p>
              </div>
            )
          ) : hasLocation && vendorAssignedCart ? (
            <MapErrorBoundary>
              <MultiCartMap
                locations={vendorCartLocations}
                showGrid={false}
                isVendorView={true}
                height="h-[420px] sm:h-[520px]"
              />
            </MapErrorBoundary>
          ) : (
            <div className="h-[420px] sm:h-[520px] rounded-2xl border-2 border-dashed border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-3">
              <MapPin className="w-10 h-10 text-gray-300" />
              <p className="text-sm text-gray-500 dark:text-gray-400 text-center px-4 max-w-sm">
                {!vendorAssignedCart 
                  ? "No active cart assigned to your account. You cannot track cart location until an administrator dispatches a cart to you."
                  : "No location logged yet. Click \"Enable GPS\" to start tracking your route."}
              </p>
            </div>
          )}

          {!isAdmin && liveCoords && (
            <div className={`mt-3 px-3.5 py-2.5 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-green-50 border-green-100'} rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5`}>
              <div className="flex items-center gap-2">
                <Navigation className="w-4 h-4 text-green-500 flex-shrink-0 animate-pulse" />
                <div>
                  <p className={`text-xs font-semibold ${isDark ? 'text-green-400' : 'text-green-700'}`}>GPS Location Acquired (Live)</p>
                  <p className={`text-xs ${isDark ? 'text-green-400' : 'text-green-600'}`}>{liveCoords.lat.toFixed(6)}° N, {liveCoords.lng.toFixed(6)}° E</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const targetLat = liveCoords?.lat ?? mapLat;
                  const targetLng = liveCoords?.lng ?? mapLng;
                  window.dispatchEvent(new CustomEvent('recenterMapOnCart', { detail: { lat: targetLat, lng: targetLng } }));
                }}
                className={`self-start sm:self-center px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer ${
                  isDark 
                    ? 'bg-slate-700 hover:bg-slate-600 text-green-300 border border-slate-600' 
                    : 'bg-white hover:bg-green-100/60 text-green-700 border border-green-200'
                }`}
              >
                <Target className="w-3.5 h-3.5" />
                <span>Center on My Cart</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Location History Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm dark:shadow-slate-950 border border-gray-100 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-4 border-b border-gray-100 dark:border-slate-800">
          <h3 className="font-semibold text-gray-800 dark:text-white">Deployment History</h3>
          <span className="text-xs text-gray-400 dark:text-gray-500">{displayLocationHistory.length} records</span>
        </div>
        {displayLocationHistory.length === 0 && mobileView === "cards" && (
          <div className="md:hidden px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">
            No location history yet. Use "Log Location" or "Enable GPS" to record your first deployment.
          </div>
        )}
        {displayLocationHistory.length > 0 && (
          <div className={mobileView === "cards" ? "md:hidden p-4 space-y-3" : "hidden"}>
            {displayLocationHistory.map((loc) => {
              const online = isLocationOnline(loc);
              const resolvedLoc = getDisplayLocationName(loc);
              return (
              <div
                key={loc.id}
                className={`rounded-2xl border border-gray-100 dark:border-slate-800 p-4 transition-all ${
                  online
                    ? isDark ? "bg-slate-800/50 border-orange-500/20" : "bg-orange-50/40 border-orange-200/50"
                    : isDark ? "bg-slate-950" : "bg-gray-50/60"
                }`}
                onClick={() => setSelectedLoc(selectedLoc?.id === loc.id ? null : loc)}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    {isAdmin && (
                      <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400 mb-0.5 truncate">
                        {loc.vendorName || "Unknown vendor"}
                        {loc.cartName ? ` · ${loc.cartName}` : ""}
                      </p>
                    )}
                    <p className="text-sm font-semibold text-gray-800 dark:text-white truncate">{resolvedLoc}</p>
                    <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{new Date(loc.date).toLocaleDateString()}</p>
                    <div className="mt-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-slate-800/90 border border-gray-200/70 dark:border-slate-700/80 text-[11px] font-mono text-gray-600 dark:text-gray-300">
                        <Navigation className="w-2.5 h-2.5 text-orange-500 flex-shrink-0" />
                        {formatCoordinatesDisplay(loc.coordinates)}
                      </span>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-bold text-orange-600 dark:text-orange-400">₱{Number(loc.sales || 0).toLocaleString()}</p>
                    <span className={`mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap ${
                      online
                        ? isDark ? "bg-green-950/60 text-green-400 border border-green-800/60" : "bg-green-50 text-green-700 border border-green-200"
                        : isDark ? "bg-slate-800 text-slate-400 border border-slate-700" : "bg-gray-100 text-gray-600 border border-gray-200"
                    }`}>
                      {online ? <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" /> : <Clock className="w-3 h-3 text-gray-400" />}
                      <span>{online ? "Active" : "Inactive"}</span>
                    </span>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )}
        <div className={`${mobileView === "table" ? "block" : "hidden"} md:block overflow-x-auto`}>
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="bg-gray-50/80 dark:bg-slate-950 border-b border-gray-100 dark:border-slate-800">
                <th className="w-28 px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Date
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Location & Cart
                </th>
                <th className="w-56 px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Coordinates
                </th>
                <th className="w-28 px-4 py-3 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Sales
                </th>
                <th className="w-32 px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider whitespace-nowrap">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-slate-800/80">
              {displayLocationHistory.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-gray-400 dark:text-gray-500">
                    No location history yet. Use "Log Location" or "Enable GPS" to record your first deployment.
                  </td>
                </tr>
              ) : (
                displayLocationHistory.map((loc) => {
                  const online = isLocationOnline(loc);
                  const resolvedLoc = getDisplayLocationName(loc);
                  return (
                  <tr
                    key={loc.id}
                    className={`hover:bg-gray-50/70 dark:hover:bg-slate-800/50 dark:bg-slate-950 transition-colors ${
                      online ? (isDark ? "bg-slate-800/30" : "bg-orange-50/30") : ""
                    }`}
                  >
                    <td className="w-28 px-4 py-3.5 text-sm text-gray-600 dark:text-gray-400 whitespace-nowrap font-medium">
                      {new Date(loc.date).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-start gap-2.5">
                        <div
                          className={`p-1.5 rounded-lg flex-shrink-0 mt-0.5 ${
                            online
                              ? "bg-orange-100/70 dark:bg-orange-950/50 text-orange-600 dark:text-orange-400"
                              : "bg-gray-100 dark:bg-slate-800 text-gray-400 dark:text-gray-500"
                          }`}
                        >
                          <MapPin className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-gray-800 dark:text-white truncate">
                            {resolvedLoc}
                          </p>
                          {isAdmin && (
                            <p className="text-xs text-gray-400 dark:text-gray-500 flex items-center gap-1.5 mt-0.5">
                              <span>{loc.vendorName || "Unknown vendor"}</span>
                              {loc.cartName && (
                                <>
                                  <span className="text-gray-300 dark:text-slate-600">·</span>
                                  <span className="font-medium text-gray-600 dark:text-slate-300">{loc.cartName}</span>
                                </>
                              )}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="w-56 px-4 py-3.5 whitespace-nowrap">
                      <span
                        title={typeof loc.coordinates === "string" ? loc.coordinates : undefined}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gray-50 dark:bg-slate-800/80 border border-gray-200/70 dark:border-slate-700/80 text-xs font-mono text-gray-600 dark:text-gray-300"
                      >
                        <Navigation className="w-3 h-3 text-orange-500 flex-shrink-0" />
                        {formatCoordinatesDisplay(loc.coordinates)}
                      </span>
                    </td>
                    <td className="w-28 px-4 py-3.5 text-right whitespace-nowrap">
                      <span className="text-sm font-bold text-orange-600 dark:text-orange-400">
                        ₱{Number(loc.sales || 0).toLocaleString()}
                      </span>
                    </td>
                    <td className="w-32 px-4 py-3.5 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap ${
                          online
                            ? isDark
                              ? "bg-green-950/60 text-green-400 border border-green-800/60"
                              : "bg-green-50 text-green-700 border border-green-200"
                            : isDark
                              ? "bg-slate-800 text-slate-400 border border-slate-700"
                              : "bg-gray-100 text-gray-600 border border-gray-200"
                        }`}
                      >
                        {online ? (
                          <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                        ) : (
                          <Clock className="w-3 h-3 text-gray-400" />
                        )}
                        <span>{online ? "Active" : "Inactive"}</span>
                      </span>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Log Location Modal */}
      {(isAdmin || isVendor) && showModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 w-full max-w-lg shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-bold text-gray-800 dark:text-white text-base">
                  {isAdmin ? "Log Deployment Location" : "Set Cart Station Location"}
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Pick a Bacolod landmark or use auto-detect. No coordinate lookup required.
                </p>
              </div>
              <button
                onClick={() => {
                  setShowModal(false);
                  setGpsDetectionMsg(null);
                }}
                className="p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4 text-gray-500 dark:text-gray-400" />
              </button>
            </div>

            {/* Live GPS Auto-Detect Button */}
            <div className="mb-4">
              <button
                type="button"
                onClick={handleDetectGps}
                disabled={isDetectingGps}
                className="w-full py-2.5 px-4 rounded-xl bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800/60 text-orange-700 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-900/40 font-medium text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                <Navigation className={`w-4 h-4 ${isDetectingGps ? "animate-spin" : ""}`} />
                {isDetectingGps ? "Acquiring GPS Position..." : "Auto-Detect My Current GPS Location"}
              </button>
              {gpsDetectionMsg && (
                <p className={`text-xs mt-1.5 px-1 ${gpsDetectionMsg.isError ? "text-red-500 dark:text-red-400 font-medium" : "text-emerald-600 dark:text-emerald-400 font-medium"}`}>
                  {gpsDetectionMsg.text}
                </p>
              )}
            </div>

            {/* Mini map preview */}
            <div className="mb-4 rounded-xl overflow-hidden h-36 border border-gray-200 dark:border-slate-800 relative">
              <iframe
                src={`https://www.openstreetmap.org/export/embed.html?bbox=${Number(form.lng) - 0.01}%2C${Number(form.lat) - 0.008}%2C${Number(form.lng) + 0.01}%2C${Number(form.lat) + 0.008}&layer=mapnik&marker=${form.lat}%2C${form.lng}`}
                className="w-full h-full border-0"
                title="Location preview"
                loading="lazy"
              />
              <div className="absolute bottom-2 left-2 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm px-2.5 py-1 rounded-lg shadow text-[11px] font-semibold text-gray-700 dark:text-gray-200">
                {getNearestAreaLabel({ lat: Number(form.lat) || 10.6676, lng: Number(form.lng) || 122.9456 })}
              </div>
            </div>

            <div className="space-y-3.5">
              {/* Admin: Cart / Vendor Selector */}
              {isAdmin && (carts || []).length > 0 && (
                <div>
                  <label htmlFor="locationmonitoring-select-3" className="text-xs font-semibold text-gray-600 dark:text-gray-400 block mb-1">
                    Assign to Cart / Vendor
                  </label>
                  <select
                    id="locationmonitoring-select-3"
                    name="locationmonitoring_select_3"
                    value={selectedVendorId}
                    onChange={(e) => setSelectedVendorId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 text-sm text-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-400"
                  >
                    <option value="">Current Account ({currentUser?.name || "Admin"})</option>
                    {carts.map((cart: any) => (
                      <option key={cart.vendorId} value={cart.vendorId}>
                        {cart.assignedCartName || cart.name || `Cart #${cart.assignedCartId || cart.vendorId}`} · {cart.vendorName || `Vendor #${cart.vendorId}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Landmark Quick-Picker Dropdown */}
              <div>
                <label htmlFor="locationmonitoring-select-4" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                  Bacolod Landmark / Hub (Auto-Fills Position)
                </label>
                <select
                  id="locationmonitoring-select-4"
                  name="locationmonitoring_select_4"
                  value={selectedLandmark}
                  onChange={(e) => handleSelectLandmark(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                >
                  <option value="">-- Choose a Bacolod Hub / Landmark --</option>
                  {BACOLOD_LANDMARKS.map((lm) => (
                    <option key={lm.label} value={lm.label}>
                      {lm.label}
                    </option>
                  ))}
                  <option value="custom">Custom Location / Enter Below</option>
                </select>
              </div>

              {/* Location Name / Description Input */}
              <div>
                <label htmlFor="locationmonitoring-input-5" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                  Location / Stall Description
                </label>
                <input
                  id="locationmonitoring-input-5"
                  name="locationmonitoring_input_5"
                  type="text"
                  placeholder="e.g. Bacolod Public Plaza, Lacson St., Burgos Market"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>

              {/* Date & Daily Sales Grid */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="locationmonitoring-input-6" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">Deployment Date</label>
                  <input
                    id="locationmonitoring-input-6"
                    name="locationmonitoring_input_6"
                    type="date"
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
                <div>
                  <label htmlFor="locationmonitoring-input-7" className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">Initial Daily Sales (₱)</label>
                  <input
                    id="locationmonitoring-input-7"
                    name="locationmonitoring_input_7"
                    type="text"
                    inputMode="numeric"
                    placeholder="0"
                    value={form.sales}
                    onChange={(e) => setForm({ ...form, sales: e.target.value.replace(/[^0-9.]/g, '') })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
              </div>

              {/* Collapsible Advanced Coordinates Accordion */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowAdvancedCoords(!showAdvancedCoords)}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-gray-50 dark:bg-slate-800/60 border border-gray-200/80 dark:border-slate-800 text-xs font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-orange-500" />
                    Advanced GPS Coordinates (Optional)
                  </span>
                  {showAdvancedCoords ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {showAdvancedCoords && (
                  <div className="grid grid-cols-2 gap-3 mt-2.5 p-3 rounded-xl bg-gray-50/70 dark:bg-slate-950/50 border border-gray-100 dark:border-slate-800">
                    <div>
                      <label htmlFor="locationmonitoring-input-8" className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 block mb-1">Latitude</label>
                      <input
                        id="locationmonitoring-input-8"
                        name="locationmonitoring_input_8"
                        type="text"
                        inputMode="decimal"
                        placeholder="10.6676"
                        value={form.lat}
                        onChange={(e) => setForm({ ...form, lat: e.target.value.replace(/[^0-9.-]/g, '') })}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-mono text-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-400"
                      />
                    </div>
                    <div>
                      <label htmlFor="locationmonitoring-input-9" className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 block mb-1">Longitude</label>
                      <input
                        id="locationmonitoring-input-9"
                        name="locationmonitoring_input_9"
                        type="text"
                        inputMode="decimal"
                        placeholder="122.9456"
                        value={form.lng}
                        onChange={(e) => setForm({ ...form, lng: e.target.value.replace(/[^0-9.-]/g, '') })}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-mono text-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-400"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button
                type="button"
                onClick={() => {
                  setShowModal(false);
                  setGpsDetectionMsg(null);
                }}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-slate-800 text-sm font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleAddLocation}
                disabled={!form.location.trim()}
                className="flex-1 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white text-sm font-semibold transition-colors shadow-sm shadow-orange-200 dark:shadow-none"
              >
                Save Location
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Route History Modal (TC-0067 & TC-0068) */}
      {showRouteModal && selectedCartForRoute && (
        <CartRouteModal
          open={showRouteModal}
          onClose={() => {
            setShowRouteModal(false);
            setSelectedCartForRoute(null);
          }}
          cart={selectedCartForRoute}
          sales={sales}
          locationHistory={locationHistory}
        />
      )}
    </div>
  );
}
