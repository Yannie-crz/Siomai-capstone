require('dotenv').config();
const express = require("express");
const http = require("http");
const cors = require("cors");
const cookieParser = require('cookie-parser');
const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const bcrypt = require('bcryptjs');
const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_ANON_KEY;

// Quadrant utilities for spatial indexing
const GRID_CONFIG = {
  minLat: 10.58,
  maxLat: 10.92,
  minLng: 122.90,
  maxLng: 123.15,
  cellSize: 0.01, // ~1.1km
};

function getQuadrantKey(lat, lng) {
  const row = Math.floor((lat - GRID_CONFIG.minLat) / GRID_CONFIG.cellSize);
  const col = Math.floor((lng - GRID_CONFIG.minLng) / GRID_CONFIG.cellSize);
  const maxRow = Math.ceil((GRID_CONFIG.maxLat - GRID_CONFIG.minLat) / GRID_CONFIG.cellSize) - 1;
  const maxCol = Math.ceil((GRID_CONFIG.maxLng - GRID_CONFIG.minLng) / GRID_CONFIG.cellSize) - 1;
  const clampedRow = Math.max(0, Math.min(row, maxRow));
  const clampedCol = Math.max(0, Math.min(col, maxCol));
  return `Q${String(clampedRow).padStart(2, '0')}${String(clampedCol).padStart(2, '0')}`;
}

if (!supabaseUrl || !supabaseKey) {
  console.error('⚠️  Missing SUPABASE_URL or SUPABASE_ANON_KEY in .env file');
  console.error('   Create a .env file with your Supabase credentials');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);
console.log('✅ Supabase client initialized');

// Routing provider and cache for proxied route requests.
// Use environment variable ROUTING_PROVIDER_URL to override the routing service (e.g. OSRM or other).
const ROUTING_PROVIDER = process.env.ROUTING_PROVIDER_URL || 'https://router.project-osrm.org';
const ROUTE_CACHE_TTL_MS = Number(process.env.ROUTE_CACHE_TTL_MS || 10 * 60 * 1000); // 10 minutes
const ROUTE_CACHE_MAX = Number(process.env.ROUTE_CACHE_MAX || 1000);

// In-memory fallback cache (per-process)
const routeCache = new Map(); // key -> { expires: number, data: any }
const passwordResetRequests = new Map(); // userId -> { id, userId, userName, userEmail, phone, requestedAt, status }

// Redis client (optional). If REDIS_URL is provided, we'll attempt to connect and use Redis as the
// shared cache. If Redis is not available, we silently fall back to in-memory cache.
let redisClient = null;
if (process.env.REDIS_URL) {
  try {
    const { createClient: createRedisClient } = require('redis');
    redisClient = createRedisClient({ url: process.env.REDIS_URL });
    redisClient.on('error', (err) => console.error('[redis] error', err));
    // connect but don't block startup if it fails
    redisClient.connect()
      .then(() => console.log('[redis] connected'))
      .catch((e) => {
        console.error('[redis] connect failed', e);
        redisClient = null;
      });
  } catch (e) {
    console.error('[redis] init failed', e);
    redisClient = null;
  }
}

function routeKeyStr(key) {
  // use a stable hashed key to avoid overly long Redis keys
  return 'route:' + crypto.createHash('sha256').update(String(key)).digest('hex');
}

async function setRouteCache(key, data) {
  try {
    if (redisClient && redisClient.isOpen) {
      const rkey = routeKeyStr(key);
      // store JSON with TTL
      await redisClient.set(rkey, JSON.stringify(data), { EX: Math.ceil(ROUTE_CACHE_TTL_MS / 1000) });
      return;
    }

    // in-memory fallback with LRU-ish eviction by removing oldest
    if (routeCache.size >= ROUTE_CACHE_MAX) {
      const firstKey = routeCache.keys().next().value;
      routeCache.delete(firstKey);
    }
    routeCache.set(key, { expires: Date.now() + ROUTE_CACHE_TTL_MS, data });
  } catch (e) {
    console.warn('[routecache] set error', e);
  }
}

async function getRouteCache(key) {
  try {
    if (redisClient && redisClient.isOpen) {
      const rkey = routeKeyStr(key);
      const v = await redisClient.get(rkey);
      if (!v) return null;
      try {
        return JSON.parse(v);
      } catch (e) {
        return null;
      }
    }

    const entry = routeCache.get(key);
    if (!entry) return null;
    if (entry.expires < Date.now()) {
      routeCache.delete(key);
      return null;
    }
    return entry.data;
  } catch (e) {
    console.warn('[routecache] get error', e);
    return null;
  }
}

const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-me";

const corsOptions = { origin: true, credentials: true };
const app = express();
app.set('trust proxy', 1);
app.use(cors(corsOptions));
app.use(cookieParser());
app.use(express.json());

app.get('/healthz', (req, res) => {
  res.status(200).json({ status: 'ok', time: new Date().toISOString() });
});

const server = http.createServer(app);
const io = new Server(server, { cors: corsOptions });

io.use((socket, next) => {
  let token = socket.handshake.auth?.token;
  if (!token && socket.handshake.headers?.cookie) {
    const raw = socket.handshake.headers.cookie.split(';').map(s => s.trim());
    const match = raw.find(s => s.startsWith('sc_token='));
    if (match) token = match.split('=')[1];
  }
  if (!token) return next(new Error('Unauthorized'));
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    socket.user = payload;
  } catch (e) {
    return next(new Error('Unauthorized'));
  }
  next();
});

function emitToUserAndAdmin(userId, event, payload) {
  io.to('admin').emit(event, payload);
  if (userId) io.to(`user:${userId}`).emit(event, payload);
}

function emitToAuth(event, payload) {
  io.to('auth').emit(event, payload);
}

io.on("connection", (socket) => {
  const user = socket.user;
  if (!user?.id) {
    socket.disconnect(true);
    return;
  }
  socket.join('auth');
  if (user.role === 'admin') {
    socket.join('admin');
  } else {
    socket.join(`user:${user.id}`);
  }
  console.log("socket connected", socket.id, `user:${user.id}`);
  socket.on("disconnect", () => console.log("socket disconnected", socket.id));
});

function requireAuth(req, res, next) {
  let token = null;
  const auth = req.headers.authorization;
  if (auth && auth.split(' ')[0] === 'Bearer') token = auth.split(' ')[1];
  if (!token && req.cookies?.sc_token) token = req.cookies.sc_token;
  if (!token) return res.status(401).json({ error: 'Missing Authorization' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// Rate limiting & brute-force account lockout tracker
const loginAttempts = new Map(); // key -> { count: number, lockedUntil: number, cooldownSecs: number, lastAttempt: number }
const MAX_FAILED_ATTEMPTS = 5;
const BASE_LOCKOUT_SECS = 60; // 60 seconds lockout on 5 failed attempts
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15-minute rolling window

function cleanStaleAttempts() {
  const now = Date.now();
  for (const [key, data] of loginAttempts.entries()) {
    if (now > data.lockedUntil && (now - data.lastAttempt) > ATTEMPT_WINDOW_MS) {
      loginAttempts.delete(key);
    }
  }
}
setInterval(cleanStaleAttempts, 5 * 60 * 1000);

// ============================================================================
// Separated Account Tables (`admins` & `vendors`) + Dedicated `returns` Helpers
// Uses `admins`, `vendors`, and `returns` tables with safe fallback to `users`
// and `cart_dispatches` until the Supabase SQL migration has been executed.
// ============================================================================
async function findAccountByEmail(normalizedEmail) {
  try {
    const { data: adminRow, error: aErr } = await supabase
      .from('admins')
      .select('id, name, email, initials, title, phone, password')
      .eq('email', normalizedEmail)
      .maybeSingle();
    if (!aErr && adminRow) return { ...adminRow, role: 'admin', _sourceTable: 'admins' };

    const { data: vendorRow, error: vErr } = await supabase
      .from('vendors')
      .select('id, name, email, initials, title, phone, password')
      .eq('email', normalizedEmail)
      .maybeSingle();
    if (!vErr && vendorRow) return { ...vendorRow, role: 'vendor', _sourceTable: 'vendors' };
  } catch (_) {}

  const { data: legacyUser } = await supabase
    .from('users')
    .select('id, name, email, role, initials, title, phone, password')
    .eq('email', normalizedEmail)
    .maybeSingle();
  return legacyUser ? { ...legacyUser, _sourceTable: 'users' } : null;
}

async function listAdminsAndVendors() {
  try {
    const [aRes, vRes] = await Promise.all([
      supabase.from('admins').select('id, name, email, initials, title, phone').order('name', { ascending: true }),
      supabase.from('vendors').select('id, name, email, initials, title, phone').order('name', { ascending: true }),
    ]);
    if (!aRes.error && !vRes.error && ((aRes.data && aRes.data.length > 0) || (vRes.data && vRes.data.length > 0))) {
      const admins = (aRes.data || []).map((a) => ({ ...a, role: 'admin' }));
      const vendors = (vRes.data || []).map((v) => ({ ...v, role: 'vendor' }));
      return [...admins, ...vendors];
    }
  } catch (_) {}

  const { data, error } = await supabase
    .from('users')
    .select('id, name, email, role, initials, title, phone')
    .order('role', { ascending: true })
    .order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

async function syncSeparatedAccountTable(role, op, payload, id) {
  const table = role === 'admin' ? 'admins' : 'vendors';
  try {
    if (op === 'insert') {
      await supabase.from(table).upsert(payload, { onConflict: 'email' });
    } else if (op === 'update' && id) {
      await supabase.from(table).update(payload).eq('id', id);
    } else if (op === 'delete' && id) {
      await supabase.from(table).delete().eq('id', id);
    }
  } catch (_) {
    // Non-fatal if separated tables are not yet migrated in Supabase
  }
}

app.post("/api/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: "Missing credentials" });
  
  const normalizedEmail = email.trim().toLowerCase();
  const rawIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || 'local';
  const clientIp = String(rawIp).split(',')[0].trim();
  const attemptKey = `${normalizedEmail}:${clientIp}`;

  const now = Date.now();
  const attemptRecord = loginAttempts.get(attemptKey);
  if (attemptRecord && now < attemptRecord.lockedUntil) {
    const remainingSecs = Math.ceil((attemptRecord.lockedUntil - now) / 1000);
    return res.status(429).json({
      error: `Too many failed login attempts. Account temporarily locked. Please wait ${remainingSecs} second${remainingSecs > 1 ? 's' : ''} before trying again.`,
      locked: true,
      retryAfter: remainingSecs,
      attemptsRemaining: 0,
    });
  }

  try {
    const user = await findAccountByEmail(normalizedEmail);
    const error = user ? null : { message: 'Not found' };
    
    let ok = false;
    if (user && !error) {
      const stored = user.password || "";
      // Support both bcrypt hashes and legacy plaintext passwords
      if (stored.startsWith('$2a$') || stored.startsWith('$2b$')) {
        ok = bcrypt.compareSync(password, stored);
      } else {
        // Legacy plaintext comparison — auto-upgrade to bcrypt on successful match
        ok = stored === password;
        if (ok) {
          const hashed = await bcrypt.hash(password, 10);
          await supabase.from('users').update({ password: hashed }).eq('id', user.id);
          await syncSeparatedAccountTable(user.role, 'update', { password: hashed }, user.id);
          console.log(`[login] auto-upgraded password to bcrypt for user=${user.email}`);
        }
      }
    }
    
    if (!ok) {
      const current = loginAttempts.get(attemptKey) || {
        count: 0,
        lockedUntil: 0,
        cooldownSecs: BASE_LOCKOUT_SECS,
        lastAttempt: now,
      };
      current.count += 1;
      current.lastAttempt = now;

      if (current.count >= MAX_FAILED_ATTEMPTS) {
        current.lockedUntil = now + (current.cooldownSecs * 1000);
        const lockSecs = Math.ceil((current.lockedUntil - now) / 1000);
        current.cooldownSecs = Math.min(15 * 60, current.cooldownSecs * 2);
        loginAttempts.set(attemptKey, current);

        console.warn(`[login] ACCOUNT LOCKED: email=${normalizedEmail} ip=${clientIp} failedAttempts=${current.count} lockSecs=${lockSecs}`);
        return res.status(429).json({
          error: `Too many failed login attempts. Account temporarily locked. Please wait ${lockSecs} seconds before trying again.`,
          locked: true,
          retryAfter: lockSecs,
          attemptsRemaining: 0,
        });
      }

      loginAttempts.set(attemptKey, current);
      const remaining = MAX_FAILED_ATTEMPTS - current.count;
      console.warn(`[login] FAILED ATTEMPT: email=${normalizedEmail} attempt=${current.count}/${MAX_FAILED_ATTEMPTS}`);

      return res.status(401).json({
        error: `Invalid email or password. Please check your credentials and try again.${remaining <= 2 ? ` (${remaining} attempt${remaining > 1 ? 's' : ''} remaining before temporary lockout)` : ''}`,
        attemptsRemaining: remaining,
        attemptsCount: current.count,
        maxAttempts: MAX_FAILED_ATTEMPTS,
      });
    }

    // Success — reset failed attempts
    loginAttempts.delete(attemptKey);
    
    const { password: _pw, _sourceTable: _src, ...safeUser } = user;
    const token = jwt.sign({ id: safeUser.id, role: safeUser.role, name: safeUser.name }, JWT_SECRET, { expiresIn: '8h' });
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    const isProd = process.env.NODE_ENV === 'production' || isHttps;
    const sameSite = isHttps ? 'none' : 'lax';
    res.cookie('sc_token', token, { httpOnly: true, sameSite, secure: isHttps, maxAge: 8 * 3600 * 1000 });
    console.log(`[login] user=${email} id=${safeUser.id} role=${safeUser.role}`);
    res.json({ user: safeUser, token });
  } catch (err) {
    console.error('[login] error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/logout', (req, res) => {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const sameSite = isHttps ? 'none' : 'lax';
  res.clearCookie('sc_token', { httpOnly: true, sameSite, secure: isHttps, path: '/' });
  res.clearCookie('sc_token', { path: '/' });
  res.json({ success: true });
});

app.get("/api/demo-credentials", requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  try {
    const { data, error } = await supabase.from('users').select('id, name, email, role, initials, title, phone');
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/admins", requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  try {
    const all = await listAdminsAndVendors();
    res.json(all.filter((u) => u.role === 'admin'));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/vendors", requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  try {
    const all = await listAdminsAndVendors();
    res.json(all.filter((u) => u.role === 'vendor'));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/returns", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('returns')
      .select('*')
      .order('created_at', { ascending: false });
    if (!error && Array.isArray(data)) {
      return res.json(data);
    }
  } catch (_) {}

  // Graceful fallback synthesized from cart_dispatches + dispatch_items if `returns` table isn't migrated yet
  try {
    const { data: dispatches } = await supabase
      .from('cart_dispatches')
      .select('*, dispatch_items(*)')
      .in('status', ['returned', 'reconciled'])
      .order('created_at', { ascending: false });
    const rows = [];
    for (const d of dispatches || []) {
      for (const it of d.dispatch_items || []) {
        const qtyRet = Number(it.quantity_returned || 0);
        if (qtyRet > 0) {
          rows.push({
            id: `${d.id}-${it.id}`,
            dispatch_id: d.id,
            cart_id: d.cart_id,
            cart_name: d.cart_name || `Cart #${d.cart_id}`,
            vendor_id: d.vendor_id,
            vendor_name: d.vendor_name || 'Vendor',
            inventory_id: it.inventory_id,
            item_name: it.item_name,
            quantity_returned: qtyRet,
            quantity_wastage: Number(it.quantity_wastage || 0),
            destination: d.leftover_destination || 'Commissary FIFO Storage',
            return_date: d.dispatch_date,
            notes: d.notes || '',
            created_at: d.return_time || d.created_at,
          });
        }
      }
    }
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/users", requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  try {
    const data = await listAdminsAndVendors();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/users", requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  
  const { name, email, password, role, phone } = req.body;
  const normalizedName = String(name || '').trim();
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const normalizedRole = role || 'vendor';
  const normalizedPhone = phone === undefined ? null : String(phone || '').trim();
  if (!normalizedName || !normalizedEmail || !password) return res.status(400).json({ error: 'Missing required fields' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return res.status(400).json({ error: 'Invalid email address' });
  if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (!['vendor', 'admin'].includes(normalizedRole)) return res.status(400).json({ error: 'Invalid role' });
  
  try {
    const initials = normalizedName.split(' ').filter(Boolean).map((n) => n[0]).join('').toUpperCase().slice(0, 2);
    const hashedPassword = await bcrypt.hash(password, 10);
    
    const { data, error } = await supabase
      .from('users')
      .insert({
        name: normalizedName,
        email: normalizedEmail,
        password: hashedPassword,
        role: normalizedRole,
        initials,
        title: normalizedRole === 'admin' ? 'Administrator' : 'Vendor',
        phone: normalizedPhone || null
      })
      .select('id, name, email, role, initials, title, phone')
      .single();
    
    if (error) throw error;
    await syncSeparatedAccountTable(normalizedRole, 'insert', {
      id: data.id,
      name: data.name,
      email: data.email,
      password: hashedPassword,
      initials: data.initials,
      title: data.title,
      phone: data.phone,
    });
    io.to('admin').emit('user:created', data);
    res.json(data);
  } catch (err) {
    if (err?.code === '23505' || String(err?.message || '').toLowerCase().includes('duplicate')) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/users/:id/profile', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id);
  if (req.user.id !== id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized' });
  }
  const { name, email, phone } = req.body;
  try {
    const updateFields = {};
    if (name !== undefined) {
      const normalizedName = String(name || '').trim();
      if (!normalizedName) return res.status(400).json({ error: 'Name is required' });
      // RBAC: Vendor account names are provisioned by Admin and cannot be modified by the vendor
      if (req.user.role === 'vendor' && req.user.id === id) {
        const { data: currentUserRow } = await supabase
          .from('users')
          .select('name')
          .eq('id', id)
          .single();
        if (currentUserRow && currentUserRow.name && normalizedName !== currentUserRow.name.trim()) {
          return res.status(403).json({ error: 'Vendors are not permitted to change their account name. Please contact an administrator.' });
        }
      } else {
        updateFields.name = normalizedName;
        updateFields.initials = normalizedName.split(' ').filter(Boolean).map(n => n[0]).join('').toUpperCase().slice(0, 2);
      }
    }
    if (email !== undefined) {
      const normalizedEmail = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return res.status(400).json({ error: 'Invalid email address' });

      // RBAC: Vendor login emails are fixed identifiers and cannot be altered by vendors
      if (req.user.role === 'vendor' && req.user.id === id) {
        const { data: currentUserRow } = await supabase
          .from('users')
          .select('email')
          .eq('id', id)
          .single();
        if (currentUserRow && currentUserRow.email && normalizedEmail !== currentUserRow.email.trim().toLowerCase()) {
          return res.status(403).json({ error: 'Vendors are not permitted to change their email address. Vendor login emails are fixed by the administrator.' });
        }
      } else {
        updateFields.email = normalizedEmail;
      }
    }
    if (phone !== undefined) updateFields.phone = String(phone || '').trim() || null;
    const { data, error } = await supabase
      .from('users')
      .update(updateFields)
      .eq('id', id)
      .select('id, name, email, role, initials, title, phone')
      .single();
    if (error) throw error;
    await syncSeparatedAccountTable(data.role, 'update', updateFields, id);
    if (req.user.id === id) {
      const token = jwt.sign({ id: data.id, role: data.role, name: data.name }, JWT_SECRET, { expiresIn: '8h' });
      const isProd = process.env.NODE_ENV === 'production';
      const sameSite = isProd ? 'none' : 'lax';
      res.cookie('sc_token', token, { httpOnly: true, sameSite, secure: isProd, maxAge: 8 * 3600 * 1000 });
    }
    emitToAuth('user:updated', data);
    res.json(data);
  } catch (err) {
    if (err?.code === '23505' || String(err?.message || '').toLowerCase().includes('duplicate')) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/users/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const id = parseInt(req.params.id);
  if (req.user.id === id) return res.status(400).json({ error: 'Cannot delete your own account' });

  try {
    const { data: user, error: fetchErr } = await supabase
      .from('users')
      .select('id, role')
      .eq('id', id)
      .single();
    if (fetchErr || !user) return res.status(404).json({ error: 'User not found' });
    if (user.role !== 'vendor') return res.status(400).json({ error: 'Only vendor accounts can be deleted' });

    // 1. Delete all sales records associated with this vendor
    const { error: salesDeleteErr } = await supabase
      .from('sales')
      .delete()
      .eq('user_id', id);
    if (salesDeleteErr) throw salesDeleteErr;

    // 2. Fetch and delete cart dispatches & dispatch items
    const { data: dispatches, error: dispatchFetchErr } = await supabase
      .from('cart_dispatches')
      .select('id')
      .eq('vendor_id', id);
    if (dispatchFetchErr) throw dispatchFetchErr;

    const { error: dispatchByErr } = await supabase
      .from('cart_dispatches')
      .update({ dispatched_by: null })
      .eq('dispatched_by', id);
    if (dispatchByErr) throw dispatchByErr;

    const dispatchIds = (dispatches || []).map((d) => d.id).filter(Boolean);
    if (dispatchIds.length > 0) {
      const { error: dispatchItemsErr } = await supabase
        .from('dispatch_items')
        .delete()
        .in('dispatch_id', dispatchIds);
      if (dispatchItemsErr) throw dispatchItemsErr;
    }

    const { error: dispatchErr } = await supabase
      .from('cart_dispatches')
      .delete()
      .eq('vendor_id', id);
    if (dispatchErr) throw dispatchErr;

    // 3. Delete live GPS location and location trail
    const { error: locationErr } = await supabase
      .from('locations')
      .delete()
      .eq('user_id', id);
    if (locationErr) throw locationErr;

    const { error: historyErr } = await supabase
      .from('location_history')
      .delete()
      .eq('user_id', id);
    if (historyErr) throw historyErr;

    // 4. Delete user preferences if any
    await supabase
      .from('user_preferences')
      .delete()
      .eq('user_id', id);

    // 5. Delete the user account
    const { error: deleteErr } = await supabase
      .from('users')
      .delete()
      .eq('id', id);
    if (deleteErr) throw deleteErr;

    io.emit('user:deleted', { id });
    io.emit('location:deleted', { userId: id });

    res.json({ success: true, message: 'Vendor and associated sales deleted successfully' });
  } catch (err) {
    console.error('[users] delete error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/users/:id/password', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id);
  if (req.user.id !== id) return res.status(403).json({ error: 'Not authorized' });
  
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Current and new password required' });
  
  try {
    const { data: user, error: fetchErr } = await supabase
      .from('users')
      .select('password')
      .eq('id', id)
      .single();
    if (fetchErr || !user) return res.status(404).json({ error: 'User not found' });
    
    const stored = user.password || "";
    let ok = false;
    if (stored.startsWith('$2a$') || stored.startsWith('$2b$')) {
      ok = bcrypt.compareSync(currentPassword, stored);
    } else {
      ok = stored === currentPassword;
    }
    if (!ok) return res.status(401).json({ error: 'Current password is incorrect' });

    const hashedNewPassword = await bcrypt.hash(newPassword, 10);
    const { error: updateErr } = await supabase
      .from('users')
      .update({ password: hashedNewPassword })
      .eq('id', id);
    if (updateErr) throw updateErr;
    
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Vendor forgot password request (public endpoint)
app.post('/api/password-reset-request', async (req, res) => {
  const { email } = req.body;
  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Email is required' });
  }

  try {
    const cleanEmail = email.trim().toLowerCase();
    const { data: user, error } = await supabase
      .from('users')
      .select('id, name, email, role, phone')
      .eq('email', cleanEmail)
      .single();

    if (error || !user) {
      return res.status(404).json({ error: 'No account found with this email address.' });
    }

    if (user.role !== 'vendor') {
      return res.status(400).json({ error: 'Only cart vendor accounts can request password resets from administrator.' });
    }

    const reqItem = {
      id: `pwd-req-${user.id}`,
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      phone: user.phone || '',
      requestedAt: new Date().toISOString(),
      status: 'pending',
    };

    passwordResetRequests.set(user.id, reqItem);

    // Emit real-time notification to all connected admins
    io.emit('password_reset_request', reqItem);

    console.log(`[password-reset] Request created for ${user.name} (${user.email})`);
    res.json({
      success: true,
      userName: user.name,
      message: `Password reset request submitted for ${user.name}. The administrator has been notified.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get pending password reset requests (Admin only)
app.get('/api/password-reset-requests', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const list = Array.from(passwordResetRequests.values()).filter(r => r.status === 'pending');
  res.json(list);
});

// Admin reset vendor password (Admin only)
app.put('/api/users/:id/admin-reset-password', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const id = parseInt(req.params.id);
  const { newPassword } = req.body;

  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters' });
  }

  try {
    const { data: user, error: fetchErr } = await supabase
      .from('users')
      .select('id, name, email, role')
      .eq('id', id)
      .single();

    if (fetchErr || !user) return res.status(404).json({ error: 'User not found' });

    const hashed = await bcrypt.hash(newPassword, 10);
    const { error: updateErr } = await supabase
      .from('users')
      .update({ password: hashed })
      .eq('id', id);

    if (updateErr) throw updateErr;

    // Clear active password reset request
    passwordResetRequests.delete(id);
    io.emit('password_reset_resolved', { userId: id });

    console.log(`[admin-reset-password] Admin ${req.user.name} updated password for user ${user.name} (${user.email})`);
    res.json({
      success: true,
      message: `Password for ${user.name} successfully updated.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Business settings (admin only)
app.get('/api/business-settings', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('*')
      .eq('id', 1)
      .single();
    if (error && error.code !== 'PGRST116') throw error; // no rows
    res.json(data || null);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/business-settings', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { name, address, dailyTarget } = req.body || {};
  if (!name || !address) {
    return res.status(400).json({ error: 'Missing or invalid fields' });
  }
  const targetNum = Number.isFinite(Number(dailyTarget)) ? Number(dailyTarget) : 0;

  try {
    const { data, error } = await supabase
      .from('business_settings')
      .upsert({
        id: 1,
        name,
        address,
        daily_target: targetNum,
        updated_at: new Date().toISOString(),
      })
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Promotional Bundle & Pricing Settings
let promoSettingsCache = {
  enabled: true,
  bundleQty: 3,
  bundlePrice: 20,
  promoName: "3 for ₱20 Promo",
  eligibleCategory: "siomai",
  updatedAt: new Date().toISOString()
};

// GET promo settings (available to all authenticated users: admin and vendor)
app.get('/api/promo-settings', requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('promo_settings')
      .eq('id', 1)
      .single();
    if (!error && data?.promo_settings) {
      promoSettingsCache = { ...promoSettingsCache, ...data.promo_settings };
    }
  } catch (_) {
    // Graceful fallback to cached/default promo settings if column not yet migrated
  }
  res.json(promoSettingsCache);
});

// PUT promo settings (admin only)
app.put('/api/promo-settings', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { enabled, bundleQty, bundlePrice, promoName, eligibleCategory } = req.body || {};
  
  const parsedQty = Number(bundleQty);
  const parsedPrice = Number(bundlePrice);

  if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
    return res.status(400).json({ error: 'Bundle quantity must be a positive number (minimum 1 piece).' });
  }
  if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
    return res.status(400).json({ error: 'Bundle price must be a valid non-negative number.' });
  }

  const updatedSettings = {
    enabled: typeof enabled === 'boolean' ? enabled : true,
    bundleQty: parsedQty,
    bundlePrice: parsedPrice,
    promoName: typeof promoName === 'string' && promoName.trim() ? promoName.trim() : `${parsedQty} for ₱${parsedPrice} Promo`,
    eligibleCategory: typeof eligibleCategory === 'string' && eligibleCategory.trim() ? eligibleCategory.trim().toLowerCase() : 'siomai',
    updatedAt: new Date().toISOString()
  };

  promoSettingsCache = updatedSettings;

  try {
    await supabase
      .from('business_settings')
      .update({
        promo_settings: updatedSettings,
        updated_at: new Date().toISOString()
      })
      .eq('id', 1);
  } catch (_) {
    // Graceful in-memory preservation
  }

  // Real-time broadcast to all connected POS cart terminals
  io.emit('promo_settings_updated', updatedSettings);

  console.log(`[promo-settings] Admin ${req.user.name} updated promo rules:`, updatedSettings);
  res.json({
    success: true,
    settings: updatedSettings
  });
});

// --- Commissary Kitchen Production Batches Management ---
let productionBatchesCache = [
  {
    id: "batch-demo-1",
    batchNumber: "BATCH-20261006-001",
    productId: 1,
    productName: "Pork Siomai",
    category: "siomai",
    quantity: 600,
    unit: "pcs",
    producedDate: "2026-10-06",
    producedTime: "05:00",
    shelfLifeDays: 14,
    expiryDate: "2026-10-20",
    storageLocation: "Freezer 1 (Main Commissary)",
    status: "Stored (Good)",
    preparedBy: "Alexander",
    notes: "Morning commissary dimsum steam run. High-density vacuum sealed.",
    createdAt: "2026-10-06T05:00:00.000Z"
  },
  {
    id: "batch-demo-2",
    batchNumber: "BATCH-20261006-002",
    productId: 2,
    productName: "Beef Siomai",
    category: "siomai",
    quantity: 400,
    unit: "pcs",
    producedDate: "2026-10-06",
    producedTime: "06:15",
    shelfLifeDays: 14,
    expiryDate: "2026-10-20",
    storageLocation: "Freezer 1 (Main Commissary)",
    status: "Stored (Good)",
    preparedBy: "Alexander",
    notes: "Prime beef commissary batch for downtown carts.",
    createdAt: "2026-10-06T06:15:00.000Z"
  },
  {
    id: "batch-demo-3",
    batchNumber: "BATCH-20261005-001",
    productId: 3,
    productName: "Shrimp Siomai",
    category: "siomai",
    quantity: 300,
    unit: "pcs",
    producedDate: "2026-10-05",
    producedTime: "06:00",
    shelfLifeDays: 10,
    expiryDate: "2026-10-15",
    storageLocation: "Freezer 2 (Buffer Storage)",
    status: "Stored (Good)",
    preparedBy: "Alexander",
    notes: "Shrimp blend buffer stock reserved for weekend demand.",
    createdAt: "2026-10-05T06:00:00.000Z"
  },
  {
    id: "batch-demo-4",
    batchNumber: "BATCH-20260925-001",
    productId: 1,
    productName: "Pork Siomai",
    category: "siomai",
    quantity: 60,
    unit: "pcs",
    producedDate: "2026-09-25",
    producedTime: "05:00",
    shelfLifeDays: 14,
    expiryDate: "2026-10-09",
    storageLocation: "Chiller 1 (Active Prep Holding)",
    status: "Near Expiry",
    preparedBy: "Alexander",
    notes: "Thawed prep for immediate cart dispatch. Dispatch priority #1.",
    createdAt: "2026-09-25T05:00:00.000Z"
  }
];

function generateSequentialBatchCode(dateStr) {
  const d = dateStr ? new Date(dateStr) : new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const dateKey = `${yyyy}${mm}${dd}`;
  const prefix = `BATCH-${dateKey}-`;
  
  const sameDayBatches = productionBatchesCache.filter(b => b.batchNumber && b.batchNumber.startsWith(prefix));
  let maxSeq = 0;
  for (const b of sameDayBatches) {
    const parts = b.batchNumber.split('-');
    const seq = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(seq) && seq > maxSeq) {
      maxSeq = seq;
    }
  }
  const nextSeq = String(maxSeq + 1).padStart(3, '0');
  return `${prefix}${nextSeq}`;
}

function calculateBatchExpiry(producedDateStr, shelfLifeDays) {
  const d = new Date(producedDateStr);
  const numDays = Number(shelfLifeDays);
  d.setDate(d.getDate() + (Number.isFinite(numDays) && numDays >= 0 ? numDays : 14));
  return d.toISOString().split('T')[0];
}

function computeBatchStatus(expiryDateStr, shelfLifeDays, producedDateStr) {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (expiryDateStr < todayStr) return "Expired";

  const shelf = Number.isFinite(Number(shelfLifeDays)) && Number(shelfLifeDays) >= 0 ? Number(shelfLifeDays) : 14;

  // Freshly produced batches on the same day or future date with >= 1 day shelf life are fresh
  if (producedDateStr && producedDateStr >= todayStr && shelf >= 1) {
    return "Stored (Good)";
  }

  const expParts = String(expiryDateStr).split('-').map(Number);
  let diffDays = 0;
  if (expParts.length === 3 && !isNaN(expParts[0]) && !isNaN(expParts[1]) && !isNaN(expParts[2])) {
    const expMidnight = new Date(expParts[0], expParts[1] - 1, expParts[2]).getTime();
    const nowMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    diffDays = Math.round((expMidnight - nowMidnight) / (1000 * 60 * 60 * 24));
  } else {
    diffDays = Math.ceil((new Date(expiryDateStr).getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  }

  if (diffDays < 0) return "Expired";

  // Batches that still have 60% or more of total shelf life remaining are considered fresh
  if (shelf > 0 && diffDays >= shelf * 0.6) {
    return "Stored (Good)";
  }

  let threshold = 3;
  if (shelf <= 1) threshold = 0;
  else if (shelf <= 3) threshold = 1;
  else if (shelf <= 5) threshold = 1;
  else if (shelf <= 7) threshold = 2;
  else if (shelf <= 14) threshold = 3;
  else threshold = Math.min(5, Math.max(3, Math.round(shelf * 0.2)));

  if (diffDays <= threshold) return "Near Expiry";
  return "Stored (Good)";
}

// GET all commissary production batches
app.get('/api/production-batches', requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('production_batches')
      .select('*')
      .order('created_at', { ascending: false });
    if (!error && Array.isArray(data) && data.length > 0) {
      // Map remote rows if table exists
      const mapped = data.map(r => ({
        id: String(r.id),
        batchNumber: r.batch_number,
        productId: r.product_id,
        productName: r.product_name,
        category: r.category || 'siomai',
        quantity: Number(r.quantity) || 0,
        unit: r.unit || 'pcs',
        producedDate: r.produced_date,
        producedTime: r.produced_time || '05:00',
        shelfLifeDays: (r.shelf_life_days !== null && r.shelf_life_days !== undefined && !isNaN(Number(r.shelf_life_days))) ? Number(r.shelf_life_days) : 14,
        expiryDate: r.expiry_date,
        storageLocation: r.storage_location,
        status: r.status || computeBatchStatus(r.expiry_date, r.shelf_life_days, r.produced_date),
        preparedBy: r.prepared_by || 'Alexander',
        notes: r.notes || '',
        createdAt: r.created_at
      }));
      // Merge unique with in-memory cache
      const mapById = new Map();
      productionBatchesCache.forEach(b => mapById.set(b.batchNumber, b));
      mapped.forEach(b => mapById.set(b.batchNumber, b));
      productionBatchesCache = Array.from(mapById.values());
    }
  } catch (_) {
    // Graceful fallback to cache
  }

  // Update dynamic freshness status & auto-segregate expired batches into Quarantine / Spoilage Bin
  const autoQuarantined = [];
  const refreshed = productionBatchesCache.map(b => {
    if (b.status === "Dispatched") {
      return b;
    }
    if (b.storageLocation === "Quarantine / Spoilage Bin" || b.status === "Condemned") {
      return b;
    }
    const nextStatus = computeBatchStatus(b.expiryDate, b.shelfLifeDays, b.producedDate);
    if (nextStatus === "Expired") {
      const moved = {
        ...b,
        storageLocation: "Quarantine / Spoilage Bin",
        status: "Expired",
      };
      autoQuarantined.push(moved);
      return moved;
    }
    return {
      ...b,
      status: nextStatus,
    };
  });
  productionBatchesCache = refreshed;

  // Persist any newly auto-quarantined batches to Supabase in the background
  if (autoQuarantined.length > 0) {
    Promise.allSettled(
      autoQuarantined.map((b) =>
        supabase
          .from('production_batches')
          .update({
            storage_location: "Quarantine / Spoilage Bin",
            status: "Expired",
          })
          .eq('batch_number', b.batchNumber)
      )
    ).catch(() => {});
  }

  res.json(refreshed);
});

// POST new commissary production batch
app.post('/api/production-batches', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const {
    productId,
    productName,
    category,
    quantity,
    unit,
    producedDate,
    producedTime,
    shelfLifeDays,
    storageLocation,
    notes,
    autoSyncInventory = true
  } = req.body || {};

  const cleanQty = Number(quantity);
  if (!Number.isFinite(cleanQty) || cleanQty <= 0) {
    return res.status(400).json({ error: 'Production quantity must be greater than zero.' });
  }

  const cleanProdDate = producedDate || new Date().toISOString().split('T')[0];
  const cleanProdTime = producedTime || new Date().toTimeString().slice(0, 5);
  const cleanShelfLife = Number.isFinite(Number(shelfLifeDays)) && Number(shelfLifeDays) >= 0 ? Number(shelfLifeDays) : 14;
  const cleanBatchNumber = generateSequentialBatchCode(cleanProdDate);
  const cleanExpiry = calculateBatchExpiry(cleanProdDate, cleanShelfLife);
  const cleanLocation = storageLocation || "Freezer 1 (Main Commissary)";
  const cleanStatus =
    cleanLocation === "Quarantine / Spoilage Bin"
      ? "Condemned"
      : computeBatchStatus(cleanExpiry, cleanShelfLife, cleanProdDate);

  const newBatch = {
    id: `batch-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    batchNumber: cleanBatchNumber,
    productId: productId ? Number(productId) : null,
    productName: productName || 'Pork Siomai',
    category: category || 'siomai',
    quantity: cleanQty,
    unit: unit || 'pcs',
    producedDate: cleanProdDate,
    producedTime: cleanProdTime,
    shelfLifeDays: cleanShelfLife,
    expiryDate: cleanExpiry,
    storageLocation: cleanLocation,
    status: cleanStatus,
    preparedBy: req.user.name || 'Alexander',
    notes: notes || '',
    createdAt: new Date().toISOString()
  };

  productionBatchesCache.unshift(newBatch);

  // Auto-sync commissary stock to inventory if requested
  if (autoSyncInventory && productId) {
    try {
      const { data: currentInv } = await supabase
        .from('inventory')
        .select('*')
        .eq('id', productId)
        .single();

      if (currentInv) {
        const nextStock = (Number(currentInv.current_stock) || 0) + cleanQty;
        await supabase
          .from('inventory')
          .update({
            current_stock: nextStock,
            manufacturing_date: cleanProdDate,
            expiration_date: cleanExpiry
          })
          .eq('id', productId);

        io.emit('inventory:updated', {
          ...currentInv,
          id: productId,
          current_stock: nextStock,
          currentStock: nextStock,
          manufacturing_date: cleanProdDate,
          manufacturingDate: cleanProdDate,
          expiration_date: cleanExpiry,
          expirationDate: cleanExpiry
        });
      }
    } catch (invErr) {
      console.warn('[production-batches] Inventory auto-sync non-fatal:', invErr.message);
    }
  }

  // Attempt database persistence
  try {
    await supabase.from('production_batches').insert({
      id: newBatch.id,
      batch_number: newBatch.batchNumber,
      product_id: newBatch.productId,
      product_name: newBatch.productName,
      category: newBatch.category,
      quantity: newBatch.quantity,
      unit: newBatch.unit,
      produced_date: newBatch.producedDate,
      produced_time: newBatch.producedTime,
      shelf_life_days: newBatch.shelfLifeDays,
      expiry_date: newBatch.expiryDate,
      storage_location: newBatch.storageLocation,
      status: newBatch.status,
      prepared_by: newBatch.preparedBy,
      notes: newBatch.notes,
      created_at: newBatch.createdAt
    });
  } catch (_) {
    // Graceful in-memory preservation
  }

  // Real-time broadcast to connected clients
  io.emit('production_batch_created', newBatch);
  console.log(`[production] Admin ${req.user.name} logged new batch ${newBatch.batchNumber} (${cleanQty} ${newBatch.unit} of ${newBatch.productName})`);

  res.status(201).json({
    success: true,
    batch: newBatch
  });
});

// PUT update production batch storage location, status, or disposition
app.put('/api/production-batches/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { id } = req.params;
  const { storageLocation, status, notes } = req.body || {};

  const idx = productionBatchesCache.findIndex(b => b.id === id || b.batchNumber === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Production batch not found' });
  }

  const existing = productionBatchesCache[idx];
  const updated = {
    ...existing,
    storageLocation: storageLocation || existing.storageLocation,
    status: status || existing.status,
    notes: notes !== undefined ? notes : existing.notes,
    updatedAt: new Date().toISOString()
  };

  // If moved to Spoilage / Quarantine, adjust status automatically & deduct from master inventory
  const movingIntoQuarantine =
    existing.storageLocation !== "Quarantine / Spoilage Bin" &&
    updated.storageLocation === "Quarantine / Spoilage Bin";

  if (updated.storageLocation === "Quarantine / Spoilage Bin") {
    updated.status = "Condemned";
  } else if (existing.storageLocation === "Quarantine / Spoilage Bin" && updated.storageLocation !== "Quarantine / Spoilage Bin") {
    updated.status = computeBatchStatus(updated.expiryDate, updated.shelfLifeDays, updated.producedDate);
  }

  productionBatchesCache[idx] = updated;

  // Reconcile master inventory when a batch is newly moved into Quarantine / Spoilage Bin
  if (movingIntoQuarantine && updated.quantity > 0) {
    try {
      const invQuery = updated.productId
        ? supabase.from('inventory').select('*').eq('id', Number(updated.productId)).maybeSingle()
        : supabase.from('inventory').select('*').ilike('name', updated.productName).maybeSingle();
      const { data: invItem } = await invQuery;
      if (invItem) {
        const nextStock = Math.max(0, Number(invItem.current_stock || 0) - Number(updated.quantity || 0));
        const { data: updatedInv } = await supabase
          .from('inventory')
          .update({ current_stock: nextStock })
          .eq('id', invItem.id)
          .select()
          .single();
        if (updatedInv) {
          io.emit('inventory:updated', updatedInv);
        }
      }
    } catch (invErr) {
      console.warn('[production-batches] Quarantine inventory deduction non-fatal:', invErr.message);
    }
  }

  try {
    await supabase
      .from('production_batches')
      .update({
        storage_location: updated.storageLocation,
        status: updated.status,
        notes: updated.notes
      })
      .eq('id', id);
  } catch (_) {
    // Graceful in-memory update
  }

  io.emit('production_batch_updated', updated);
  console.log(`[production] Updated batch ${updated.batchNumber} location -> ${updated.storageLocation}, status -> ${updated.status}`);

  res.json({ success: true, batch: updated });
});

// DELETE production batch
app.delete('/api/production-batches/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { id } = req.params;

  productionBatchesCache = productionBatchesCache.filter(b => b.id !== id && b.batchNumber !== id);

  try {
    await supabase.from('production_batches').delete().eq('id', id);
  } catch (_) {}

  io.emit('production_batch_deleted', { id });
  res.json({ success: true, id });
});


// Notification preferences (per user)
app.get('/api/notification-preferences', requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('user_preferences')
      .select('notification_prefs')
      .eq('user_id', req.user.id)
      .single();
    if (error && error.code !== 'PGRST116') throw error;
    res.json(data?.notification_prefs || {});
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/notification-preferences', requireAuth, async (req, res) => {
  const allowedKeys = ['lowStock', 'dailySummary', 'salesTarget', 'expenseReminder', 'weeklyReport', 'soundEnabled'];
  const prefs = req.body || {};
  const filtered = allowedKeys.reduce((acc, key) => {
    if (typeof prefs[key] === 'boolean') acc[key] = prefs[key];
    return acc;
  }, {});

  try {
    const { data, error } = await supabase
      .from('user_preferences')
      .upsert({
        user_id: req.user.id,
        notification_prefs: filtered,
        updated_at: new Date().toISOString(),
      })
      .select('notification_prefs')
      .single();
    if (error) throw error;
    res.json(data?.notification_prefs || {});
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const DEFAULT_EXPENSE_CATEGORIES = [
  "Ingredients",
  "LPG & Fuel",
  "Transportation",
  "Ice & Utilities",
  "Packaging",
  "Space / Rent",
  "Salaries",
  "Damaged / Dropped Goods",
  "Other",
];

// Global Shared Expense Categories (Synced across Admin & Cart Vendors)
app.get('/api/expense-categories', requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('user_preferences')
      .select('notification_prefs')
      .eq('user_id', 1)
      .single();

    if (error && error.code !== 'PGRST116') {
      console.warn('[ExpenseCategories] Read warning:', error.message);
    }

    const categories = data?.notification_prefs?.expense_categories;
    if (Array.isArray(categories) && categories.length > 0) {
      return res.json(categories);
    }
    return res.json(DEFAULT_EXPENSE_CATEGORIES);
  } catch (err) {
    return res.json(DEFAULT_EXPENSE_CATEGORIES);
  }
});

app.put('/api/expense-categories', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Only administrators can update shared expense categories' });
  }

  const { categories } = req.body;
  if (!Array.isArray(categories) || categories.length === 0) {
    return res.status(400).json({ error: 'Categories must be a non-empty array of strings' });
  }

  const cleaned = Array.from(
    new Set(
      categories
        .filter((c) => typeof c === 'string' && c.trim().length > 0)
        .map((c) => c.trim())
    )
  );

  try {
    const { data: existing } = await supabase
      .from('user_preferences')
      .select('notification_prefs')
      .eq('user_id', 1)
      .single();

    const mergedPrefs = {
      ...(existing?.notification_prefs || {}),
      expense_categories: cleaned,
    };

    const { error: upsertError } = await supabase
      .from('user_preferences')
      .upsert({
        user_id: 1,
        notification_prefs: mergedPrefs,
        updated_at: new Date().toISOString(),
      });

    if (upsertError) throw upsertError;

    // Real-time broadcast to all connected devices (Admin & Vendors)
    io.emit('expense-categories:updated', cleaned);
    res.json({ success: true, categories: cleaned });
  } catch (err) {
    console.error('[ExpenseCategories] Write error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/locations", requireAuth, async (req, res) => {
  try {
    let query = supabase
      .from('locations')
      .select(`
        id, user_id, lat, lng, location, coordinates, sales, status, quadrant_key, updated_at,
        vendor:users!locations_user_id_fkey(id, name, email)
      `);
    if (req.user.role !== 'admin') {
      query = query.eq('user_id', req.user.id);
    }
    const { data, error } = await query;
    if (error) throw error;
    const mapped = (data || []).map(row => ({
      id: row.id,
      userId: row.user_id,
      lat: row.lat,
      lng: row.lng,
      location: row.location,
      coordinates: row.coordinates,
      sales: row.sales,
      status: row.status,
      quadrantKey: row.quadrant_key,
      updatedAt: row.updated_at,
      vendorName: row.vendor?.name || null,
      vendorEmail: row.vendor?.email || null,
    }));
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/locations", requireAuth, async (req, res) => {
  const { userId: bodyUserId, lat, lng, location, coordinates, sales, status } = req.body;
  const userId = req.user.role === 'admin' ? bodyUserId || req.user.id : req.user.id;
  if (!userId) return res.status(400).json({ error: "Missing userId" });
  
  console.log('[locations] POST request:', { userId, lat, lng, location, status });
  
  const now = new Date().toISOString();
  
  try {
    const { data: existingRows } = await supabase
      .from('locations')
      .select('id, sales')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(1);
    const existing = existingRows?.[0] || null;
    
    let result;
    const quadrant_key = getQuadrantKey(lat, lng);
    const hasSalesValue = sales !== undefined && sales !== null && sales !== '';
    const normalizedSales = hasSalesValue ? Number(sales || 0) : Number(existing?.sales || 0);
    
    if (existing) {
      console.log('[locations] Updating existing location for user:', userId, 'status:', status);
      const { data, error } = await supabase
        .from('locations')
        .update({
          lat, lng, location, coordinates,
          sales: Number.isFinite(normalizedSales) ? normalizedSales : 0,
          status: status || 'active',
          quadrant_key,
          updated_at: now
        })
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      result = data;
    } else {
      console.log('[locations] Creating new location for user:', userId, 'status:', status);
      const { data, error } = await supabase
        .from('locations')
        .insert({
          user_id: userId,
          lat, lng, location, coordinates,
          sales: Number.isFinite(normalizedSales) ? normalizedSales : 0,
          status: status || 'active',
          quadrant_key,
          updated_at: now
        })
        .select()
        .single();
      if (error) throw error;
      result = data;
    }
    
    await supabase.from('location_history').insert({
      user_id: userId,
      lat, lng, location, coordinates,
      sales: hasSalesValue && Number.isFinite(normalizedSales) ? normalizedSales : 0,
      status: status || 'active',
      quadrant_key,
      created_at: now
    });

    const { data: vendor } = await supabase
      .from('users')
      .select('name, email')
      .eq('id', userId)
      .maybeSingle();
    
    const mapped = {
      id: result.id,
      userId: result.user_id,
      lat: result.lat,
      lng: result.lng,
      location: result.location,
      coordinates: result.coordinates,
      sales: result.sales,
      status: result.status,
      quadrantKey: result.quadrant_key,
      updatedAt: result.updated_at,
      vendorName: vendor?.name || null,
      vendorEmail: vendor?.email || null,
    };
    
    console.log('[locations] Response:', { id: mapped.id, userId: mapped.userId, status: mapped.status });
    
    emitToUserAndAdmin(userId, "location:update", mapped);
    res.json(mapped);
  } catch (err) {
    console.error('[locations] error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/location-history', requireAuth, async (req, res) => {
  try {
    let query = supabase
      .from('location_history')
      .select('id, user_id, lat, lng, location, coordinates, sales, status, quadrant_key, created_at')
      .not('lat', 'is', null)
      .not('lng', 'is', null)
      .order('created_at', { ascending: true })
      .limit(1000);

    const vendorId = req.query?.vendorId ? Number(req.query.vendorId) : null;
    const cartId = req.query?.cartId ? Number(req.query.cartId) : null;

    if (req.user.role !== 'admin') {
      query = query.eq('user_id', req.user.id);
    } else if (vendorId) {
      query = query.eq('user_id', vendorId);
    } else if (cartId) {
      const { data: dispatch } = await supabase
        .from('cart_dispatches')
        .select('vendor_id')
        .eq('cart_id', cartId)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (dispatch?.vendor_id) {
        query = query.eq('user_id', dispatch.vendor_id);
      }
    }

    const { data, error } = await query;
    if (error) throw error;

    const mapped = (data || []).map(h => ({
      id: h.id,
      userId: h.user_id,
      lat: Number(h.lat),
      lng: Number(h.lng),
      location: h.location,
      coordinates: h.coordinates,
      sales: Number(h.sales || 0),
      status: h.status,
      quadrantKey: h.quadrant_key,
      createdAt: h.created_at,
      date: h.created_at,
    }));
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/location-revenue', requireAuth, async (req, res) => {
  try {
    const vendorId = Number(req.query?.vendorId);
    let query = supabase
      .from('location_history')
      .select('user_id, location, sales')
      .gt('sales', 0);

    if (req.user.role !== 'admin') {
      query = query.eq('user_id', req.user.id);
    } else if (Number.isFinite(vendorId)) {
      query = query.eq('user_id', vendorId);
    }

    const { data, error } = await query;
    if (error) throw error;

    const grouped = {};
    for (const row of data || []) {
      const location = String(row.location || 'Unknown Location');
      grouped[location] = Number(grouped[location] || 0) + Number(row.sales || 0);
    }

    const mapped = Object.entries(grouped)
      .map(([location, revenue]) => ({ location, revenue: Number(revenue) }))
      .sort((a, b) => b.revenue - a.revenue);

    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/carts', requireAuth, async (req, res) => {
  try {
    const isAdmin = req.user.role === 'admin';

    // 1. Fetch all physical carts created in the system (from the `carts` table)
    const { data: allCarts, error: cartsErr } = await supabase
      .from('carts')
      .select('id, name, created_at')
      .order('id', { ascending: true });
    if (cartsErr) throw cartsErr;

    // 2. Fetch all active dispatches ('dispatched' means currently out on active duty with a vendor)
    const { data: activeDispatches, error: adErr } = await supabase
      .from('cart_dispatches')
      .select(`
        id,
        vendor_id,
        cart_id,
        dispatch_time,
        status,
        vendor:users!cart_dispatches_vendor_id_fkey(id, name, email)
      `)
      .eq('status', 'dispatched');
    if (adErr) throw adErr;

    // Map active dispatch by cart_id and by vendor_id
    const activeDispatchByCart = {};
    const activeDispatchByVendor = {};
    const activeVendorIds = [];
    for (const d of activeDispatches || []) {
      if (d.cart_id) {
        activeDispatchByCart[d.cart_id] = d;
      }
      if (d.vendor_id) {
        activeDispatchByVendor[d.vendor_id] = d;
        activeVendorIds.push(d.vendor_id);
      }
    }

    // 3. For Vendor role: Return ONLY their assigned dispatched cart (or empty if unassigned)
    if (!isAdmin) {
      const vendorDispatch = activeDispatchByVendor[req.user.id];
      if (!vendorDispatch || !vendorDispatch.cart_id) {
        return res.json([]);
      }

      const cartObj = (allCarts || []).find(c => c.id === vendorDispatch.cart_id);
      const cartName = cartObj?.name || `Cart ${vendorDispatch.cart_id}`;

      const { data: userLocRows } = await supabase
        .from('locations')
        .select('id, user_id, lat, lng, location, coordinates, sales, status, quadrant_key, updated_at')
        .eq('user_id', req.user.id)
        .order('updated_at', { ascending: false })
        .limit(1);
      const userLoc = userLocRows?.[0] || null;
      const formattedUserLoc = userLoc ? {
        ...userLoc,
        userId: userLoc.user_id,
        quadrantKey: userLoc.quadrant_key,
        updatedAt: userLoc.updated_at,
        updated_at: userLoc.updated_at,
      } : null;

      // Fetch user's real location history for route trail
      const { data: userHistory } = await supabase
        .from('location_history')
        .select('user_id, lat, lng, location, coordinates, quadrant_key, created_at, sales')
        .eq('user_id', req.user.id)
        .not('lat', 'is', null)
        .not('lng', 'is', null)
        .order('created_at', { ascending: true })
        .limit(500);

      const path = (userHistory || []).map(h => ({
        lat: Number(h.lat),
        lng: Number(h.lng),
        location: h.location,
        coordinates: h.coordinates,
        quadrantKey: h.quadrant_key,
        createdAt: h.created_at,
        created_at: h.created_at,
        sales: Number(h.sales || 0)
      }));

      return res.json([{
        id: vendorDispatch.cart_id,
        name: cartName,
        assignedCartId: vendorDispatch.cart_id,
        assignedCartName: cartName,
        vendorId: req.user.id,
        vendorName: req.user.name,
        email: req.user.email,
        isActiveDispatched: true,
        dispatchStatus: 'dispatched',
        activeDispatchId: vendorDispatch.id,
        activeDispatchTime: vendorDispatch.dispatch_time,
        lastLocation: formattedUserLoc,
        path: path
      }]);
    }

    // 4. For Admin role:
    // Fetch live locations for all actively dispatched vendors
    let locationByVendor = {};
    if (activeVendorIds.length > 0) {
      const { data: locs, error: locErr } = await supabase
        .from('locations')
        .select('id, user_id, lat, lng, location, coordinates, sales, status, quadrant_key, updated_at')
        .in('user_id', activeVendorIds);
      if (!locErr && locs) {
        for (const loc of locs) {
          locationByVendor[loc.user_id] = loc;
        }
      }
    }

    // Fetch location history for active vendors
    let historyByVendor = {};
    if (activeVendorIds.length > 0) {
      const { data: allHistory, error: hErr } = await supabase
        .from('location_history')
        .select('user_id, lat, lng, location, coordinates, quadrant_key, created_at, sales')
        .in('user_id', activeVendorIds)
        .not('lat', 'is', null)
        .not('lng', 'is', null)
        .order('created_at', { ascending: true })
        .limit(1000);
      if (!hErr && allHistory) {
        for (const h of allHistory) {
          if (!historyByVendor[h.user_id]) historyByVendor[h.user_id] = [];
          historyByVendor[h.user_id].push({
            lat: Number(h.lat),
            lng: Number(h.lng),
            location: h.location,
            coordinates: h.coordinates,
            quadrantKey: h.quadrant_key,
            createdAt: h.created_at,
            created_at: h.created_at,
            sales: Number(h.sales || 0)
          });
        }
      }
    }

    // 5. Construct fleet accurately mapping all physical carts in `carts` table
    const results = (allCarts || []).map(cart => {
      const dispatch = activeDispatchByCart[cart.id] || null;
      const vendor = dispatch?.vendor || null;
      const loc = vendor ? locationByVendor[vendor.id] : null;
      const path = vendor ? (historyByVendor[vendor.id] || []) : [];

      const formattedLoc = loc ? {
        ...loc,
        userId: loc.user_id,
        quadrantKey: loc.quadrant_key,
        updatedAt: loc.updated_at,
        updated_at: loc.updated_at,
      } : null;

      return {
        id: cart.id,
        name: cart.name,
        assignedCartId: cart.id,
        assignedCartName: cart.name,
        vendorId: vendor?.id || null,
        vendorName: vendor?.name || null,
        email: vendor?.email || null,
        isActiveDispatched: Boolean(dispatch),
        dispatchStatus: dispatch ? 'dispatched' : null,
        activeDispatchId: dispatch?.id || null,
        activeDispatchTime: dispatch?.dispatch_time || null,
        lastLocation: formattedLoc,
        path: path
      };
    });

    res.json(results);
  } catch (err) {
    console.error('[/api/carts] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

// In-memory / dynamic metadata store for inventory dates and active toggles
const inventoryMeta = new Map();

function getDynamicMeta(row) {
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const getOffsetDate = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().split('T')[0];
  };

  const stored = inventoryMeta.get(row.id);
  if (stored) return stored;

  const cat = String(row.category || '').toLowerCase();
  const name = String(row.name || '').toLowerCase();

  let mfg = row.manufacturing_date || null;
  let exp = row.expiration_date || null;
  let rel = row.released_date || todayStr;
  let active = row.is_active !== false;

  // Non-perishable operational expense supplies are archived from active product inventory
  if (name.includes('lpg') || name.includes('engine oil') || name.includes('cooking oil') || name.includes('gas tank')) {
    active = false;
  }

  if (!mfg && !exp) {
    if (cat === 'siomai') {
      mfg = todayStr;
      exp = getOffsetDate(5);
      rel = todayStr;
    } else if (cat === 'sauce' || cat === 'add-ons') {
      mfg = getOffsetDate(-5);
      exp = getOffsetDate(60);
      rel = getOffsetDate(-3);
    } else {
      rel = getOffsetDate(-10);
    }
  }

  const meta = {
    manufacturingDate: mfg,
    expirationDate: exp,
    releasedDate: rel,
    isActive: active,
  };
  inventoryMeta.set(row.id, meta);
  return meta;
}

app.get('/api/inventory', requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase.from('inventory').select('*').order('id', { ascending: true });
    if (error) throw error;
    const mapped = (data || []).map(row => {
      const meta = getDynamicMeta(row);
      return {
        id: row.id,
        name: row.name,
        category: row.category,
        beginningStock: row.beginning_stock,
        currentStock: row.current_stock,
        reorderLevel: row.reorder_level,
        unit: row.unit,
        price: row.price,
        manufacturingDate: meta.manufacturingDate,
        expirationDate: meta.expirationDate,
        releasedDate: meta.releasedDate,
        isActive: meta.isActive,
      };
    });
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/inventory', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { name, category, beginningStock, currentStock, reorderLevel, unit, price, manufacturingDate, expirationDate, releasedDate } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Product name is required' });
  }
  const cleanName = name.trim();
  try {
    const { data: existing, error: checkErr } = await supabase
      .from('inventory')
      .select('id, name')
      .ilike('name', cleanName)
      .limit(1);
    if (checkErr) throw checkErr;
    if (existing && existing.length > 0) {
      return res.status(400).json({ error: `An item named "${cleanName}" already exists in inventory` });
    }

    const dbPayload = {
      name: cleanName,
      category,
      beginning_stock: Number(beginningStock) || 0,
      current_stock: Number(currentStock) || 0,
      reorder_level: Number(reorderLevel) || 0,
      unit: unit || 'pcs',
      price: Number(price) || 0,
    };
    const { data, error } = await supabase
      .from('inventory')
      .insert(dbPayload)
      .select()
      .single();
    if (error) throw error;

    inventoryMeta.set(data.id, {
      manufacturingDate: manufacturingDate || null,
      expirationDate: expirationDate || null,
      releasedDate: releasedDate || new Date().toISOString().split('T')[0],
      isActive: true,
    });

    const meta = getDynamicMeta(data);
    const mapped = {
      id: data.id,
      name: data.name,
      category: data.category,
      beginningStock: data.beginning_stock,
      currentStock: data.current_stock,
      reorderLevel: data.reorder_level,
      unit: data.unit,
      price: data.price,
      manufacturingDate: meta.manufacturingDate,
      expirationDate: meta.expirationDate,
      releasedDate: meta.releasedDate,
      isActive: meta.isActive,
    };
    emitToAuth('inventory:created', mapped);
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/inventory/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const id = parseInt(req.params.id);
  const { name, category, beginningStock, currentStock, reorderLevel, unit, price, manufacturingDate, expirationDate, releasedDate } = req.body;
  
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
    return res.status(400).json({ error: 'Product name cannot be empty' });
  }

  try {
    if (name !== undefined) {
      const cleanName = name.trim();
      const { data: existing, error: checkErr } = await supabase
        .from('inventory')
        .select('id, name')
        .ilike('name', cleanName)
        .neq('id', id)
        .limit(1);
      if (checkErr) throw checkErr;
      if (existing && existing.length > 0) {
        return res.status(400).json({ error: `An item named "${cleanName}" already exists in inventory` });
      }
    }

    const updatePayload = {};
    if (name !== undefined) updatePayload.name = name.trim();
    if (category !== undefined) updatePayload.category = category;
    if (beginningStock !== undefined) updatePayload.beginning_stock = Number(beginningStock);
    if (currentStock !== undefined) updatePayload.current_stock = Number(currentStock);
    if (reorderLevel !== undefined) updatePayload.reorder_level = Number(reorderLevel);
    if (unit !== undefined) updatePayload.unit = unit;
    if (price !== undefined) updatePayload.price = Number(price);

    let data = null;
    if (Object.keys(updatePayload).length > 0) {
      const resDb = await supabase
        .from('inventory')
        .update(updatePayload)
        .eq('id', id)
        .select()
        .single();
      if (resDb.error) throw resDb.error;
      data = resDb.data;
    } else {
      const resDb = await supabase.from('inventory').select('*').eq('id', id).single();
      if (resDb.error) throw resDb.error;
      data = resDb.data;
    }

    const currentMeta = getDynamicMeta(data);
    inventoryMeta.set(id, {
      ...currentMeta,
      manufacturingDate: manufacturingDate !== undefined ? manufacturingDate : currentMeta.manufacturingDate,
      expirationDate: expirationDate !== undefined ? expirationDate : currentMeta.expirationDate,
      releasedDate: releasedDate !== undefined ? releasedDate : currentMeta.releasedDate,
    });

    const meta = getDynamicMeta(data);
    const mapped = {
      id: data.id,
      name: data.name,
      category: data.category,
      beginningStock: data.beginning_stock,
      currentStock: data.current_stock,
      reorderLevel: data.reorder_level,
      unit: data.unit,
      price: data.price,
      manufacturingDate: meta.manufacturingDate,
      expirationDate: meta.expirationDate,
      releasedDate: meta.releasedDate,
      isActive: meta.isActive,
    };
    emitToAuth('inventory:updated', mapped);
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/inventory/:id/price', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id);
  const { price } = req.body;
  if (typeof price !== 'number') return res.status(400).json({ error: 'Invalid price' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });

  try {
    const { data, error } = await supabase
      .from('inventory')
      .update({ price })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    const meta = getDynamicMeta(data);
    const mapped = {
      id: data.id,
      name: data.name,
      category: data.category,
      beginningStock: data.beginning_stock,
      currentStock: data.current_stock,
      reorderLevel: data.reorder_level,
      unit: data.unit,
      price: data.price,
      manufacturingDate: meta.manufacturingDate,
      expirationDate: meta.expirationDate,
      releasedDate: meta.releasedDate,
      isActive: meta.isActive,
    };
    emitToAuth('inventory:updated', mapped);
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/inventory/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const id = parseInt(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid inventory ID' });
  try {
    // 1. Unlink foreign key references in dispatch_items to prevent FK constraint violations
    const { error: disErr } = await supabase
      .from('dispatch_items')
      .update({ inventory_id: null })
      .eq('inventory_id', id);
    if (disErr) console.warn('[inventory] dispatch_items unlink warning:', disErr.message);

    // 2. Unlink foreign key references in sales if present
    const { error: salesErr } = await supabase
      .from('sales')
      .update({ inventory_id: null })
      .eq('inventory_id', id);
    if (salesErr) console.warn('[inventory] sales unlink warning:', salesErr.message);

    // 3. Delete the item from inventory table
    const { error } = await supabase.from('inventory').delete().eq('id', id);
    if (error) throw error;

    inventoryMeta.delete(id);
    emitToAuth('inventory:deleted', { id });
    res.json({ success: true, id });
  } catch (err) {
    console.error(`[inventory] Failed to delete item ${id}:`, err);
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/inventory/:id/toggle', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const id = parseInt(req.params.id);
  try {
    const { data, error } = await supabase.from('inventory').select('*').eq('id', id).single();
    if (error) throw error;
    const currentMeta = getDynamicMeta(data);
    const newActive = !currentMeta.isActive;
    inventoryMeta.set(id, { ...currentMeta, isActive: newActive });
    
    const meta = getDynamicMeta(data);
    const mapped = {
      id: data.id,
      name: data.name,
      category: data.category,
      beginningStock: data.beginning_stock,
      currentStock: data.current_stock,
      reorderLevel: data.reorder_level,
      unit: data.unit,
      price: data.price,
      manufacturingDate: meta.manufacturingDate,
      expirationDate: meta.expirationDate,
      releasedDate: meta.releasedDate,
      isActive: newActive,
    };
    emitToAuth('inventory:updated', mapped);
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/sales', requireAuth, async (req, res) => {
  try {
    let query = supabase.from('sales').select('*').order('id', { ascending: false }).limit(5000);
    if (req.user.role !== 'admin') {
      query = query.eq('user_id', req.user.id);
    }
    const { data, error } = await query;
    if (error) throw error;

    // Fetch dispatches to associate transactions with their respective carts (past or current)
    let dispatchQuery = supabase
      .from('cart_dispatches')
      .select('id, cart_id, vendor_id, dispatch_date, dispatch_time, return_time, status, cart:carts!cart_dispatches_cart_id_fkey(id, name), vendor:users!cart_dispatches_vendor_id_fkey(id, name, email)');
    if (req.user.role !== 'admin') {
      dispatchQuery = dispatchQuery.eq('vendor_id', req.user.id);
    }
    const { data: dispatches } = await dispatchQuery;

    const { data: allCartsList } = await supabase.from('carts').select('id, name');
    const cartNameById = new Map();
    for (const c of allCartsList || []) {
      cartNameById.set(c.id, c.name);
    }

    // Also fetch all users so any user_id maps to their real vendor name and email
    const { data: allUsersList } = await supabase.from('users').select('id, name, email');
    const userById = new Map();
    for (const u of allUsersList || []) {
      userById.set(u.id, u);
    }

    // Index dispatches by vendor
    const dispatchesByVendor = new Map();
    for (const d of dispatches || []) {
      if (!dispatchesByVendor.has(d.vendor_id)) {
        dispatchesByVendor.set(d.vendor_id, []);
      }
      dispatchesByVendor.get(d.vendor_id).push(d);
    }

    // Map to camelCase and attach cart awareness
    const mapped = (data || []).map(row => {
      const vendorDispatches = dispatchesByVendor.get(row.user_id) || [];
      const rowDate = (row.date || '').split('T')[0];

      // Match dispatch on the exact date of the sale, or active dispatch, or closest
      const matchedDispatch = vendorDispatches.find(d => d.dispatch_date === rowDate)
        || vendorDispatches.find(d => d.status === 'dispatched')
        || (vendorDispatches.length === 1 ? vendorDispatches[0] : null);

      const resolvedCartId = matchedDispatch?.cart_id || null;
      const resolvedCartName = matchedDispatch?.cart?.name || (resolvedCartId ? (cartNameById.get(resolvedCartId) || `Cart ${resolvedCartId}`) : null);
      const isCurrentCart = Boolean(matchedDispatch && matchedDispatch.status === 'dispatched');

      const matchedUser = userById.get(row.user_id) || null;
      const vendorName = matchedUser?.name || matchedDispatch?.vendor?.name || null;
      const vendorEmail = matchedUser?.email || matchedDispatch?.vendor?.email || null;

      return {
        id: row.id,
        date: row.date,
        product: row.product,
        quantity: row.quantity,
        unitPrice: row.unit_price,
        total: row.total,
        paymentType: row.payment_type,
        userId: row.user_id,
        vendorName,
        userName: vendorName,
        vendorEmail,
        transactionId: row.transaction_id || null,
        productCategory: row.product_category || null,
        cartId: resolvedCartId,
        cartName: resolvedCartName,
        isCurrentCart,
        lat: row.lat || null,
        lng: row.lng || null,
        coordinates: row.coordinates || null,
        location: row.location || null,
      };
    });
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sales', requireAuth, async (req, res) => {
  const { date, product, quantity, unitPrice, total, paymentType, userId, cartId, inventoryId, transactionId, productCategory, lat: bodyLat, lng: bodyLng, coordinates: bodyCoordinates } = req.body;
  try {
    const MAX_QTY = 200;
    const MAX_UNIT_PRICE = 10000;
    const MAX_TOTAL = 200000;
    const MAX_DAILY_SALES = 500;
    const GPS_MAX_AGE_MS = 15 * 60 * 1000;

    const normalizedProduct = typeof product === 'string' ? product.trim() : '';
    if (!normalizedProduct) {
      return res.status(400).json({ error: 'Invalid product' });
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QTY) {
      return res.status(400).json({ error: `Quantity must be between 1 and ${MAX_QTY}` });
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > MAX_UNIT_PRICE) {
      return res.status(400).json({ error: `Unit price must be between 0 and ${MAX_UNIT_PRICE}` });
    }
    if (!Number.isFinite(total) || total < 0 || total > MAX_TOTAL) {
      return res.status(400).json({ error: `Total must be between 0 and ${MAX_TOTAL}` });
    }

    const resolvedUserId = (req.user.role === 'admin' && userId) ? userId : req.user.id;
    const normalizedCartId = Number.isFinite(Number(cartId)) ? Number(cartId) : null;
    const normalizedInventoryId = Number.isFinite(Number(inventoryId)) ? Number(inventoryId) : null;
    const dayKey = (date || new Date().toISOString()).split('T')[0];
    const canonicalizeProduct = (value) => String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const normalizeCategory = (value) => String(value || '').trim().toLowerCase();
    const sellableCategories = new Set(['siomai', 'menu', 'product', 'add-ons', 'addons', 'add on', 'drinks', 'drink', 'beverage', 'beverages']);
    const isSellableInventoryItem = (item) => {
      const categoryKey = normalizeCategory(item?.category);
      if (sellableCategories.has(categoryKey)) return true;
      const nameKey = canonicalizeProduct(item?.name || item?.item_name);
      return nameKey.includes('siomai');
    };

    let invItem = null;
    if (normalizedInventoryId !== null) {
      const { data: byId, error: byIdErr } = await supabase
        .from('inventory')
        .select('id, name, category, current_stock, price')
        .eq('id', normalizedInventoryId)
        .maybeSingle();
      if (byIdErr) throw byIdErr;
      invItem = byId || null;
    }

    if (!invItem) {
      const { data: byName, error: byNameErr } = await supabase
        .from('inventory')
        .select('id, name, category, current_stock, price')
        .ilike('name', normalizedProduct)
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (byNameErr) throw byNameErr;
      invItem = byName || null;
    }

    if (!invItem) {
      const { data: allInv, error: allInvErr } = await supabase
        .from('inventory')
        .select('id, name, category, current_stock, price');
      if (allInvErr) throw allInvErr;
      const normalizedKey = canonicalizeProduct(normalizedProduct);
      invItem = (allInv || []).find((row) => {
        const rowKey = canonicalizeProduct(row.name);
        if (!rowKey) return false;
        return rowKey === normalizedKey
          || rowKey.includes(normalizedKey)
          || normalizedKey.includes(rowKey);
      }) || null;
    }

    if (req.user.role !== 'admin' && !invItem) {
      const { data: dispatchWithItems, error: dispatchWithItemsErr } = await supabase
        .from('cart_dispatches')
        .select('id, dispatch_items(id, inventory_id, item_name, item_category, unit_price)')
        .eq('vendor_id', resolvedUserId)
        .eq('status', 'dispatched')
        .order('dispatch_time', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (dispatchWithItemsErr) throw dispatchWithItemsErr;

      const productKey = canonicalizeProduct(normalizedProduct);
      const matchedDispatchItem = (dispatchWithItems?.dispatch_items || []).find((item) => {
        const itemKey = canonicalizeProduct(item.item_name);
        if (normalizedInventoryId && item.inventory_id === normalizedInventoryId) return true;
        if (!itemKey || !productKey) return false;
        return itemKey === productKey
          || itemKey.includes(productKey)
          || productKey.includes(itemKey);
      }) || null;

      if (matchedDispatchItem?.inventory_id) {
        const { data: invByDispatchId, error: invByDispatchIdErr } = await supabase
          .from('inventory')
          .select('id, name, category, current_stock, price')
          .eq('id', matchedDispatchItem.inventory_id)
          .maybeSingle();
        if (invByDispatchIdErr) throw invByDispatchIdErr;
        invItem = invByDispatchId || null;
      }

      if (!invItem && matchedDispatchItem) {
        invItem = {
          id: matchedDispatchItem.inventory_id || null,
          name: matchedDispatchItem.item_name || normalizedProduct,
          category: matchedDispatchItem.item_category || null,
          current_stock: null,
          price: matchedDispatchItem.unit_price ?? unitPrice,
        };
      }
    }

    const resolvedProductName = invItem?.name || normalizedProduct;

    let effectiveUnitPrice = Number(unitPrice);
    if (req.user.role !== 'admin') {
      if (!invItem) {
        return res.status(400).json({ error: 'Unknown product. Vendors can only sell listed inventory items.' });
      }
      if (!isSellableInventoryItem(invItem)) {
        return res.status(403).json({ error: 'Selected item is not allowed for vendor sales' });
      }
      const lockedPrice = Number(invItem.price || 0);
      effectiveUnitPrice = lockedPrice;
    }

    let activeDispatch = null;
    let activeDispatchItemForSale = null;
    if (req.user.role !== 'admin') {
      const { data: dispatchRow, error: dispatchErr } = await supabase
        .from('cart_dispatches')
        .select(`
          id,
          cart_id,
          cart:carts!cart_dispatches_cart_id_fkey(id, name),
          dispatch_items(id, inventory_id, item_name, quantity_out, quantity_sold, actual_revenue)
        `)
        .eq('vendor_id', resolvedUserId)
        .eq('status', 'dispatched')
        .order('dispatch_time', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (dispatchErr) throw dispatchErr;

      if (!dispatchRow?.cart_id) {
        return res.status(403).json({ error: 'Active dispatched cart is required before recording sales' });
      }

      if (normalizedCartId && Number(dispatchRow.cart_id) !== normalizedCartId) {
        return res.status(403).json({
          error: `Sale cart mismatch. Your active cart is ${dispatchRow.cart?.name || `Cart ${dispatchRow.cart_id}`}`
        });
      }

      activeDispatch = dispatchRow;
    }

    const resolvedCartId = req.user.role === 'admin'
      ? normalizedCartId
      : Number(activeDispatch?.cart_id || 0) || null;

    if (req.user.role !== 'admin') {
      const productKey = canonicalizeProduct(resolvedProductName);
      const dispatchItems = Array.isArray(activeDispatch?.dispatch_items)
        ? activeDispatch.dispatch_items
        : [];

      activeDispatchItemForSale = dispatchItems.find((item) =>
        (invItem?.id && Number(item.inventory_id) === Number(invItem.id)) ||
        (item.item_name && canonicalizeProduct(item.item_name) === productKey)
      ) || null;

      if (!activeDispatchItemForSale) {
        return res.status(403).json({ error: 'Selected product is not loaded on your active dispatch' });
      }

      const quantityOut = Number(activeDispatchItemForSale.quantity_out || 0);
      const quantitySold = Number(activeDispatchItemForSale.quantity_sold || 0);
      const remainingQty = Math.max(0, quantityOut - quantitySold);
      if (Number(quantity || 0) > remainingQty) {
        return res.status(400).json({
          error: `Insufficient dispatched stock for ${activeDispatchItemForSale.item_name}: requested ${quantity}, remaining ${remainingQty}`,
        });
      }
    }

    let { data: locRows, error: locErr } = await supabase
      .from('locations')
      .select('id, lat, lng, location, coordinates, sales, status, quadrant_key, updated_at')
      .eq('user_id', resolvedUserId)
      .order('updated_at', { ascending: false })
      .limit(1);
    if (locErr) throw locErr;
    let locRow = locRows?.[0] || null;

    const hasLivePayloadCoords = Number.isFinite(Number(bodyLat)) && Number.isFinite(Number(bodyLng));
    const effectiveLat = hasLivePayloadCoords ? Number(bodyLat) : (locRow ? Number(locRow.lat) : null);
    const effectiveLng = hasLivePayloadCoords ? Number(bodyLng) : (locRow ? Number(locRow.lng) : null);
    const effectiveCoords = bodyCoordinates || (effectiveLat && effectiveLng ? `${effectiveLat},${effectiveLng}` : locRow?.coordinates);
    const effectiveQuadrant = (effectiveLat && effectiveLng) ? getQuadrantKey(effectiveLat, effectiveLng) : locRow?.quadrant_key;

    // If live GPS coordinates were provided with the sale payload, automatically activate or update location
    if (hasLivePayloadCoords) {
      const pingNow = new Date().toISOString();
      if (locRow?.id) {
        const { data: updatedLoc } = await supabase
          .from('locations')
          .update({
            lat: effectiveLat,
            lng: effectiveLng,
            coordinates: effectiveCoords,
            quadrant_key: effectiveQuadrant,
            status: 'active',
            updated_at: pingNow,
          })
          .eq('id', locRow.id)
          .select()
          .maybeSingle();
        if (updatedLoc) locRow = updatedLoc;
      } else {
        const { data: createdLoc } = await supabase
          .from('locations')
          .insert({
            user_id: resolvedUserId,
            lat: effectiveLat,
            lng: effectiveLng,
            location: 'Live Sales Point',
            coordinates: effectiveCoords,
            sales: 0,
            status: 'active',
            quadrant_key: effectiveQuadrant,
            updated_at: pingNow,
          })
          .select()
          .maybeSingle();
        if (createdLoc) locRow = createdLoc;
      }
    }

    const hasCoords = (Boolean(locRow?.coordinates)
      && Number.isFinite(Number(locRow?.lat))
      && Number.isFinite(Number(locRow?.lng))) || hasLivePayloadCoords;
    if (req.user.role !== 'admin' && !hasCoords) {
      return res.status(400).json({ error: 'GPS must be enabled before recording sales' });
    }
    const gpsUpdatedAt = locRow?.updated_at ? new Date(locRow.updated_at).getTime() : NaN;
    // If updated_at is absent or live coordinates were supplied with the sale, skip freshness guard
    const hasFreshGps = hasLivePayloadCoords || !Number.isFinite(gpsUpdatedAt) || (Date.now() - gpsUpdatedAt) <= GPS_MAX_AGE_MS;
    if (req.user.role !== 'admin' && !hasFreshGps) {
      return res.status(400).json({ error: 'Please refresh GPS before recording sales' });
    }

    if (req.user.role !== 'admin' && locRow?.status !== 'active') {
      await supabase
        .from('locations')
        .update({ status: 'active', updated_at: new Date().toISOString() })
        .eq('id', locRow.id);
    }

    const { count, error: countErr } = await supabase
      .from('sales')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', resolvedUserId)
      .like('date', `${dayKey}%`);
    if (countErr) throw countErr;
    if ((count || 0) >= MAX_DAILY_SALES) {
      return res.status(429).json({ error: `Daily sales limit reached (${MAX_DAILY_SALES})` });
    }

    const baseSalesPayload = {
      date: date || new Date().toISOString(),
      product: resolvedProductName,
      quantity,
      unit_price: effectiveUnitPrice,
      total,
      payment_type: paymentType,
      user_id: resolvedUserId,
      transaction_id: transactionId || null,
    };

    let insertResult = await supabase
      .from('sales')
      .insert(productCategory ? { ...baseSalesPayload, product_category: productCategory } : baseSalesPayload)
      .select()
      .single();

    // Retry preserving transaction_id if product_category column does not exist
    if (insertResult.error?.message?.includes('product_category')) {
      insertResult = await supabase
        .from('sales')
        .insert(baseSalesPayload)
        .select()
        .single();
    }

    // Only drop transaction_id if the transaction_id column itself does not exist in schema
    if (insertResult.error?.message?.includes('transaction_id')) {
      const { transaction_id: _droppedTxnId, ...fallbackPayload } = baseSalesPayload;
      insertResult = await supabase
        .from('sales')
        .insert(fallbackPayload)
        .select()
        .single();
    }

    const { data, error } = insertResult;
    if (error) throw error;
    
    // Decrement inventory.
    // IMPORTANT: dispatched stock is already removed from warehouse inventory when a dispatch is created.
    // To avoid double-decrement (dispatch -> sale), skip decrementing inventory for vendor sales
    // since the sale consumes dispatched stock. Admin actions still decrement inventory directly.
    if (invItem && Number.isFinite(Number(invItem.id)) && Number.isFinite(Number(invItem.current_stock))) {
      const shouldDecrementInventory = (req.user && req.user.role === 'admin');
      if (shouldDecrementInventory) {
        const currentStockVal = Number(invItem.current_stock || 0);
        const nextStock = Math.max(0, currentStockVal - Number(quantity || 0));
        await supabase
          .from('inventory')
          .update({ current_stock: nextStock })
          .eq('id', invItem.id);
      }
    }

    // Update current location sales for this user (for revenue-by-location and live fleet mapping)
    if (locRow?.id) {
      const nextSales = Number(locRow.sales || 0) + Number(total || 0);
      const locUpdatedAt = new Date().toISOString();
      const locLat = effectiveLat || locRow.lat;
      const locLng = effectiveLng || locRow.lng;
      const locCoords = effectiveCoords || locRow.coordinates;
      const locQuad = effectiveQuadrant || locRow.quadrant_key;

      await supabase
        .from('locations')
        .update({
          lat: locLat,
          lng: locLng,
          coordinates: locCoords,
          quadrant_key: locQuad,
          sales: nextSales,
          status: 'active',
          updated_at: locUpdatedAt
        })
        .eq('id', locRow.id);

      emitToUserAndAdmin(resolvedUserId, 'location:update', {
        id: locRow.id,
        userId: resolvedUserId,
        lat: locLat,
        lng: locLng,
        location: locRow.location || 'Live Sales Point',
        coordinates: locCoords,
        sales: nextSales,
        status: 'active',
        quadrantKey: locQuad,
        updatedAt: locUpdatedAt,
      });

      const historyCreatedAt = new Date().toISOString();
      const { data: histData, error: histErr } = await supabase
        .from('location_history')
        .insert({
          user_id: resolvedUserId,
          lat: locLat,
          lng: locLng,
          location: locRow.location || 'Live Sales Point',
          coordinates: locCoords,
          sales: Number(total || 0),
          status: 'active',
          quadrant_key: locQuad,
          created_at: historyCreatedAt,
        })
        .select('id, created_at')
        .maybeSingle();
      if (histErr) {
        console.warn('[sales] location history sale log failed:', histErr.message);
      } else {
        emitToUserAndAdmin(resolvedUserId, 'location:sale', {
          id: `sale-${histData?.id || data.id}`,
          userId: resolvedUserId,
          lat: locLat,
          lng: locLng,
          location: locRow.location || 'Live Sales Point',
          coordinates: locCoords,
          sales: Number(total || 0),
          status: 'active',
          quadrantKey: locQuad,
          updatedAt: histData?.created_at || historyCreatedAt,
          recordType: 'sale',
        });
      }
    }

    // Reduce dispatch load-out quantities for vendor sales.
    if (activeDispatch?.id && activeDispatchItemForSale?.id) {
      const currentSold = Number(activeDispatchItemForSale.quantity_sold || 0);
      const nextSold = currentSold + Number(quantity || 0);
      const nextRevenue = Number(activeDispatchItemForSale.actual_revenue || 0) + Number(total || 0);
      await supabase
        .from('dispatch_items')
        .update({ quantity_sold: nextSold, actual_revenue: nextRevenue })
        .eq('dispatch_id', activeDispatch.id)
        .eq('id', activeDispatchItemForSale.id);
      try {
        // Notify vendor and admin that dispatch item was updated due to a sale
        emitToUserAndAdmin(resolvedUserId, 'dispatch:updated', {
          dispatchId: activeDispatch.id,
          itemId: activeDispatchItemForSale.id,
          quantitySold: nextSold,
          actualRevenue: nextRevenue
        });
      } catch (e) {
        console.warn('[sales] emit dispatch:updated failed', e);
      }
    }
    
    let resolvedCartName = activeDispatch?.cart?.name || null;
    if (!resolvedCartName && resolvedCartId) {
      const { data: cRow } = await supabase.from('carts').select('name').eq('id', resolvedCartId).maybeSingle();
      resolvedCartName = cRow?.name || `Cart ${resolvedCartId}`;
    }

    const { data: creatorUser } = await supabase.from('users').select('id, name, email').eq('id', resolvedUserId).maybeSingle();
    const vendorName = creatorUser?.name || req.user?.name || null;
    const vendorEmail = creatorUser?.email || req.user?.email || null;

    const mapped = {
      id: data.id, date: data.date, product: data.product,
      quantity: data.quantity, unitPrice: data.unit_price,
      total: data.total, paymentType: data.payment_type, userId: data.user_id,
      vendorName,
      userName: vendorName,
      vendorEmail,
      cartId: resolvedCartId,
      cartName: resolvedCartName,
      isCurrentCart: Boolean(activeDispatch && activeDispatch.status === 'dispatched'),
      transactionId: data.transaction_id || null,
      productCategory: data.product_category || null,
      lat: effectiveLat,
      lng: effectiveLng,
      coordinates: effectiveCoords,
      location: locRow?.location || 'Live Sales Point',
    };
    emitToUserAndAdmin(resolvedUserId, 'sales:created', mapped);

    // Emit updated inventory
    const { data: allInv } = await supabase.from('inventory').select('*');
    const mappedInv = (allInv || []).map(row => ({
      id: row.id, name: row.name, category: row.category,
      beginningStock: row.beginning_stock, currentStock: row.current_stock,
      reorderLevel: row.reorder_level, unit: row.unit, price: row.price,
      manufacturingDate: row.manufacturing_date || null,
      expirationDate: row.expiration_date || null,
      releasedDate: row.released_date || null,
      isActive: row.is_active !== false,
    }));
    emitToAuth('inventory:bulk', mappedInv);
    
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/sales/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const id = parseInt(req.params.id);
  try {
    const { error } = await supabase.from('sales').delete().eq('id', id);
    if (error) throw error;
    io.to('admin').emit('sales:deleted', { id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/expenses', requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase.from('expenses').select('*').order('id', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/expenses', requireAuth, async (req, res) => {
  const { date, category, description, amount } = req.body;
  const numAmount = Number(amount);
  if (!description || !String(description).trim() || !amount || isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: 'Valid positive amount and description are required' });
  }
  try {
    const { data, error } = await supabase
      .from('expenses')
      .insert({
        date: date || new Date().toISOString(),
        category: category || 'Other',
        description: String(description).trim(),
        amount: numAmount
      })
      .select()
      .single();
    if (error) throw error;
    io.emit('expenses:created', data);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/expenses/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const id = parseInt(req.params.id);
  try {
    const { error } = await supabase.from('expenses').delete().eq('id', id);
    if (error) throw error;
    io.emit('expenses:deleted', { id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Error logging endpoint (best-effort instrumentation from ErrorBoundary)
app.post('/api/logs', (req, res) => {
  const { error, info } = req.body;
  console.error('[ErrorBoundary] Client error:', { error, info });
  res.json({ success: true });
});

// Suppliers UI has been removed from the frontend. Keep the DB intact but disable
// the suppliers REST endpoints on the backend to avoid accidental usage.
app.use('/api/suppliers', requireAuth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  res.status(404).json({ error: 'Suppliers API is disabled by configuration' });
});

// Route proxy for road-following polylines. Accepts `coords` query param in the form
// "lng,lat;lng,lat;..." and returns routing provider's response (cached).
app.get('/api/route', requireAuth, async (req, res) => {
  try {
    const coords = String(req.query.coords || '').trim();
    if (!coords) return res.status(400).json({ error: 'coords query parameter required (lng,lat;lng,lat;...)' });
    const coordPair = '-?\\d+(?:\\.\\d+)?,-?\\d+(?:\\.\\d+)?';
    const coordPathPattern = new RegExp(`^${coordPair}(;${coordPair})*$`);
    if (!coordPathPattern.test(coords)) {
      return res.status(400).json({ error: 'Invalid coords format. Expected lng,lat;lng,lat;...' });
    }

    const cacheKey = coords;
    const cached = await getRouteCache(cacheKey);
    if (cached) return res.json(cached);

    const provider = ROUTING_PROVIDER.replace(/\/$/, '');
    const url = `${provider}/route/v1/driving/${coords}?overview=full&geometries=geojson`;
    const r = await fetch(url);
    if (!r.ok) {
      const txt = await r.text().catch(() => '');
      console.warn('[route] provider error', r.status, txt);
      return res.status(502).json({ error: 'Routing provider error' });
    }
    const json = await r.json();
    const responseData = { ok: true, routes: json.routes || [], raw: json };
    await setRouteCache(cacheKey, responseData);
    return res.json(responseData);
  } catch (err) {
    console.error('[route] error:', err);
    return res.status(500).json({ error: String(err?.message || err) });
  }
});

// =====================================================
// CART DISPATCH SYSTEM
// Tracks inventory loaded on carts when leaving bodega
// =====================================================

// Get available cart units (admin only)
app.get('/api/cart-units', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  try {
    const { data, error } = await supabase
      .from('carts')
      .select('id, name, created_at')
      .order('id', { ascending: true });
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Add new cart units (admin only)
app.post('/api/cart-units', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const count = Number(req.body?.count || 1);
  const customName = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : null;

  if (!customName && (!Number.isFinite(count) || count < 1 || count > 50)) {
    return res.status(400).json({ error: 'Count must be between 1 and 50' });
  }

  try {
    let inserts;
    if (customName) {
      inserts = [{ name: customName }];
    } else {
      const { data: existing, error: fetchErr } = await supabase
        .from('carts')
        .select('name');
      if (fetchErr) throw fetchErr;

      const maxNum = (existing || []).reduce((max, row) => {
        const match = String(row.name || '').match(/cart\s*(\d+)/i);
        if (!match) return max;
        const num = Number(match[1]);
        return Number.isFinite(num) ? Math.max(max, num) : max;
      }, 0);

      inserts = Array.from({ length: count }, (_, idx) => ({
        name: `Cart ${maxNum + idx + 1}`,
      }));
    }

    const { data, error } = await supabase
      .from('carts')
      .insert(inserts)
      .select('id, name');
    if (error) throw error;

    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete cart unit (admin only)
app.delete('/api/cart-units/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid cart id' });

  try {
    // Ensure no active dispatch is assigned to this cart
    const { data: active, error: aErr } = await supabase
      .from('cart_dispatches')
      .select('id, status')
      .eq('cart_id', id)
      .in('status', ['dispatched', 'returned'])
      .limit(1)
      .maybeSingle();
    if (aErr) throw aErr;
    if (active) {
      return res.status(409).json({
        error: 'Cart is assigned to an active dispatch and cannot be deleted.'
      });
    }

    // Null out historical references to this cart to preserve records
    const { error: uErr } = await supabase
      .from('cart_dispatches')
      .update({ cart_id: null })
      .eq('cart_id', id);
    if (uErr) throw uErr;

    // Null out or remove consumable records for this cart if any
    try {
      await supabase
        .from('cart_consumables')
        .update({ cart_id: null })
        .eq('cart_id', id);
    } catch {
      // Ignore if column/table absent
    }

    // Delete the cart
    const { error: delErr } = await supabase.from('carts').delete().eq('id', id);
    if (delErr) throw delErr;

    res.json({ success: true, id });
  } catch (err) {
    console.error('[cart-units] delete error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---- Cart Consumables (LPG / Cooking Oil replacement tracker) ----

app.get('/api/cart-consumables', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  try {
    const { data, error } = await supabase
      .from('cart_consumables')
      .select('*')
      .order('last_replaced', { ascending: false });
    if (error) throw error;
    res.json((data || []).map(r => ({
      id: r.id,
      cartId: r.cart_id,
      cartName: r.cart_name,
      itemName: r.item_name,
      lastReplaced: r.last_replaced,
      intervalDays: r.interval_days,
      notes: r.notes,
      replacedBy: r.replaced_by,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cart-consumables', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { cartId, cartName, itemName, lastReplaced, intervalDays, notes } = req.body;
  if (!lastReplaced) return res.status(400).json({ error: 'lastReplaced is required' });
  try {
    const { data, error } = await supabase
      .from('cart_consumables')
      .insert({
        cart_id: cartId || null,
        cart_name: cartName || null,
        item_name: itemName || 'LPG Tank',
        last_replaced: lastReplaced,
        interval_days: intervalDays || 105,
        notes: notes || null,
        replaced_by: req.user.name || null,
      })
      .select()
      .single();
    if (error) throw error;
    res.json({
      id: data.id, cartId: data.cart_id, cartName: data.cart_name,
      itemName: data.item_name, lastReplaced: data.last_replaced,
      intervalDays: data.interval_days, notes: data.notes, replacedBy: data.replaced_by,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/cart-consumables/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const id = parseInt(req.params.id);
  try {
    const { error } = await supabase.from('cart_consumables').delete().eq('id', id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Cart Maintenance Tracker & Real-Time Sync ----
const cartMaintenanceSet = new Set();

app.get('/api/cart-maintenance', requireAuth, (req, res) => {
  res.json({ maintenanceCartIds: Array.from(cartMaintenanceSet) });
});

app.post('/api/cart-maintenance/toggle', requireAuth, (req, res) => {
  const cartId = Number(req.body?.cartId);
  const cartName = req.body?.cartName || `Cart ${cartId}`;
  if (!Number.isFinite(cartId)) return res.status(400).json({ error: 'Valid cartId is required' });

  let inMaintenance = false;
  if (cartMaintenanceSet.has(cartId)) {
    cartMaintenanceSet.delete(cartId);
    inMaintenance = false;
  } else {
    cartMaintenanceSet.add(cartId);
    inMaintenance = true;
  }

  const payload = {
    maintenanceCartIds: Array.from(cartMaintenanceSet),
    cartId,
    cartName,
    inMaintenance,
    updatedAt: new Date().toISOString(),
    updatedBy: req.user?.name || 'Administrator',
  };

  io.emit('cart:maintenance_updated', payload);
  res.json(payload);
});

// Helpers to parse and update damage metadata in cart_dispatches.notes
function extractDamageTag(notes) {
  if (!notes) return null;
  const str = String(notes);
  const startIdx = str.toLowerCase().indexOf('[damage:');
  if (startIdx === -1) return null;
  let depth = 0;
  let endIdx = -1;
  for (let i = startIdx; i < str.length; i++) {
    if (str[i] === '[') depth++;
    else if (str[i] === ']') {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  if (endIdx === -1) {
    endIdx = str.indexOf(']', startIdx);
    if (endIdx === -1) endIdx = str.length - 1;
  }
  return {
    rawTag: str.substring(startIdx, endIdx + 1),
    content: str.substring(startIdx + '[damage:'.length, endIdx).trim(),
    startIdx,
    endIdx
  };
}

function parseDamageFromNotes(notes) {
  if (!notes) return { items: [], notes: '' };
  const tag = extractDamageTag(notes);
  if (!tag) return { items: [], notes: '' };
  try {
    const parsed = JSON.parse(tag.content);
    return {
      items: Array.isArray(parsed.items) ? parsed.items : [],
      notes: typeof parsed.notes === 'string' ? parsed.notes : ''
    };
  } catch (e) {
    if (!tag.content.startsWith('{') && !tag.content.includes('{"items":')) {
      return { items: [], notes: tag.content };
    }
    return { items: [], notes: '' };
  }
}

function updateNotesWithDamage(existingNotes, damageData) {
  const str = String(existingNotes || '');
  const tag = extractDamageTag(str);
  let current = str;
  if (tag) {
    current = (str.substring(0, tag.startIdx) + str.substring(tag.endIdx + 1)).trim();
  }
  const hasDamagedItems = Array.isArray(damageData?.items) && damageData.items.some(i => Number(i.quantityDamaged || 0) > 0);
  const cleanNote = typeof damageData?.notes === 'string' ? damageData.notes.trim() : '';
  const hasNotes = Boolean(cleanNote && !cleanNote.startsWith('{') && !/^[0-9]+$/.test(cleanNote));
  if (!hasDamagedItems && !hasNotes) return current;
  const newTag = `[Damage: ${JSON.stringify({ items: damageData?.items || [], notes: cleanNote })}]`;
  return current ? `${current} ${newTag}` : newTag;
}

// Split Shift and Leftover Redistribution Tag Parsers
function extractShiftTag(notes) {
  if (!notes) return null;
  const str = String(notes);
  const startIdx = str.toLowerCase().indexOf('[shift:');
  if (startIdx === -1) return null;
  let depth = 0;
  let endIdx = -1;
  for (let i = startIdx; i < str.length; i++) {
    if (str[i] === '[') depth++;
    else if (str[i] === ']') {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  if (endIdx === -1) return null;
  return {
    raw: str.substring(startIdx, endIdx + 1),
    content: str.substring(startIdx + 7, endIdx).trim(),
    startIdx,
    endIdx
  };
}

function parseShiftFromNotes(notes) {
  if (!notes) return "Full Day";
  const tag = extractShiftTag(notes);
  if (!tag) return "Full Day";
  return tag.content || "Full Day";
}

function extractLeftoverTag(notes) {
  if (!notes) return null;
  const str = String(notes);
  const startIdx = str.toLowerCase().indexOf('[leftover:');
  if (startIdx === -1) return null;
  let depth = 0;
  let endIdx = -1;
  for (let i = startIdx; i < str.length; i++) {
    if (str[i] === '[') depth++;
    else if (str[i] === ']') {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  if (endIdx === -1) return null;
  return {
    raw: str.substring(startIdx, endIdx + 1),
    content: str.substring(startIdx + 10, endIdx).trim(),
    startIdx,
    endIdx
  };
}

function parseLeftoverFromNotes(notes) {
  if (!notes) return null;
  const tag = extractLeftoverTag(notes);
  if (!tag) return null;
  try {
    return JSON.parse(tag.content);
  } catch (_) {
    return { destination: tag.content, notes: '' };
  }
}

// Get all dispatches (admin sees all, vendor sees own)
app.get('/api/dispatches', requireAuth, async (req, res) => {
  try {
    const { status, date, vendorId } = req.query;
    let query = supabase
      .from('cart_dispatches')
      .select(`
        *,
        cart:carts!cart_dispatches_cart_id_fkey(id, name),
        vendor:users!cart_dispatches_vendor_id_fkey(id, name, email),
        dispatcher:users!cart_dispatches_dispatched_by_fkey(id, name),
        dispatch_items(*)
      `)
      .order('dispatch_date', { ascending: false });
    
    // Filter by role
    if (req.user.role !== 'admin') {
      query = query.eq('vendor_id', req.user.id);
    } else if (vendorId) {
      query = query.eq('vendor_id', parseInt(vendorId));
    }
    
    if (status) query = query.eq('status', status);
    if (date) query = query.eq('dispatch_date', date);
    
    const { data, error } = await query;
    if (error) throw error;
    
    const mapped = (data || []).map(d => {
      const damageData = parseDamageFromNotes(d.notes);
      const damageByItemId = new Map(damageData.items.map(it => [Number(it.itemId), it]));
      return {
        id: d.id,
        cartId: d.cart?.id || d.cart_id || null,
        cartName: d.cart?.name || null,
        vendorId: d.vendor_id,
        vendorName: d.vendor?.name,
        vendorEmail: d.vendor?.email,
        dispatchDate: d.dispatch_date,
        dispatchTime: d.dispatch_time,
        returnTime: d.return_time,
        status: d.status,
        notes: d.notes,
        shift: parseShiftFromNotes(d.notes),
        leftoverData: parseLeftoverFromNotes(d.notes),
        dispatchedBy: d.dispatcher?.name,
        items: (d.dispatch_items || []).map(i => {
          const dmg = damageByItemId.get(Number(i.id));
          return {
            id: i.id,
            inventoryId: i.inventory_id,
            itemName: i.item_name,
            itemCategory: i.item_category,
            quantityOut: Number(i.quantity_out || 0),
            quantityReturned: Number(i.quantity_returned || 0),
            quantityDamaged: dmg ? Number(dmg.quantityDamaged || 0) : 0,
            damageReason: dmg ? (dmg.reason || '') : '',
            quantitySold: Number(i.quantity_sold || 0),
            unit: i.unit,
            unitPrice: i.unit_price,
            expectedRevenue: i.expected_revenue,
            actualRevenue: i.actual_revenue,
            discrepancy: i.discrepancy
          };
        }),
        createdAt: d.created_at
      };
    });
    
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get active dispatch for current vendor
app.get('/api/dispatches/today', requireAuth, async (req, res) => {
  try {
    const vendorId = req.user.role === 'admin' ? req.query.vendorId : req.user.id;
    
    const { data, error } = await supabase
      .from('cart_dispatches')
      .select(`*, cart:carts!cart_dispatches_cart_id_fkey(id, name), dispatch_items(*)`)
      .eq('vendor_id', vendorId)
      .eq('status', 'dispatched')
      .order('dispatch_time', { ascending: false })
      .limit(1)
      .maybeSingle();
    
    if (error && error.code !== 'PGRST116') throw error; // PGRST116 = no rows
    
    if (!data) return res.json(null);
    
    const damageData = parseDamageFromNotes(data.notes);
    const damageByItemId = new Map(damageData.items.map(it => [Number(it.itemId), it]));
    res.json({
      id: data.id,
      cartId: data.cart?.id || data.cart_id || null,
      cartName: data.cart?.name || null,
      vendorId: data.vendor_id,
      dispatchDate: data.dispatch_date,
      dispatchTime: data.dispatch_time,
      returnTime: data.return_time,
      status: data.status,
      notes: data.notes,
      items: (data.dispatch_items || []).map(i => {
        const dmg = damageByItemId.get(Number(i.id));
        return {
          id: i.id,
          inventoryId: i.inventory_id,
          itemName: i.item_name,
          itemCategory: i.item_category,
          quantityOut: Number(i.quantity_out || 0),
          quantityReturned: Number(i.quantity_returned || 0),
          quantityDamaged: dmg ? Number(dmg.quantityDamaged || 0) : 0,
          damageReason: dmg ? (dmg.reason || '') : '',
          quantitySold: Number(i.quantity_sold || 0),
          unit: i.unit,
          unitPrice: i.unit_price,
          expectedRevenue: i.expected_revenue
        };
      })
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create new dispatch (admin only - when cart leaves bodega)
app.post('/api/dispatches', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  
  const { vendorId, cartId, items, notes, shift, rolloverFromDispatchId } = req.body;
  if (!vendorId || !cartId || !items || !items.length) {
    return res.status(400).json({ error: 'vendorId, cartId, and items are required' });
  }

  const normalizedVendorId = Number(vendorId);
  const normalizedCartId = Number(cartId);
  if (!Number.isFinite(normalizedVendorId) || !Number.isFinite(normalizedCartId)) {
    return res.status(400).json({ error: 'vendorId and cartId must be valid numbers' });
  }

  const normalizedItems = (Array.isArray(items) ? items : [])
    .map((item) => ({
      inventoryId: Number.isFinite(Number(item?.inventoryId)) ? Number(item.inventoryId) : null,
      itemName: String(item?.itemName || '').trim(),
      itemCategory: String(item?.itemCategory || '').trim(),
      quantityOut: Number(item?.quantityOut || 0),
      unit: String(item?.unit || '').trim(),
      unitPrice: Number(item?.unitPrice || 0),
    }))
    .filter((item) => item.itemName && Number.isFinite(item.quantityOut) && item.quantityOut > 0);

  if (!normalizedItems.length) {
    return res.status(400).json({ error: 'At least one item with quantity greater than 0 is required' });
  }

  try {
    const { data: cartInUse, error: cartInUseErr } = await supabase
      .from('cart_dispatches')
      .select(`
        id,
        vendor:users!cart_dispatches_vendor_id_fkey(name),
        cart:carts!cart_dispatches_cart_id_fkey(name)
      `)
      .eq('cart_id', normalizedCartId)
      .eq('status', 'dispatched')
      .order('dispatch_time', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (cartInUseErr) throw cartInUseErr;

    if (cartInUse) {
      return res.status(409).json({
        error: `${cartInUse.cart?.name || 'Selected cart'} is already assigned to ${cartInUse.vendor?.name || 'another vendor'}`
      });
    }

    const { data: vendorActiveDispatch, error: vendorActiveErr } = await supabase
      .from('cart_dispatches')
      .select(`
        id,
        cart:carts!cart_dispatches_cart_id_fkey(name)
      `)
      .eq('vendor_id', normalizedVendorId)
      .eq('status', 'dispatched')
      .order('dispatch_time', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (vendorActiveErr) throw vendorActiveErr;

    if (vendorActiveDispatch) {
      return res.status(409).json({
        error: `This vendor already has an active dispatch on ${vendorActiveDispatch.cart?.name || 'another cart'}`
      });
    }

    const unlinkedItems = normalizedItems
      .filter((item) => !Number.isFinite(Number(item.inventoryId)))
      .map((item) => item.itemName);
    if (unlinkedItems.length > 0) {
      return res.status(400).json({
        error: `Dispatch items must be linked to inventory: ${unlinkedItems.join(', ')}`,
      });
    }

    const requestedByInventoryId = new Map();
    for (const item of normalizedItems) {
      const inventoryId = Number(item.inventoryId);
      requestedByInventoryId.set(
        inventoryId,
        Number(requestedByInventoryId.get(inventoryId) || 0) + Number(item.quantityOut)
      );
    }

    const inventoryIds = Array.from(requestedByInventoryId.keys());
    const { data: inventoryRows, error: inventoryErr } = await supabase
      .from('inventory')
      .select('id, name, current_stock')
      .in('id', inventoryIds);
    if (inventoryErr) throw inventoryErr;

    const stockById = new Map((inventoryRows || []).map((row) => [Number(row.id), row]));
    const missingInventoryIds = inventoryIds.filter((id) => !stockById.has(id));
    if (missingInventoryIds.length > 0) {
      return res.status(400).json({
        error: `Some selected inventory items no longer exist: ${missingInventoryIds.join(', ')}`,
      });
    }

    const insufficient = [];
    for (const [inventoryId, requestedQty] of requestedByInventoryId.entries()) {
      const row = stockById.get(inventoryId);
      const available = Number(row?.current_stock || 0);
      if (available < requestedQty) {
        insufficient.push(`${row?.name || `Item ${inventoryId}`}: requested ${requestedQty}, available ${available}`);
      }
    }
    if (insufficient.length > 0) {
      return res.status(400).json({
        error: `Insufficient inventory stock for dispatch: ${insufficient.join('; ')}`,
      });
    }

    // Create dispatch record with shift tag
    const formattedNotes = shift ? `[Shift: ${shift}] ${notes || ''}`.trim() : (notes || '');
    const { data: dispatch, error: dErr } = await supabase
      .from('cart_dispatches')
      .insert({
        vendor_id: normalizedVendorId,
        cart_id: normalizedCartId,
        dispatched_by: req.user.id,
        notes: formattedNotes,
        status: 'dispatched'
      })
      .select()
      .single();
    if (dErr) throw dErr;
    
    // Create dispatch items
    const itemsToInsert = normalizedItems.map(i => ({
      dispatch_id: dispatch.id,
      inventory_id: i.inventoryId || null,
      item_name: i.itemName,
      item_category: i.itemCategory,
      quantity_out: i.quantityOut,
      unit: i.unit,
      unit_price: i.unitPrice || 0,
      expected_revenue: (i.quantityOut || 0) * (i.unitPrice || 0)
    }));
    
    const { data: insertedItems, error: iErr } = await supabase
      .from('dispatch_items')
      .insert(itemsToInsert)
      .select();
    if (iErr) throw iErr;
    
    // Deduct from inventory using validated quantities.
    for (const [inventoryId, requestedQty] of requestedByInventoryId.entries()) {
      const row = stockById.get(inventoryId);
      const available = Number(row?.current_stock || 0);
      const nextStock = Math.max(0, available - Number(requestedQty));
      const { error: stockUpdateErr } = await supabase
        .from('inventory')
        .update({ current_stock: nextStock })
        .eq('id', inventoryId);
      if (stockUpdateErr) throw stockUpdateErr;
    }
    
    const { data: cartInfo } = await supabase
      .from('carts')
      .select('id, name')
      .eq('id', dispatch.cart_id)
      .single();

    const result = {
      id: dispatch.id,
      cartId: dispatch.cart_id || null,
      cartName: cartInfo?.name || null,
      vendorId: dispatch.vendor_id,
      dispatchDate: dispatch.dispatch_date,
      dispatchTime: dispatch.dispatch_time,
      status: dispatch.status,
      notes: dispatch.notes,
      items: (insertedItems || []).map((i, idx) => ({
        id: i.id,
        inventoryId: (i.inventory_id ?? (normalizedItems[idx]?.inventoryId ?? null)),
        itemName: i.item_name,
        itemCategory: i.item_category,
        quantityOut: Number(i.quantity_out || 0),
        quantityReturned: 0,
        quantitySold: 0,
        unit: i.unit,
        unitPrice: i.unit_price,
        expectedRevenue: i.expected_revenue
      }))
    };
    
    emitToUserAndAdmin(normalizedVendorId, 'dispatch:created', result);
    res.json(result);
  } catch (err) {
    console.error('[dispatch] create error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Delete dispatch (admin only - for misclicks)
app.delete('/api/dispatches/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });

  const dispatchId = parseInt(req.params.id);
  if (!Number.isFinite(dispatchId)) return res.status(400).json({ error: 'Invalid dispatch id' });

  try {
    const { data: dispatch, error: dErr } = await supabase
      .from('cart_dispatches')
      .select('*, dispatch_items(*)')
      .eq('id', dispatchId)
      .single();
    if (dErr) throw dErr;

    if (!dispatch) return res.status(404).json({ error: 'Dispatch not found' });
    if (dispatch.status !== 'dispatched') {
      return res.status(400).json({ error: 'Only dispatched carts can be deleted' });
    }

    const soldItems = (dispatch.dispatch_items || [])
      .filter((item) => Number(item.quantity_sold || 0) > 0)
      .map((item) => item.item_name)
      .filter(Boolean);
    if (soldItems.length > 0) {
      return res.status(400).json({
        error: `Cannot delete a dispatch with recorded sales. Archive or return it instead. Sold items: ${soldItems.join(', ')}`,
      });
    }

    for (const item of dispatch.dispatch_items || []) {
      if (!item.inventory_id || !item.quantity_out) continue;

      const { data: inv } = await supabase
        .from('inventory')
        .select('current_stock')
        .eq('id', item.inventory_id)
        .single();
      if (inv) {
        await supabase
          .from('inventory')
          .update({ current_stock: inv.current_stock + item.quantity_out })
          .eq('id', item.inventory_id);
      }
    }

    const { error: itemsErr } = await supabase
      .from('dispatch_items')
      .delete()
      .eq('dispatch_id', dispatchId);
    if (itemsErr) throw itemsErr;

    const { error: dispatchErr } = await supabase
      .from('cart_dispatches')
      .delete()
      .eq('id', dispatchId);
    if (dispatchErr) throw dispatchErr;

    emitToUserAndAdmin(dispatch.vendor_id, 'dispatch:deleted', { id: dispatchId });
    res.json({ success: true, id: dispatchId });
  } catch (err) {
    console.error('[dispatch] delete error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Archive dispatch (admin only - keep record but remove from active operations)
app.put('/api/dispatches/:id/archive', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });

  const dispatchId = parseInt(req.params.id);
  if (!Number.isFinite(dispatchId)) return res.status(400).json({ error: 'Invalid dispatch id' });

  try {
    const { data: updated, error } = await supabase
      .from('cart_dispatches')
      .update({ status: 'archived' })
      .eq('id', dispatchId)
      .neq('status', 'archived')
      .select('id, vendor_id, status')
      .maybeSingle();
    if (error) throw error;
    if (!updated) return res.status(404).json({ error: 'Dispatch not found or already archived' });

    emitToUserAndAdmin(updated.vendor_id, 'dispatch:archived', {
      id: updated.id,
      vendorId: updated.vendor_id,
      status: updated.status,
    });

    res.json({ id: updated.id, status: updated.status });
  } catch (err) {
    console.error('[dispatch] archive error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Unarchive dispatch (admin only) - revert archived dispatch back to dispatched
app.put('/api/dispatches/:id/unarchive', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });

  const dispatchId = parseInt(req.params.id);
  if (!Number.isFinite(dispatchId)) return res.status(400).json({ error: 'Invalid dispatch id' });

  try {
    const { data: existing, error: existingErr } = await supabase
      .from('cart_dispatches')
      .select('id, vendor_id, cart_id, status, return_time, dispatch_items(quantity_returned)')
      .eq('id', dispatchId)
      .maybeSingle();
    if (existingErr) throw existingErr;
    if (!existing) return res.status(404).json({ error: 'Dispatch not found' });
    if (existing.status !== 'archived') {
      return res.status(400).json({ error: 'Dispatch is not archived' });
    }

    const hasReturns = Boolean(existing.return_time) || (existing.dispatch_items || []).some(i => Number(i.quantity_returned || 0) > 0);
    const targetStatus = hasReturns ? 'reconciled' : 'dispatched';

    if (targetStatus === 'dispatched') {
      const { data: vendorConflict, error: vendorConflictErr } = await supabase
        .from('cart_dispatches')
        .select('id')
        .eq('vendor_id', existing.vendor_id)
        .eq('status', 'dispatched')
        .neq('id', dispatchId)
        .limit(1)
        .maybeSingle();
      if (vendorConflictErr) throw vendorConflictErr;
      if (vendorConflict) {
        return res.status(409).json({ error: 'This vendor already has another active dispatch' });
      }

      if (existing.cart_id) {
        const { data: cartConflict, error: cartConflictErr } = await supabase
          .from('cart_dispatches')
          .select('id')
          .eq('cart_id', existing.cart_id)
          .eq('status', 'dispatched')
          .neq('id', dispatchId)
          .limit(1)
          .maybeSingle();
        if (cartConflictErr) throw cartConflictErr;
        if (cartConflict) {
          return res.status(409).json({ error: 'This cart is already assigned to another active dispatch' });
        }
      }
    }

    const updatePayload = targetStatus === 'dispatched'
      ? { status: 'dispatched', return_time: null, dispatch_time: new Date().toISOString() }
      : { status: 'reconciled' };

    const { data: updated, error: uErr } = await supabase
      .from('cart_dispatches')
      .update(updatePayload)
      .eq('id', dispatchId)
      .select(`*, dispatch_items(*)`)
      .maybeSingle();
    if (uErr) throw uErr;
    if (!updated) return res.status(404).json({ error: 'Dispatch not found' });

    const result = {
      id: updated.id,
      cartId: updated.cart_id || null,
      vendorId: updated.vendor_id,
      dispatchDate: updated.dispatch_date,
      dispatchTime: updated.dispatch_time,
      returnTime: updated.return_time,
      status: updated.status,
      notes: updated.notes,
      dispatchedBy: updated.dispatched_by,
      items: (updated.dispatch_items || []).map(i => ({
        id: i.id,
        itemName: i.item_name,
        itemCategory: i.item_category,
        quantityOut: Number(i.quantity_out || 0),
        quantityReturned: Number(i.quantity_returned || 0),
        quantitySold: Number(i.quantity_sold || 0),
        quantityUsed: Math.max(0, Number(i.quantity_out || 0) - Number(i.quantity_returned || 0)),
        unit: i.unit,
        unitPrice: i.unit_price,
        expectedRevenue: i.expected_revenue,
        actualRevenue: i.actual_revenue,
        discrepancy: i.discrepancy
      }))
    };

    try {
      emitToUserAndAdmin(updated.vendor_id, 'dispatch:updated', result);
    } catch (e) {
      console.warn('[dispatch] emit dispatch:updated failed', e);
    }

    res.json(result);
  } catch (err) {
    console.error('[dispatch] unarchive error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Record returns (vendor or admin - when cart returns to bodega)
app.put('/api/dispatches/:id/return', requireAuth, async (req, res) => {
  const dispatchId = parseInt(req.params.id);
  const { items, damageNotes, leftoverDestination, leftoverNotes } = req.body; // Array of { itemId, quantityReturned, quantityDamaged, damageReason }
  
  try {
    // Get dispatch and verify ownership
    const { data: dispatch, error: dErr } = await supabase
      .from('cart_dispatches')
      .select('*, dispatch_items(*)')
      .eq('id', dispatchId)
      .single();
    if (dErr) throw dErr;
    
    if (req.user.role !== 'admin' && dispatch.vendor_id !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    if (dispatch.status === 'reconciled' || dispatch.status === 'archived') {
      return res.status(400).json({ error: 'This shift has already been reconciled and locked by the owner' });
    }
    if (dispatch.status !== 'dispatched' && dispatch.status !== 'returned') {
      return res.status(400).json({ error: 'Only dispatched or returned carts can record returns' });
    }
    if (!Array.isArray(items)) {
      return res.status(400).json({ error: 'items array is required' });
    }

    const dispatchItemsById = new Map(
      (dispatch.dispatch_items || []).map((item) => [Number(item.id), item])
    );
    
    const damagedList = [];
    const openedReturnList = [];

    // Calculate duration on field for dynamic shelf-life calculation (system timestamp)
    const dispatchTimestamp = new Date(dispatch.dispatch_time || dispatch.created_at || new Date()).getTime();
    const returnTimestamp = new Date().getTime();
    const hoursOutside = Math.max(0.5, (returnTimestamp - dispatchTimestamp) / (1000 * 60 * 60));

    // Update each item with return quantities
    for (const item of items || []) {
      const itemId = Number(item.itemId);
      const dispatchItem = dispatchItemsById.get(itemId);
      if (!dispatchItem) {
        return res.status(400).json({ error: `Return item ${item.itemId} does not belong to this dispatch` });
      }

      const quantityOut = Number(dispatchItem.quantity_out || 0);
      const currentSold = Number(dispatchItem.quantity_sold || 0);
      const quantityReturned = Number(item.quantityReturned || 0);
      const quantityOpened = Math.max(0, Number(item.quantityOpened || 0));
      const quantityDamaged = Math.max(0, Number(item.quantityDamaged || 0));
      const previousReturned = Number(dispatchItem.quantity_returned || 0);

      const totalPhysicalReturn = quantityReturned + quantityOpened + quantityDamaged;

      if (!Number.isFinite(quantityReturned) || quantityReturned < 0 || totalPhysicalReturn > quantityOut) {
        return res.status(400).json({
          error: `${dispatchItem.item_name} combined return quantity (sealed: ${quantityReturned}, opened: ${quantityOpened}, damaged: ${quantityDamaged}) cannot exceed loaded amount (${quantityOut})`,
        });
      }
      if (currentSold > 0 && totalPhysicalReturn > Math.max(0, quantityOut - currentSold)) {
        return res.status(400).json({
          error: `${dispatchItem.item_name} return quantity conflicts with recorded sales`,
        });
      }

      if (quantityDamaged > 0 || item.damageReason) {
        damagedList.push({
          itemId,
          itemName: dispatchItem.item_name,
          quantityDamaged,
          reason: item.damageReason || ''
        });
      }

      // Quantity sold accounts for items not returned (sealed or opened) and not damaged
      const quantitySold = Math.max(0, quantityOut - quantityReturned - quantityOpened - quantityDamaged);
      const { error: itemUpdateErr } = await supabase
        .from('dispatch_items')
        .update({
          quantity_returned: quantityReturned + quantityOpened,
          quantity_sold: quantitySold
        })
        .eq('dispatch_id', dispatchId)
        .eq('id', itemId);
      if (itemUpdateErr) throw itemUpdateErr;

      // Record returned item in dedicated `returns` database table with vendor_name & cart_id
      if (quantityReturned + quantityOpened > 0 || quantityDamaged > 0) {
        try {
          let resolvedVendorName = dispatch.vendor_name || '';
          if (!resolvedVendorName && dispatch.vendor_id) {
            const { data: vRow } = await supabase.from('vendors').select('name').eq('id', dispatch.vendor_id).maybeSingle();
            if (vRow?.name) {
              resolvedVendorName = vRow.name;
            } else {
              const { data: uRow } = await supabase.from('users').select('name').eq('id', dispatch.vendor_id).maybeSingle();
              if (uRow?.name) resolvedVendorName = uRow.name;
            }
          }
          await supabase.from('returns').insert({
            dispatch_id: dispatchId,
            cart_id: dispatch.cart_id || null,
            cart_name: dispatch.cart_name || (dispatch.cart_id ? `Cart #${dispatch.cart_id}` : null),
            vendor_id: dispatch.vendor_id || null,
            vendor_name: resolvedVendorName || 'Unassigned Vendor',
            inventory_id: dispatchItem.inventory_id || null,
            item_name: dispatchItem.item_name,
            quantity_returned: quantityReturned + quantityOpened,
            quantity_wastage: quantityDamaged,
            destination: leftoverDestination || 'Commissary FIFO Storage',
            return_date: new Date().toISOString().split('T')[0],
            notes: leftoverNotes || damageNotes || item.damageReason || '',
          });
        } catch (retErr) {
          console.warn('[returns] Dedicated returns insert non-fatal:', retErr.message);
        }
      }
      
      // 1. Return sealed unopened items to master inventory
      let targetInvId = dispatchItem.inventory_id;
      if (!targetInvId && quantityReturned > 0 && dispatchItem.item_name) {
        const { data: matchedInv } = await supabase
          .from('inventory')
          .select('id')
          .ilike('name', dispatchItem.item_name)
          .limit(1)
          .maybeSingle();
        if (matchedInv) targetInvId = matchedInv.id;
      }
      const returnDiff = quantityReturned - previousReturned;
      if (targetInvId && returnDiff !== 0) {
        const { data: inv } = await supabase
          .from('inventory')
          .select('current_stock')
          .eq('id', targetInvId)
          .single();
        if (inv) {
          await supabase
            .from('inventory')
            .update({ current_stock: Math.max(0, Number(inv.current_stock || 0) + returnDiff) })
            .eq('id', targetInvId);
        }
      }

      // 2. Dynamic Shelf-Life & FIFO 1st Out Sub-batch creation for opened/thawed pieces
      if (quantityOpened > 0) {
        // Base shelf life: 30 days (720 hours). Deduct ambient hours outside x 4 acceleration factor.
        // Multiply remaining balance by freezer preservation factor (0.85).
        // Capped at strict 48-hour maximum safe post-shift refrozen holding limit for opened food.
        const baseShelfHours = 720;
        const hoursDeducted = hoursOutside * 4;
        const remainingHours = Math.max(12, Math.min(48, Math.round((baseShelfHours - hoursDeducted) * 0.08) * 6));
        const recalculatedExpiry = new Date(returnTimestamp + remainingHours * 3600 * 1000).toISOString().split('T')[0];
        const subBatchName = `[Returned] ${dispatchItem.item_name} (FIFO 1st Out)`;

        openedReturnList.push({
          itemId,
          itemName: dispatchItem.item_name,
          quantityOpened,
          hoursOutside: Number(hoursOutside.toFixed(1)),
          recalculatedExpiry,
        });

        // Check if an existing sub-batch with this name and recalculated expiry exists
        const { data: existingSub } = await supabase
          .from('inventory')
          .select('id, current_stock')
          .eq('name', subBatchName)
          .eq('expiration_date', recalculatedExpiry)
          .limit(1)
          .maybeSingle();

        if (existingSub) {
          await supabase
            .from('inventory')
            .update({
              current_stock: Number(existingSub.current_stock || 0) + quantityOpened,
              is_active: true
            })
            .eq('id', existingSub.id);
        } else {
          await supabase
            .from('inventory')
            .insert({
              name: subBatchName,
              category: 'Returned Stock',
              beginning_stock: quantityOpened,
              current_stock: quantityOpened,
              reorder_level: 0,
              unit: dispatchItem.unit || 'pcs',
              price: dispatchItem.unit_price || 0,
              manufacturing_date: todayStr,
              expiration_date: recalculatedExpiry,
              released_date: todayStr,
              is_active: true,
            });
        }
      }
    }
    
    // Save updated notes with damage metadata, opened return FIFO logs, and leftover redistribution destination
    let updatedNotes = updateNotesWithDamage(dispatch.notes, {
      items: damagedList,
      notes: damageNotes || ''
    });
    if (openedReturnList.length > 0) {
      const openedSummary = openedReturnList.map(o => `${o.itemName}: ${o.quantityOpened} pcs (${o.hoursOutside}h outside -> Expiry: ${o.recalculatedExpiry})`).join('; ');
      updatedNotes = `${updatedNotes} [FIFO Returns: ${openedSummary}]`;
    }
    if (leftoverDestination) {
      const leftoverPayload = {
        destination: leftoverDestination,
        notes: leftoverNotes || '',
        recordedAt: new Date().toISOString()
      };
      updatedNotes = `${updatedNotes} [Leftover: ${JSON.stringify(leftoverPayload)}]`;
    }

    // Update dispatch status
    const { data: updated, error: uErr } = await supabase
      .from('cart_dispatches')
      .update({
        status: 'returned',
        return_time: new Date().toISOString(),
        notes: updatedNotes
      })
      .eq('id', dispatchId)
      .select(`*, dispatch_items(*)`)
      .single();
    if (uErr) throw uErr;
    
    const damageMap = new Map(damagedList.map(d => [d.itemId, d]));
    const result = {
      id: updated.id,
      vendorId: updated.vendor_id,
      status: updated.status,
      returnTime: updated.return_time,
      notes: updated.notes,
      shift: parseShiftFromNotes(updated.notes),
      leftoverData: parseLeftoverFromNotes(updated.notes),
      items: (updated.dispatch_items || []).map(i => {
        const dmg = damageMap.get(Number(i.id));
        return {
          id: i.id,
          itemName: i.item_name,
          itemCategory: i.item_category,
          quantityOut: i.quantity_out,
          quantityReturned: i.quantity_returned,
          quantityDamaged: dmg ? dmg.quantityDamaged : 0,
          damageReason: dmg ? dmg.reason : '',
          quantitySold: i.quantity_sold,
          quantityUsed: Math.max(0, Number(i.quantity_out || 0) - Number(i.quantity_returned || 0) - (dmg ? dmg.quantityDamaged : 0)),
          unit: i.unit
        };
      })
    };
    
    // Mark vendor location status inactive upon shift return (both current location and active history pings)
    try {
      await supabase
        .from('locations')
        .update({ status: 'inactive', updated_at: new Date().toISOString() })
        .eq('user_id', updated.vendor_id);

      await supabase
        .from('location_history')
        .update({ status: 'inactive' })
        .eq('user_id', updated.vendor_id)
        .eq('status', 'active');
    } catch (locErr) {
      console.warn('[dispatch:return] Failed to set location to inactive:', locErr?.message);
    }
    
    emitToUserAndAdmin(updated.vendor_id, 'dispatch:returned', result);
    res.json(result);
  } catch (err) {
    console.error('[dispatch] return error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Reconcile dispatch with actual sales (admin only)
app.put('/api/dispatches/:id/reconcile', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  
  const dispatchId = parseInt(req.params.id);
  
  try {
    // Get dispatch with items and relations
    const { data: dispatch, error: dErr } = await supabase
      .from('cart_dispatches')
      .select(`*, cart:carts!cart_dispatches_cart_id_fkey(id, name), vendor:users!cart_dispatches_vendor_id_fkey(id, name), dispatch_items(*)`)
      .eq('id', dispatchId)
      .single();
    if (dErr) throw dErr;
    
    // Get sales for this vendor on dispatch date
    const { data: sales, error: sErr } = await supabase
      .from('sales')
      .select('*')
      .eq('user_id', dispatch.vendor_id)
      .like('date', `${dispatch.dispatch_date}%`);
    if (sErr) throw sErr;
    
    const damageData = parseDamageFromNotes(dispatch.notes);
    const damageByItemId = new Map(damageData.items.map(it => [Number(it.itemId), it]));
    let totalDamageLoss = 0;
    const damagedItemSummaries = [];

    // Match sales to dispatch items and calculate discrepancies
    for (const item of dispatch.dispatch_items || []) {
      const dmg = damageByItemId.get(Number(item.id));
      const qtyDamaged = dmg ? Number(dmg.quantityDamaged || 0) : 0;
      const unitPrice = Number(item.unit_price || 0);

      if (qtyDamaged > 0) {
        const itemLoss = qtyDamaged * unitPrice;
        totalDamageLoss += itemLoss;
        damagedItemSummaries.push(`${qtyDamaged} ${item.unit || 'pcs'} ${item.item_name} (₱${itemLoss.toFixed(2)})`);
      }

      const matchingSales = (sales || []).filter(s => 
        s.product.toLowerCase() === item.item_name.toLowerCase()
      );
      const actualRevenue = matchingSales.reduce((sum, s) => sum + (s.total || 0), 0);

      // Accountable sold quantity: loaded minus good returned minus damaged
      const accountableSold = Math.max(0, Number(item.quantity_out || 0) - Number(item.quantity_returned || 0) - qtyDamaged);
      const expectedRevenueForSales = accountableSold * unitPrice;
      const discrepancy = expectedRevenueForSales - actualRevenue;
      
      await supabase
        .from('dispatch_items')
        .update({
          actual_revenue: actualRevenue,
          discrepancy: discrepancy
        })
        .eq('id', item.id);
    }

    // Auto-log damaged goods expense if damage was recorded
    if (totalDamageLoss > 0) {
      try {
        const vendorName = dispatch.vendor?.name || 'Vendor';
        const cartName = dispatch.cart?.name || 'Cart';
        const damageNoteReason = damageData.notes ? ` - Reason: ${damageData.notes}` : '';
        await supabase
          .from('expenses')
          .insert({
            date: dispatch.dispatch_date || new Date().toISOString().split('T')[0],
            category: 'Damaged / Expired Goods',
            description: `[${cartName} Shift Damage] ${damagedItemSummaries.join(', ')}${damageNoteReason} (Vendor: ${vendorName})`,
            amount: Number(totalDamageLoss.toFixed(2))
          });
      } catch (expErr) {
        console.warn('[dispatch] auto-log damage expense warning:', expErr.message);
      }
    }
    
    // Update dispatch status
    const { data: updated, error: uErr } = await supabase
      .from('cart_dispatches')
      .update({ status: 'reconciled' })
      .eq('id', dispatchId)
      .select(`*, dispatch_items(*)`)
      .single();
    if (uErr) throw uErr;
    
    const result = {
      id: updated.id,
      vendorId: updated.vendor_id,
      status: updated.status,
      notes: updated.notes,
      items: (updated.dispatch_items || []).map(i => {
        const dmg = damageByItemId.get(Number(i.id));
        return {
          id: i.id,
          itemName: i.item_name,
          itemCategory: i.item_category,
          quantityOut: i.quantity_out,
          quantityReturned: i.quantity_returned,
          quantityDamaged: dmg ? Number(dmg.quantityDamaged || 0) : 0,
          damageReason: dmg ? (dmg.reason || '') : '',
          quantitySold: i.quantity_sold,
          quantityUsed: Math.max(0, Number(i.quantity_out || 0) - Number(i.quantity_returned || 0) - (dmg ? Number(dmg.quantityDamaged || 0) : 0)),
          expectedRevenue: i.expected_revenue,
          actualRevenue: i.actual_revenue,
          discrepancy: i.discrepancy
        };
      })
    };
    
    emitToUserAndAdmin(updated.vendor_id, 'dispatch:reconciled', result);
    res.json(result);
  } catch (err) {
    console.error('[dispatch] reconcile error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET Daily Inventory Movement & Reconciliation Formula
app.get('/api/inventory/daily-movement', requireAuth, async (req, res) => {
  try {
    const todayStr = new Date().toISOString().split('T')[0];

    // 1. Current inventory items
    const { data: invRows, error: invErr } = await supabase
      .from('inventory')
      .select('*')
      .order('id', { ascending: true });
    if (invErr) throw invErr;

    // 2. Today's commissary production batches
    const todayBatches = productionBatchesCache.filter(b => b.producedDate === todayStr);

    // 3. Today's cart dispatches
    const { data: dispatchRows } = await supabase
      .from('cart_dispatches')
      .select('id, dispatch_date, status, notes, dispatch_items(*)')
      .eq('dispatch_date', todayStr);

    const movement = (invRows || []).map(item => {
      const producedQty = todayBatches
        .filter(b => b.productId === item.id || b.productName.toLowerCase() === item.name.toLowerCase())
        .reduce((sum, b) => sum + (Number(b.quantity) || 0), 0);

      let dispatchedQty = 0;
      let returnedQty = 0;
      let damagedQty = 0;

      (dispatchRows || []).forEach(d => {
        const damageData = parseDamageFromNotes(d.notes);
        const damageByItemId = new Map(damageData.items.map(it => [Number(it.itemId), it]));

        (d.dispatch_items || []).forEach(di => {
          if (di.inventory_id === item.id || di.item_name.toLowerCase() === item.name.toLowerCase()) {
            dispatchedQty += Number(di.quantity_out || 0);
            returnedQty += Number(di.quantity_returned || 0);
            const dmg = damageByItemId.get(Number(di.id));
            if (dmg) damagedQty += Number(dmg.quantityDamaged || 0);
          }
        });
      });

      const beginningStock = Number(item.beginning_stock || 0);
      const currentStock = Number(item.current_stock || 0);

      // Equation: Ending Stock = Beginning + Produced - Dispatched + Returned - Spoiled
      const calculatedEnding = Math.max(0, beginningStock + producedQty - dispatchedQty + returnedQty - damagedQty);
      const discrepancy = currentStock - calculatedEnding;

      return {
        id: item.id,
        name: item.name,
        category: item.category,
        unit: item.unit,
        beginningStock,
        producedToday: producedQty,
        dispatchedToday: dispatchedQty,
        returnedToday: returnedQty,
        spoiledToday: damagedQty,
        calculatedEndingStock: calculatedEnding,
        actualWarehouseStock: currentStock,
        discrepancy,
        isBalanced: discrepancy === 0
      };
    });

    res.json({
      date: todayStr,
      formula: "Ending Stock = Beginning Stock + Produced - Dispatched + Returned - Spoiled",
      items: movement
    });
  } catch (err) {
    console.error('[daily-movement] error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Consumables report (admin only)
app.get('/api/reports/consumables', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });

  const { startDate, endDate, vendorId } = req.query;

  const normalizeConsumableKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const isConsumableItem = (item) => {
    const categoryKey = normalizeConsumableKey(item?.item_category || item?.itemCategory);
    if (['fuel', 'lpg', 'consumables', 'consumable'].includes(categoryKey)) return true;
    const nameKey = normalizeConsumableKey(item?.item_name || item?.itemName);
    return nameKey.includes('oil')
      || nameKey.includes('lpg')
      || nameKey.includes('gasoline')
      || nameKey.includes('fuel')
      || nameKey.includes('gas tank');
  };

  try {
    let query = supabase
      .from('cart_dispatches')
      .select(`
        id,
        vendor_id,
        cart_id,
        dispatch_date,
        dispatch_time,
        return_time,
        status,
        vendor:users!cart_dispatches_vendor_id_fkey(name, email),
        cart:carts!cart_dispatches_cart_id_fkey(name),
        dispatch_items(
          id,
          inventory_id,
          item_name,
          item_category,
          quantity_out,
          quantity_returned,
          quantity_sold,
          unit,
          unit_price,
          expected_revenue,
          actual_revenue,
          discrepancy
        )
      `)
      .order('dispatch_date', { ascending: false })
      .order('dispatch_time', { ascending: false });

    if (startDate) query = query.gte('dispatch_date', startDate);
    if (endDate) query = query.lte('dispatch_date', endDate);
    if (vendorId && Number.isFinite(Number(vendorId))) query = query.eq('vendor_id', Number(vendorId));

    const { data, error } = await query;
    if (error) throw error;

    const dispatchRows = Array.isArray(data) ? data : [];
    const records = [];

    for (const dispatch of dispatchRows) {
      for (const item of dispatch.dispatch_items || []) {
        if (!isConsumableItem(item)) continue;
        if (item.quantity_returned === null || item.quantity_returned === undefined) {
          continue;
        }

        const quantityOut = Number(item.quantity_out || 0);
        const quantityReturned = Number(item.quantity_returned || 0);
        const quantityUsed = Math.max(0, quantityOut - quantityReturned);
        const unitPrice = Number(item.unit_price || 0);
        const usedCost = Number((quantityUsed * unitPrice).toFixed(2));

        records.push({
          dispatchId: dispatch.id,
          itemId: item.id,
          dispatchDate: dispatch.dispatch_date,
          dispatchTime: dispatch.dispatch_time,
          returnTime: dispatch.return_time,
          status: dispatch.status,
          vendorId: dispatch.vendor_id,
          vendorName: dispatch.vendor?.name || null,
          vendorEmail: dispatch.vendor?.email || null,
          cartId: dispatch.cart_id || null,
          cartName: dispatch.cart?.name || null,
          inventoryId: item.inventory_id || null,
          itemName: item.item_name,
          itemCategory: item.item_category,
          unit: item.unit,
          unitPrice,
          quantityOut,
          quantityReturned,
          quantityUsed,
          usedCost,
        });
      }
    }

    const byItemMap = new Map();
    const byDayMap = new Map();
    const dispatchIdSet = new Set();

    for (const row of records) {
      dispatchIdSet.add(row.dispatchId);

      const itemKey = `${normalizeConsumableKey(row.itemName)}|${row.unit}`;
      if (!byItemMap.has(itemKey)) {
        byItemMap.set(itemKey, {
          itemName: row.itemName,
          itemCategory: row.itemCategory,
          unit: row.unit,
          totalOut: 0,
          totalReturned: 0,
          totalUsed: 0,
          totalUsedCost: 0,
          dispatchCount: 0,
          dispatchSet: new Set(),
        });
      }
      const itemAgg = byItemMap.get(itemKey);
      itemAgg.totalOut += row.quantityOut;
      itemAgg.totalReturned += row.quantityReturned;
      itemAgg.totalUsed += row.quantityUsed;
      itemAgg.totalUsedCost += row.usedCost;
      itemAgg.dispatchSet.add(row.dispatchId);

      const dayKey = String(row.dispatchDate || '').split('T')[0];
      if (!byDayMap.has(dayKey)) {
        byDayMap.set(dayKey, {
          date: dayKey,
          dispatchCount: 0,
          dispatchSet: new Set(),
          totalUsedCost: 0,
          totalUsedQty: 0,
        });
      }
      const dayAgg = byDayMap.get(dayKey);
      dayAgg.totalUsedCost += row.usedCost;
      dayAgg.totalUsedQty += row.quantityUsed;
      dayAgg.dispatchSet.add(row.dispatchId);
    }

    const byItem = Array.from(byItemMap.values())
      .map((row) => ({
        itemName: row.itemName,
        itemCategory: row.itemCategory,
        unit: row.unit,
        totalOut: Number(row.totalOut || 0),
        totalReturned: Number(row.totalReturned || 0),
        totalUsed: Number(row.totalUsed || 0),
        totalUsedCost: Number((row.totalUsedCost || 0).toFixed(2)),
        dispatchCount: row.dispatchSet.size,
      }))
      .sort((a, b) => b.totalUsedCost - a.totalUsedCost);

    const byDay = Array.from(byDayMap.values())
      .map((row) => ({
        date: row.date,
        dispatchCount: row.dispatchSet.size,
        totalUsedCost: Number((row.totalUsedCost || 0).toFixed(2)),
        totalUsedQty: Number(row.totalUsedQty || 0),
      }))
      .sort((a, b) => (a.date < b.date ? -1 : 1));

    const summary = {
      dispatchCount: dispatchIdSet.size,
      recordCount: records.length,
      totalUsedCost: Number(records.reduce((sum, row) => sum + Number(row.usedCost || 0), 0).toFixed(2)),
      totalUsedQty: Number(records.reduce((sum, row) => sum + Number(row.quantityUsed || 0), 0).toFixed(2)),
    };

    res.json({
      summary,
      byItem,
      byDay,
      records: records.sort((a, b) => {
        if (a.dispatchDate === b.dispatchDate) return String(b.dispatchTime || '').localeCompare(String(a.dispatchTime || ''));
        return String(b.dispatchDate || '').localeCompare(String(a.dispatchDate || ''));
      }),
    });
  } catch (err) {
    console.error('[reports] consumables error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get locations within bounding box (for viewport optimization)
app.get('/api/locations/nearby', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { minLat, maxLat, minLng, maxLng, quadrant, status } = req.query;
  
  try {
    let query = supabase
      .from('locations')
      .select(`
        id, user_id, lat, lng, location, coordinates, sales, status, quadrant_key, updated_at,
        users(id, name)
      `);
    
    // Bounding box filter
    if (minLat && maxLat && minLng && maxLng) {
      query = query
        .gte('lat', parseFloat(minLat))
        .lte('lat', parseFloat(maxLat))
        .gte('lng', parseFloat(minLng))
        .lte('lng', parseFloat(maxLng));
    }
    
    // Quadrant filter (faster for large datasets)
    if (quadrant) {
      const quadrants = quadrant.split(',');
      query = query.in('quadrant_key', quadrants);
    }
    
    // Status filter
    if (status) {
      query = query.eq('status', status);
    }
    
    const { data, error } = await query;
    if (error) throw error;
    
    const mapped = (data || []).map(loc => ({
      id: loc.id,
      userId: loc.user_id,
      userName: loc.users?.name,
      lat: loc.lat,
      lng: loc.lng,
      location: loc.location,
      coordinates: loc.coordinates,
      sales: loc.sales,
      status: loc.status,
      quadrantKey: loc.quadrant_key,
      updatedAt: loc.updated_at
    }));
    
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Paginated sales endpoint
app.get('/api/sales/paginated', requireAuth, async (req, res) => {
  const { page = 1, limit = 50, startDate, endDate, product } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);
  
  try {
    let query = supabase
      .from('sales')
      .select('*', { count: 'exact' });
    
    // Role-based filtering
    if (req.user.role !== 'admin') {
      query = query.eq('user_id', req.user.id);
    }
    
    // Date range filter
    if (startDate) query = query.gte('date', startDate);
    if (endDate) query = query.lte('date', endDate);
    if (product) query = query.ilike('product', `%${product}%`);
    
    const { data, count, error } = await query
      .order('created_at', { ascending: false })
      .range(offset, offset + parseInt(limit) - 1);
    
    if (error) throw error;
    
    const mapped = (data || []).map(row => ({
      id: row.id,
      date: row.date,
      product: row.product,
      quantity: row.quantity,
      unitPrice: row.unit_price,
      total: row.total,
      paymentType: row.payment_type,
      userId: row.user_id
    }));
    
    res.json({
      data: mapped,
      total: count || 0,
      page: parseInt(page),
      pages: Math.ceil((count || 0) / parseInt(limit))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 4000;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`ℹ️ Port ${PORT} already bound; using active instance`);
  } else {
    throw err;
  }
});
server.listen(PORT, () => console.log(`🚀 Server listening on port ${PORT} (Supabase)`));
module.exports = server;
