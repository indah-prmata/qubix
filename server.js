// Qubix HQ — server kantor virtual pencari prospek.
// Tanpa framework: hanya node:http + SDK Anthropic untuk draf pesan.
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(ROOT, ".env")); } catch { /* .env opsional */ }

const env = process.env;
const PORT = Number(env.PORT || 3000);
const SESSION_HOURS = Number(env.SESSION_HOURS || 12);
const COOKIE_SECURE = env.COOKIE_SECURE === "1";
const REVIEW_THRESHOLD = Number(env.REVIEW_THRESHOLD || 30);
const PLACES_DAILY_LIMIT = Number(env.PLACES_DAILY_LIMIT || 50);
const MODEL = env.ANTHROPIC_MODEL || "claude-opus-5-5";

let SESSION_SECRET = env.SESSION_SECRET || "";
if (SESSION_SECRET.length < 32) {
  SESSION_SECRET = crypto.randomBytes(32).toString("hex");
  console.warn("[!] SESSION_SECRET kosong/pendek: memakai kunci sementara. Semua sesi hilang saat server restart.");
}

// ---------- Tim & akses ----------
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();
const TEAM = (env.TEAM_ACCESS || "")
  .split(",")
  .map((p) => p.trim())
  .filter((p) => p.includes(":"))
  .map((p) => {
    const i = p.indexOf(":");
    return { name: p.slice(0, i).trim(), codeHash: sha(p.slice(i + 1).trim()), codeLen: p.slice(i + 1).trim().length };
  })
  .filter((m) => m.name && m.codeLen > 0);

// Mode kode bersama: satu kode untuk seluruh tim, tiap orang mengetik namanya sendiri.
const TEAM_CODE = (env.TEAM_CODE || "").trim();
const SHARED_HASH = TEAM_CODE ? sha(TEAM_CODE) : null;
// Versi kode: kalau TEAM_CODE diganti, semua sesi lama otomatis tidak berlaku
const CODE_VERSION = SHARED_HASH ? SHARED_HASH.toString("hex").slice(0, 12) : "";

if (!TEAM.length && !TEAM_CODE) console.warn("[!] TEAM_CODE dan TEAM_ACCESS kosong: tidak ada yang bisa masuk. Isi file .env dulu.");
if (TEAM_CODE && TEAM_CODE.length < 10) console.warn("[!] TEAM_CODE sebaiknya minimal 10 karakter.");
for (const m of TEAM) if (m.codeLen < 8) console.warn(`[!] Kode akses ${m.name} kurang dari 8 karakter.`);

const cleanName = (s) => String(s || "").replace(/[^\p{L}\p{N} .'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 30);

function findMember(name, code) {
  const n = cleanName(name);
  const h = sha(code || "");
  let found = null;
  for (const m of TEAM) {
    const ok = crypto.timingSafeEqual(m.codeHash, h);
    if (ok && m.name.toLowerCase() === n.toLowerCase()) found = { name: m.name };
  }
  if (!found && SHARED_HASH && crypto.timingSafeEqual(SHARED_HASH, h) && n.length >= 2) {
    // Pakai ejaan nama yang sudah pernah dipakai supaya riwayat tidak terpecah ("rina" = "Rina")
    const known = db.history.find((x) => String(x.by).toLowerCase() === n.toLowerCase());
    found = { name: known ? known.by : n, shared: true };
  }
  return found;
}
const teamNames = () => [...new Set([...TEAM.map((m) => m.name), ...db.history.map((h) => h.by)])];

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${mac}`;
}
function verify(token) {
  if (!token || !token.includes(".")) return null;
  const [body, mac] = token.split(".");
  const expect = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  const a = Buffer.from(mac), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!p.exp || p.exp < Date.now()) return null;
    if (p.v) { if (p.v !== CODE_VERSION) return null; }          // kode bersama diganti = keluar
    else if (!TEAM.some((m) => m.name === p.n)) return null;     // akses pribadi dicabut = keluar
    return p;
  } catch { return null; }
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const session = (req) => verify(parseCookies(req).qhq);
function setSessionCookie(res, value, maxAgeSec) {
  res.setHeader("Set-Cookie",
    `qhq=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${COOKIE_SECURE ? "; Secure" : ""}`);
}

// Batas percobaan login: 6 kali per 15 menit per IP
const attempts = new Map();
function loginAllowed(ip) {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || a.reset < now) { attempts.set(ip, { n: 0, reset: now + 15 * 60e3 }); return { ok: true, left: 6 }; }
  return { ok: a.n < 6, left: Math.max(0, 6 - a.n), wait: Math.ceil((a.reset - now) / 60e3) };
}
function loginFailed(ip) { const a = attempts.get(ip); if (a) a.n++; }

// ---------- Database JSON sederhana ----------
// DATA_DIR bisa diarahkan ke disk permanen di hosting (mis. /var/data di Render)
const DATA_DIR = env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(ROOT, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const CASES_FILE = path.join(DATA_DIR, "case-studies.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- Penyimpanan: GitHub (online) atau file lokal (cadangan) ----------
// Kalau GITHUB_DATA_REPO + GITHUB_DATA_TOKEN diisi, db.json & case-studies.json
// disimpan sebagai file di repo GitHub itu. Setiap simpan = satu commit (riwayat lengkap).
const GH = env.GITHUB_DATA_REPO && env.GITHUB_DATA_TOKEN
  ? { repo: env.GITHUB_DATA_REPO.trim(), token: env.GITHUB_DATA_TOKEN.trim(), branch: (env.GITHUB_DATA_BRANCH || "").trim() }
  : null;
const ghSha = {}; // sha terakhir tiap file, wajib untuk update

async function gh(method, url, body) {
  const res = await fetch(`${env.GITHUB_API_URL || "https://api.github.com"}/repos/${GH.repo}${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${GH.token}`, Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "qubix-hq", "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { status: res.status, data };
}
async function ghInit() {
  const repo = await gh("GET", "");
  if (repo.status === 404 || repo.status === 401 || repo.status === 403) {
    throw new Error(`Repo data ${GH.repo} tidak bisa dibuka (${repo.status}). Cek nama repo & izin token (Contents: Read and write).`);
  }
  if (!GH.branch) GH.branch = repo.data.default_branch || "main";
  const br = await gh("GET", `/branches/${encodeURIComponent(GH.branch)}`);
  if (br.status === 404 && GH.branch !== repo.data.default_branch) {
    const base = await gh("GET", `/git/ref/heads/${encodeURIComponent(repo.data.default_branch)}`);
    if (base.status !== 200) throw new Error("Repo data masih kosong. Buat ulang dengan centang 'Add a README file'.");
    await gh("POST", "/git/refs", { ref: `refs/heads/${GH.branch}`, sha: base.data.object.sha });
  }
}
async function ghRead(file) {
  const r = await gh("GET", `/contents/${file}?ref=${encodeURIComponent(GH.branch)}`);
  if (r.status === 404) return null;
  if (r.status !== 200) throw new Error(`Gagal membaca ${file} dari GitHub (${r.status}).`);
  ghSha[file] = r.data.sha;
  let b64 = r.data.content;
  if (!b64) { // file > 1 MB: ambil lewat blob
    const blob = await gh("GET", `/git/blobs/${r.data.sha}`);
    b64 = blob.data.content;
  }
  return Buffer.from(b64, "base64").toString("utf8");
}
async function ghWrite(file, text, message) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await gh("PUT", `/contents/${file}`, {
      message, branch: GH.branch, content: Buffer.from(text).toString("base64"), ...(ghSha[file] ? { sha: ghSha[file] } : {}),
    });
    if (r.status === 200 || r.status === 201) { ghSha[file] = r.data.content.sha; return; }
    if (r.status === 409 || r.status === 422) { // sha kedaluwarsa: ambil yang terbaru lalu coba lagi
      const cur = await gh("GET", `/contents/${file}?ref=${encodeURIComponent(GH.branch)}`);
      ghSha[file] = cur.status === 200 ? cur.data.sha : undefined;
      continue;
    }
    throw new Error(`GitHub menolak simpan ${file} (${r.status}): ${r.data.message || ""}`);
  }
  throw new Error(`Gagal simpan ${file} ke GitHub setelah 3 kali coba.`);
}

let db = { prospects: [], history: [], blocklist: [], usage: {} };
let cases = [];
const sampleCases = () => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "data", "case-studies.json"), "utf8")); } catch { return []; } };

if (GH) {
  await ghInit();
  const rawDb = await ghRead("db.json");
  if (rawDb) db = { ...db, ...JSON.parse(rawDb) };
  const rawCases = await ghRead("case-studies.json");
  cases = rawCases ? JSON.parse(rawCases) : sampleCases();
  console.log(`  Data dimuat dari GitHub ${GH.repo}@${GH.branch} (${db.prospects.length} prospek)`);
} else {
  try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, "utf8")) }; } catch { /* baru */ }
  try { cases = JSON.parse(fs.readFileSync(CASES_FILE, "utf8")); } catch { cases = sampleCases(); }
}

// Simpan ditunda sebentar supaya banyak perubahan beruntun jadi satu commit
let dirty = false, timer = null, flushing = Promise.resolve();
function flush() {
  flushing = flushing.then(async () => {
    if (!dirty) return;
    dirty = false;
    const text = JSON.stringify(db, null, 1);
    try {
      if (GH) await ghWrite("db.json", text, `data: ${db.prospects.length} prospek · ${new Date().toISOString().slice(0, 16).replace("T", " ")}`);
      else { await fsp.writeFile(DB_FILE + ".tmp", text); await fsp.rename(DB_FILE + ".tmp", DB_FILE); }
    } catch (e) {
      dirty = true; console.error("Gagal simpan:", e.message);
      clearTimeout(timer); timer = setTimeout(flush, 30e3); // coba lagi nanti
    }
  });
  return flushing;
}
function save() {
  dirty = true;
  clearTimeout(timer);
  timer = setTimeout(flush, GH ? 8000 : 300);
  return Promise.resolve();
}
async function saveCases(list) {
  cases = list;
  const text = JSON.stringify(list, null, 2);
  if (GH) await ghWrite("case-studies.json", text, "arsip: perbarui studi kasus");
  else await fsp.writeFile(CASES_FILE, text);
}
const readCases = () => cases;

// Render/hosting mematikan server dengan SIGTERM: simpan dulu yang belum tersimpan
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, async () => { clearTimeout(timer); await flush(); process.exit(0); });
}

// Ketentuan Google Places: konten Places tidak boleh disimpan lama.
// Prospek yang belum pernah dihubungi dihapus otomatis setelah 30 hari.
function purgeStale() {
  const cutoff = Date.now() - 30 * 864e5;
  const before = db.prospects.length;
  db.prospects = db.prospects.filter((p) => p.status !== "belum" || new Date(p.fetchedAt).getTime() > cutoff);
  if (db.prospects.length !== before) { console.log(`Bersih-bersih: ${before - db.prospects.length} prospek lama dihapus.`); save(); }
}
purgeStale();
setInterval(purgeStale, 6 * 3600e3).unref();

const STATUSES = ["belum", "dihubungi", "dibalas", "meeting", "deal", "tolak"];
const today = () => new Date().toISOString().slice(0, 10);

function scoreOf(p, area) {
  const parts = [];
  if (!p.website) parts.push(["Belum punya website", 40]);
  if (p.phone) parts.push(["Nomor kontak tersedia", 30]);
  if ((p.reviews ?? 0) < REVIEW_THRESHOLD) parts.push([`Ulasan < ${REVIEW_THRESHOLD}`, 20]);
  const a = String(area || "").toLowerCase().split(",")[0].trim();
  if (a && String(p.address || "").toLowerCase().includes(a)) parts.push(["Masuk area target", 10]);
  return { score: parts.reduce((s, [, v]) => s + v, 0), reasons: parts };
}
const normKey = (p) => (p.placeId ? "pid:" + p.placeId : "nm:" + String(p.name).toLowerCase().replace(/\W+/g, "") + "|" + String(p.phone || "").replace(/\D/g, ""));

function logEvent(by, prospect, type, extra = {}) {
  db.history.push({ at: new Date().toISOString(), by, prospectId: prospect.id, name: prospect.name, type, ...extra });
  if (db.history.length > 5000) db.history = db.history.slice(-5000);
}

// ---------- Google Places ----------
async function searchPlaces(type, area) {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": env.GOOGLE_PLACES_KEY,
      "X-Goog-FieldMask": [
        "places.id", "places.displayName", "places.formattedAddress", "places.nationalPhoneNumber",
        "places.internationalPhoneNumber", "places.websiteUri", "places.userRatingCount", "places.rating",
        "places.primaryTypeDisplayName", "places.googleMapsUri",
      ].join(","),
    },
    body: JSON.stringify({ textQuery: `${type} di ${area}`, languageCode: "id", regionCode: "ID", pageSize: 20 }),
  });
  if (!res.ok) throw new Error(`Google Places menolak (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return (data.places || []).map((pl) => ({
    placeId: pl.id,
    name: pl.displayName?.text || "Tanpa nama",
    address: pl.formattedAddress || "",
    phone: pl.internationalPhoneNumber || pl.nationalPhoneNumber || "",
    website: pl.websiteUri || "",
    reviews: pl.userRatingCount ?? 0,
    rating: pl.rating ?? null,
    category: pl.primaryTypeDisplayName?.text || type,
    mapsUrl: pl.googleMapsUri || "",
  }));
}

function demoPlaces(type, area) {
  const pre = ["Kopi", "Warung", "Studio", "Rumah", "Dapur", "Toko", "Griya", "Kedai", "Sentra", "Pojok"];
  const suf = ["Senja", "Nusantara", "Kita", "Lestari", "Mandiri", "Asri", "Bersama", "Jaya", "Rasa", "Kencana", "Teduh", "Ruang"];
  const rnd = (n) => Math.floor(Math.random() * n);
  const a = area.split(",")[0].trim() || "Kota";
  return Array.from({ length: 8 + rnd(6) }, () => {
    const name = `${pre[rnd(pre.length)]} ${suf[rnd(suf.length)]} ${rnd(3) ? "" : a}`.trim();
    return {
      placeId: "demo_" + crypto.randomBytes(5).toString("hex"),
      name,
      address: `Jl. ${suf[rnd(suf.length)]} No.${1 + rnd(120)}, ${rnd(5) ? a : "Luar Area"}`,
      phone: rnd(4) ? `08${1 + rnd(9)}${String(rnd(1e9)).padStart(9, "0")}` : "",
      website: rnd(3) ? "" : `https://${name.toLowerCase().replace(/\W+/g, "")}.id`,
      reviews: rnd(3) ? rnd(40) : 40 + rnd(600),
      rating: Math.round((3.6 + Math.random() * 1.4) * 10) / 10,
      category: type,
      mapsUrl: "",
      demo: true,
    };
  });
}

// ---------- Draf pesan AI ----------
let anthropic = null;
async function getClient() {
  if (!env.ANTHROPIC_API_KEY) return null;
  if (!anthropic) {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    anthropic = new Anthropic();
  }
  return anthropic;
}

function pickCase(p, cases) {
  const hay = `${p.category} ${p.name}`.toLowerCase();
  return cases.find((c) => (c.tags || []).some((t) => hay.includes(String(t).toLowerCase()))) || cases[0] || null;
}

function templateDraft(p, sender, cs) {
  const need = !p.website ? "belum ada website resmi yang muncul di Google" : "website-nya bisa dibuat lebih mudah dipakai pelanggan";
  return [
    `Halo, selamat siang. Saya ${sender} dari Qubix Technologies.`,
    `Saya lihat ${p.name} di Google Maps, dan ${need}. Kami membantu usaha seperti ${String(p.category).toLowerCase()} membuat website, aplikasi, dan otomasi sederhana (misalnya balas chat dan pesanan otomatis).`,
    cs ? `Contoh yang pernah kami kerjakan: ${cs.title}. ${cs.result}` : "",
    `Kalau berkenan, boleh saya kirim contoh tampilan singkat untuk ${p.name}? Tidak ada kewajiban apa pun. Kalau tidak tertarik, cukup balas "tidak", kami tidak akan menghubungi lagi.`,
  ].filter(Boolean).join("\n\n");
}

async function aiDraft(p, sender, cases) {
  const cs = pickCase(p, cases);
  const client = await getClient();
  if (!client) return { draft: templateDraft(p, sender, cs), caseStudy: cs?.title || null, source: "template" };

  const facts = {
    nama_usaha: p.name, kategori: p.category, alamat: p.address,
    punya_website: Boolean(p.website), jumlah_ulasan: p.reviews, rating: p.rating,
    catatan_tim: p.notes || "",
  };
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system:
      "Kamu menulis draf pesan WhatsApp perkenalan pertama dari tim Qubix Technologies (jasa website, aplikasi Android, otomasi AI, dan AI agent) untuk usaha lokal di Indonesia. " +
      "Aturan: bahasa Indonesia santai-sopan, maksimal 90 kata, tanpa emoji berlebihan, tanpa huruf kapital semua. " +
      "Sebut satu hal spesifik dari data usaha. Jangan mengarang fakta yang tidak ada di data. " +
      "Jangan menjanjikan kenaikan penjualan, omzet, atau hasil apa pun. " +
      "Sebut studi kasus hanya jika diberikan, apa adanya. " +
      "Akhiri dengan satu pertanyaan ringan dan kalimat bahwa mereka boleh menolak dan tidak akan dihubungi lagi. " +
      "Keluarkan hanya isi pesan, tanpa pembuka atau penjelasan.",
    messages: [{
      role: "user",
      content: `Pengirim: ${sender}\nData usaha (JSON): ${JSON.stringify(facts)}\nStudi kasus yang dipakai: ${cs ? JSON.stringify(cs) : "tidak ada"}`,
    }],
  });
  if (response.stop_reason === "refusal") throw new Error("Model menolak membuat draf ini.");
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  return { draft: text || templateDraft(p, sender, cs), caseStudy: cs?.title || null, source: "ai" };
}

// ---------- HTTP helpers ----------
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".mp3": "audio/mpeg", ".woff2": "font/woff2", ".mp4": "video/mp4", ".webm": "video/webm",
};
function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}
async function serveFile(res, baseDir, rel) {
  const file = path.normalize(path.join(baseDir, rel));
  if (!file.startsWith(baseDir)) return send(res, 403, { error: "Dilarang" });
  try {
    const data = await fsp.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  } catch { send(res, 404, "Tidak ditemukan", "text/plain"); }
}
async function readJson(req) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 1e6) throw new Error("Terlalu besar"); }
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
const ipOf = (req) => req.socket.remoteAddress || "?";

const PUBLIC = path.join(ROOT, "public");
const PRIVATE = path.join(ROOT, "private");

// ---------- Router ----------
const server = http.createServer(async (req, res) => {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (COOKIE_SECURE) res.setHeader("Strict-Transport-Security", "max-age=31536000");
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const me = session(req);

  try {
    // Halaman
    if (req.method === "GET" && (p === "/" || p === "/index.html")) {
      if (me) { res.writeHead(302, { Location: "/hq" }); return res.end(); }
      return serveFile(res, PUBLIC, "index.html");
    }
    if (req.method === "GET" && p === "/hq") {
      if (!me) { res.writeHead(302, { Location: "/" }); return res.end(); }
      return serveFile(res, PRIVATE, "app.html");
    }
    if (req.method === "GET" && p.startsWith("/hq/")) {
      if (!me) return send(res, 401, "Akses ditolak", "text/plain");
      return serveFile(res, PRIVATE, p.slice(4));
    }
    if (req.method === "GET" && !p.startsWith("/api/")) return serveFile(res, PUBLIC, p);

    // ---- API publik
    if (p === "/api/login" && req.method === "POST") {
      const ip = ipOf(req);
      const gate = loginAllowed(ip);
      if (!gate.ok) return send(res, 429, { error: `Terlalu banyak percobaan. Coba lagi ${gate.wait} menit lagi.` });
      const { name, code } = await readJson(req);
      const m = findMember(name, code);
      if (!m) {
        loginFailed(ip);
        await new Promise((r) => setTimeout(r, 600));
        return send(res, 401, { error: "Identitas atau kode akses salah.", left: Math.max(0, gate.left - 1) });
      }
      attempts.delete(ip);
      const payload = { n: m.name, exp: Date.now() + SESSION_HOURS * 3600e3 };
      if (m.shared) payload.v = CODE_VERSION;
      setSessionCookie(res, sign(payload), SESSION_HOURS * 3600);
      return send(res, 200, { ok: true, name: m.name });
    }

    // ---- API terkunci
    if (!me) return send(res, 401, { error: "Belum masuk." });
    // Tolak permintaan lintas situs
    if (req.method !== "GET" && req.headers["x-qhq"] !== "1") return send(res, 403, { error: "Permintaan ditolak." });

    if (p === "/api/logout" && req.method === "POST") { setSessionCookie(res, "", 0); return send(res, 200, { ok: true }); }

    if (p === "/api/me") {
      return send(res, 200, {
        name: me.n, team: [...new Set([me.n, ...teamNames()])],
        placesLive: Boolean(env.GOOGLE_PLACES_KEY), aiLive: Boolean(env.ANTHROPIC_API_KEY),
        usage: { date: today(), used: db.usage[today()] || 0, limit: PLACES_DAILY_LIMIT },
        reviewThreshold: REVIEW_THRESHOLD,
      });
    }

    if (p === "/api/state") return send(res, 200, { prospects: db.prospects, history: db.history.slice(-1500), cases: readCases() });

    if (p === "/api/search" && req.method === "POST") {
      const { type, area } = await readJson(req);
      if (!type || !area) return send(res, 400, { error: "Isi jenis usaha dan area." });
      const used = db.usage[today()] || 0;
      const live = Boolean(env.GOOGLE_PLACES_KEY);
      if (live && used >= PLACES_DAILY_LIMIT) return send(res, 429, { error: `Batas ${PLACES_DAILY_LIMIT} pencarian hari ini sudah habis.` });
      const raw = live ? await searchPlaces(type, area) : demoPlaces(type, area);
      if (live) db.usage = { [today()]: used + 1 };

      const blocked = new Set(db.blocklist);
      const existing = new Map(db.prospects.map((x) => [normKey(x), x]));
      const seen = new Set();
      let added = 0, dupes = 0, skipped = 0;
      const results = [];
      for (const r of raw) {
        const key = normKey(r);
        if (seen.has(key)) { dupes++; continue; }
        seen.add(key);
        if (blocked.has(key)) { skipped++; continue; }
        const { score, reasons } = scoreOf(r, area);
        const old = existing.get(key);
        if (old) {
          Object.assign(old, { ...r, score, reasons, fetchedAt: new Date().toISOString() });
          dupes++; results.push(old); continue;
        }
        const pr = {
          id: crypto.randomUUID(), ...r, area, query: type, score, reasons, status: "belum",
          owner: me.n, notes: "", draft: "", caseStudy: null, contactedAt: null, followUps: { d3: null, d7: null },
          createdAt: new Date().toISOString(), fetchedAt: new Date().toISOString(),
        };
        db.prospects.push(pr); existing.set(key, pr); added++; results.push(pr);
        logEvent(me.n, pr, "masuk", { score });
      }
      await save();
      return send(res, 200, { results, added, dupes, skipped, demo: !live, usage: { used: db.usage[today()] || 0, limit: PLACES_DAILY_LIMIT } });
    }

    const m = p.match(/^\/api\/prospects\/([\w-]+)(\/draft)?$/);
    if (m) {
      const pr = db.prospects.find((x) => x.id === m[1]);
      if (!pr) return send(res, 404, { error: "Prospek tidak ditemukan." });

      if (m[2] && req.method === "POST") {
        const out = await aiDraft(pr, me.n, readCases());
        pr.draft = out.draft; pr.caseStudy = out.caseStudy;
        logEvent(me.n, pr, "draf", { source: out.source });
        await save();
        return send(res, 200, { prospect: pr, source: out.source });
      }

      if (req.method === "PATCH") {
        const body = await readJson(req);
        if (typeof body.notes === "string") pr.notes = body.notes.slice(0, 4000);
        if (typeof body.draft === "string") pr.draft = body.draft.slice(0, 4000);
        if (typeof body.owner === "string" && teamNames().includes(body.owner)) pr.owner = body.owner;
        if (body.followUp === "d3" || body.followUp === "d7") {
          pr.followUps[body.followUp] = new Date().toISOString();
          logEvent(me.n, pr, "followup", { step: body.followUp });
        }
        if (body.status && STATUSES.includes(body.status) && body.status !== pr.status) {
          const from = pr.status;
          pr.status = body.status;
          if (body.status === "dihubungi" && !pr.contactedAt) pr.contactedAt = new Date().toISOString();
          if (body.status === "tolak") db.blocklist.push(normKey(pr)); // hormati penolakan
          logEvent(me.n, pr, "status", { from, to: body.status });
        }
        await save();
        return send(res, 200, { prospect: pr });
      }

      if (req.method === "DELETE") {
        db.prospects = db.prospects.filter((x) => x !== pr);
        logEvent(me.n, pr, "hapus");
        await save();
        return send(res, 200, { ok: true });
      }
    }

    if (p === "/api/cases" && req.method === "PUT") {
      const body = await readJson(req);
      if (!Array.isArray(body.cases)) return send(res, 400, { error: "Format salah." });
      const clean = body.cases.slice(0, 50).map((c) => ({
        title: String(c.title || "").slice(0, 120), client: String(c.client || "").slice(0, 120),
        service: String(c.service || "").slice(0, 60), result: String(c.result || "").slice(0, 400),
        tags: (Array.isArray(c.tags) ? c.tags : String(c.tags || "").split(",")).map((t) => String(t).trim()).filter(Boolean).slice(0, 12),
        image: String(c.image || "").slice(0, 200),
      })).filter((c) => c.title);
      await saveCases(clean);
      return send(res, 200, { cases: clean });
    }

    return send(res, 404, { error: "Tidak ada." });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: e.message || "Terjadi kesalahan." });
  }
});

server.listen(PORT, () => {
  console.log(`\n  QUBIX HQ menyala di http://localhost:${PORT}`);
  console.log(`  Akses         : ${TEAM_CODE ? "kode bersama tim" : ""}${TEAM_CODE && TEAM.length ? " + " : ""}${TEAM.length ? "kode pribadi: " + TEAM.map((m) => m.name).join(", ") : ""}${!TEAM_CODE && !TEAM.length ? "(kosong)" : ""}`);
  console.log(`  Database      : ${GH ? "GitHub · " + GH.repo + "@" + GH.branch : "file lokal (data/db.json)"}`);
  console.log(`  Google Places : ${env.GOOGLE_PLACES_KEY ? "LIVE" : "DEMO (data contoh)"}`);
  console.log(`  Draf AI       : ${env.ANTHROPIC_API_KEY ? "LIVE · " + MODEL : "template"}\n`);
});
