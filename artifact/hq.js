{
"use strict";

// ================= Utilitas =================
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DAY = 864e5;
const STATUSES = ["belum", "dihubungi", "dibalas", "meeting", "deal", "tolak"];
const LABEL = { belum: "Belum dihubungi", dihubungi: "Dihubungi", dibalas: "Dibalas", meeting: "Meeting", deal: "Deal", tolak: "Tolak" };
const STAGES = ["dihubungi", "dibalas", "meeting", "deal"];
const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const REVIEW_THRESHOLD = 30;

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtDate = (d) => { d = new Date(d); return `${d.getDate()} ${BULAN[d.getMonth()]}`; };
const fmtTime = (d) => { d = new Date(d); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const addDays = (d, n) => new Date(new Date(d).getTime() + n * DAY);
const ago = (d) => {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  if (m < 1) return "baru saja"; if (m < 60) return `${m} mnt lalu`;
  const h = Math.round(m / 60); if (h < 24) return `${h} jam lalu`;
  return `${Math.round(h / 24)} hari lalu`;
};
const initials = (n) => String(n || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const waNumber = (phone) => { let d = String(phone || "").replace(/\D/g, ""); if (d.startsWith("0")) d = "62" + d.slice(1); return d; };
const waLink = (phone, text) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text || "")}`;
const httpsOnly = (u) => (/^https?:\/\//i.test(String(u || "")) ? String(u) : "");
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const scoreBadge = (s, sm = false) => `<div class="score ${s >= 70 ? "hot" : s >= 40 ? "mid" : ""} ${sm ? "sm" : ""}" style="--v:${Number(s) || 0}" title="Skor ${Number(s) || 0} dari 100"><span>${Number(s) || 0}</span></div>`;
const pill = (s) => `<span class="pill s-${esc(s)}">${LABEL[s] || esc(s)}</span>`;
async function sha256(t) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

let toastT;
function toast(text, err = false) {
  const t = $("#toast"); t.textContent = text; t.className = "toast show" + (err ? " err" : "");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 3000);
}
function ask(text, yes = "Ya") {
  return new Promise((res) => {
    $("#dlgText").textContent = text; $("#dlgYes").textContent = yes; $("#dlg").hidden = false;
    const done = (v) => { $("#dlg").hidden = true; $("#dlgYes").onclick = $("#dlgNo").onclick = null; res(v); };
    $("#dlgYes").onclick = () => done(true); $("#dlgNo").onclick = () => done(false);
    $("#dlgYes").focus();
  });
}

// ================= State =================
const S = {
  db: null, user: null, sample: null, webSearch: false, canWrite: true, isOwner: false,
  meId: null, meName: "", names: {},
  prospects: [], events: [], cases: [], blocked: new Set(), loaded: false,
  room: "lobi", filter: "semua", search: "", hot: false, sort: { key: "score", dir: -1 }, view: "tabel",
  deskId: null, week: 0, openId: null, editingCases: false,
};
const byId = (id) => S.prospects.find((p) => p.id === id);
const nameOf = (id) => (id === S.meId ? S.meName : S.names[id]) || "Anggota tim";

// ================= Penulisan data =================
async function guard(fn) {
  if (!S.canWrite) { toast("Mode lihat saja: kamu belum punya hak tulis.", true); throw new Error("readonly"); }
  try { return await fn(); }
  catch (e) {
    if (e?.code === "invalid_argument") { S.canWrite = false; showWriteState(); toast("Penyimpanan ditolak. Minta akses Contributor ke pemilik.", true); }
    else if (e?.code === "quota_exceeded") toast("Database penuh. Hapus prospek lama di Pipeline.", true);
    else if (e?.message !== "readonly") toast("Gagal menyimpan. Coba lagi sebentar.", true);
    throw e;
  }
}
function logEvent(p, type, extra = {}) {
  return S.db.collection("events").add({ at: new Date().toISOString(), by: S.meId, prospectId: p.id, name: p.name, type, ...extra }).catch(() => {});
}
async function patch(id, fields) {
  await guard(() => S.db.doc("prospects/" + id).update(fields));
  const p = byId(id); if (p) Object.assign(p, fields);
}

// ================= Turunan data =================
function scoreOf(p, area) {
  const parts = [];
  if (!p.website) parts.push(["Belum punya website", 40]);
  if (p.phone) parts.push(["Nomor kontak tersedia", 30]);
  if (p.reviews !== null && p.reviews !== undefined && p.reviews !== "" && Number(p.reviews) < REVIEW_THRESHOLD) parts.push([`Ulasan < ${REVIEW_THRESHOLD}`, 20]);
  const a = String(area || "").toLowerCase().split(",")[0].trim();
  if (a && String(p.address || "").toLowerCase().includes(a)) parts.push(["Masuk area target", 10]);
  return { score: parts.reduce((s, [, v]) => s + v, 0), reasons: parts };
}
const normKey = (p) => ("k" + String(p.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "") + "-" + String(p.phone || "").replace(/\D/g, "").slice(-9)).slice(0, 150);

function followState(p) {
  if (p.status !== "dihubungi" || !p.contactedAt) return null;
  const f = p.followUps || {};
  if (f.d3 && f.d7) return { step: "selesai" };
  const step = f.d3 ? "d7" : "d3";
  const due = ymd(addDays(p.contactedAt, step === "d3" ? 3 : 7));
  const t = ymd(new Date());
  return { step, due, late: due < t, today: due === t };
}
const queueList = () => S.prospects.filter((p) => p.status === "belum" && p.score >= 70).sort((a, b) => b.score - a.score || String(a.name).localeCompare(b.name));
const dueList = () => S.prospects.map((p) => ({ p, f: followState(p) })).filter((x) => x.f && x.f.step !== "selesai" && (x.f.late || x.f.today));

function reached(from, to) {
  const sets = Object.fromEntries(STAGES.map((s) => [s, new Set()]));
  for (const h of S.events) {
    if (h.type !== "status") continue;
    const t = new Date(h.at).getTime();
    if (t < from || t >= to) continue;
    const idx = STAGES.indexOf(h.to);
    for (let i = 0; i <= idx; i++) sets[STAGES[i]].add(h.prospectId);
  }
  return sets;
}
function startOfWeek(offset) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  return d.getTime() - ((d.getDay() + 6) % 7) * DAY - offset * 7 * DAY;
}

// ================= Pintu akses =================
const gMsg = (t, k = "") => { $("#gMsg").textContent = t; $("#gMsg").className = "msg mono " + k; };
function tickClock() {
  const d = new Date();
  $("#gClock").textContent = `${pad(d.getHours())}:${pad(d.getMinutes())} WIB`;
  $("#clock").textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  $("#date").textContent = `${HARI[d.getDay()]}, ${d.getDate()} ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
}
tickClock(); setInterval(tickClock, 15000);

let cfg = null;
function gateBody(html) { $("#gateBody").innerHTML = html; }
function unlockKey() { return "qhq-ok-" + (cfg?.hash || "").slice(0, 12); }

function showGateLogin() {
  gateBody(`
    <label class="field"><span>Kode akses tim</span><input class="input mono code" id="passcode" type="password" placeholder="••••••••" autocomplete="off"></label>
    <div class="meter" id="meter" aria-hidden="true">${"<i></i>".repeat(16)}</div>
    <button class="btn go wide" type="submit">Buka pintu</button>`);
  $("#gate").dataset.mode = "login";
  const c = $("#passcode");
  c.addEventListener("input", () => { $("#scene").classList.remove("bad"); $$("#meter i").forEach((el, i) => el.classList.toggle("on", i < c.value.length)); });
  setTimeout(() => c.focus(), 50);
}
function showGateSetup() {
  gateBody(`
    <p class="gate-note">Kamu pemilik gedung ini. Pasang kode akses yang akan dipakai seluruh tim.</p>
    <label class="field"><span>Kode akses baru</span><input class="input mono code" id="passcode" type="password" placeholder="min. 8 karakter"></label>
    <label class="field"><span>Ulangi kode</span><input class="input mono code" id="passcode2" type="password" placeholder="ulangi"></label>
    <button class="btn go wide" type="submit">Pasang kode &amp; masuk</button>`);
  $("#gate").dataset.mode = "setup";
}

$("#gate").addEventListener("submit", async (e) => {
  e.preventDefault();
  const mode = $("#gate").dataset.mode;
  const code = $("#passcode")?.value || "";
  if (mode === "setup") {
    if (code.length < 8) return gMsg("Kode minimal 8 karakter.", "err");
    if (code !== $("#passcode2").value) return gMsg("Kedua kode tidak sama.", "err");
    const salt = uid();
    try {
      await S.db.doc("config/akses").set({ salt, hash: await sha256(salt + code), setAt: new Date().toISOString() });
      cfg = (await S.db.doc("config/akses").get()).data();
      openDoors();
    } catch { gMsg("Gagal menyimpan kode. Coba lagi.", "err"); }
    return;
  }
  if (mode !== "login") return;
  if (!code) return gMsg("Masukkan kode akses.", "err");
  if (await sha256(cfg.salt + code) === cfg.hash) return openDoors();
  $("#scene").classList.remove("bad"); void $("#scene").offsetWidth; $("#scene").classList.add("bad");
  gMsg("Kode akses salah.", "err"); $("#passcode").select();
});

function openDoors() {
  try { sessionStorage.setItem(unlockKey(), "1"); } catch {}
  $("#lockLed").className = "led on"; $("#lockState").classList.add("ok"); $("#lockTxt").textContent = "TERBUKA";
  gMsg(`Akses diterima. Selamat datang, ${S.meName || "tim"}.`, "ok");
  gateBody("");
  setTimeout(() => $("#scene").classList.add("open"), 400);
  setTimeout(() => { $("#scene").hidden = true; $("#hq").hidden = false; go(location.hash.slice(1) || "lobi"); }, 1700);
}
$("#lockBtn").onclick = () => {
  try { sessionStorage.removeItem(unlockKey()); } catch {}
  $("#hq").hidden = true; $("#scene").hidden = false; $("#scene").classList.remove("open");
  $("#lockLed").className = "led off"; $("#lockState").classList.remove("ok"); $("#lockTxt").textContent = "TERKUNCI";
  gMsg(""); showGateLogin();
};

// ================= Navigasi =================
const ROOMS = { lobi: 1, radar: 1, pipeline: 1, pesan: 1, followup: 1, rapat: 1, arsip: 1 };
function go(room) {
  if (!ROOMS[room]) room = "lobi";
  S.room = room;
  $$(".room").forEach((r) => (r.hidden = r.id !== "room-" + room));
  $$("#floors button").forEach((b) => b.classList.toggle("on", b.dataset.go === room));
  const sec = $("#room-" + room);
  $("#floorNo").textContent = sec.dataset.no; $("#floorEyebrow").textContent = "Lantai " + sec.dataset.no; $("#floorTitle").textContent = sec.dataset.title;
  $(".lift").classList.remove("open");
  if (location.hash !== "#" + room) location.hash = room;
  if (room === "arsip") S.editingCases = false;
  render(); window.scrollTo({ top: 0 });
}
addEventListener("hashchange", () => { const r = location.hash.slice(1); if (r !== S.room && !$("#hq").hidden) go(r); });
document.addEventListener("click", (e) => { const g = e.target.closest("[data-go]"); if (g && !$("#hq").hidden) { e.preventDefault(); go(g.dataset.go); } });
$("#menuBtn").onclick = () => $(".lift").classList.toggle("open");

// ================= Render =================
let renderQueued = false;
function render() {
  if ($("#hq").hidden) return;
  renderCounters();
  ({ lobi: renderLobi, radar: () => {}, pipeline: renderPipeline, pesan: renderDesk, followup: renderFollow, rapat: renderReport, arsip: renderCases })[S.room]?.();
  if (S.openId) renderFolder();
}
function scheduleRender() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); }

function teamIds() {
  const ids = new Set([S.meId]);
  for (const e of S.events) if (e.by) ids.add(e.by);
  for (const p of S.prospects) if (p.owner) ids.add(p.owner);
  ids.delete(null); ids.delete(undefined);
  return [...ids];
}
let namesPending = false;
async function resolveNames() {
  if (!S.user || namesPending) return;
  const missing = teamIds().filter((id) => id !== S.meId && !(id in S.names));
  if (!missing.length) return;
  namesPending = true;
  try {
    const ps = await S.user.profiles(missing);
    for (const id of missing) S.names[id] = ps?.[id]?.name || "";
    scheduleRender();
  } catch {} finally { namesPending = false; }
}

function renderCounters() {
  const set = (id, v, hot = false) => { const el = $("#n-" + id); el.textContent = v || ""; el.classList.toggle("hot", hot && v > 0); };
  set("pipeline", S.prospects.filter((p) => !["tolak", "deal"].includes(p.status)).length);
  set("pesan", queueList().length, true);
  set("followup", dueList().length, true);
  set("arsip", S.cases.length);
  const last = {};
  for (const h of S.events) if (!last[h.by] || h.at > last[h.by]) last[h.by] = h.at;
  $("#team").innerHTML = teamIds().map((id) => {
    const isMe = id === S.meId, recent = last[id] && Date.now() - new Date(last[id]) < 30 * 60e3;
    return `<li><span class="led ${isMe || recent ? "on" : ""}"></span>${esc(nameOf(id))}<b>${isMe ? "di gedung" : last[id] ? ago(last[id]) : "—"}</b></li>`;
  }).join("");
  resolveNames();
}

// ---------------- 01 Lobi ----------------
const chamfer = (x, y, w, h, c = 12) => `M${x + c},${y}H${x + w}V${y + h - c}L${x + w - c},${y + h}H${x}V${y + c}Z`;
function renderFloorplan() {
  const q = queueList().length, due = dueList().length;
  const active = S.prospects.filter((p) => !["tolak", "deal"].includes(p.status)).length;
  const dealsWeek = reached(startOfWeek(0), Date.now() + DAY).deal.size;
  const foundToday = S.events.filter((e) => e.type === "masuk" && ymd(e.at) === ymd(new Date())).length;
  const rooms = [
    { id: "radar", no: "02", name: "Ruang Radar", x: 20, y: 20, w: 250, h: 190, num: foundToday, sub: "temuan hari ini" },
    { id: "pipeline", no: "03", name: "Lantai Pipeline", x: 290, y: 20, w: 340, h: 250, num: active, sub: "prospek aktif" },
    { id: "pesan", no: "04", name: "Meja Pesan", x: 650, y: 20, w: 230, h: 190, num: q, sub: "siap dihubungi", hot: q > 0 },
    { id: "arsip", no: "07", name: "Arsip", x: 20, y: 230, w: 250, h: 220, num: S.cases.length, sub: "studi kasus" },
    { id: "lobi", no: "01", name: "Lobi", x: 290, y: 290, w: 340, h: 160, num: S.prospects.length, sub: "total prospek" },
    { id: "followup", no: "05", name: "Ruang Follow-up", x: 650, y: 230, w: 230, h: 105, num: due, sub: "jatuh tempo", hot: due > 0 },
    { id: "rapat", no: "06", name: "Ruang Rapat", x: 650, y: 350, w: 230, h: 100, num: dealsWeek, sub: "deal minggu ini" },
  ];
  const furn = {
    radar: (r) => `<circle class="fp-furn" cx="${r.x + r.w - 62}" cy="${r.y + 70}" r="44"/><circle class="fp-furn" cx="${r.x + r.w - 62}" cy="${r.y + 70}" r="24"/><path class="fp-furn" d="M${r.x + r.w - 62},${r.y + 70}L${r.x + r.w - 26},${r.y + 46}"/><circle class="fp-led" cx="${r.x + r.w - 46}" cy="${r.y + 52}" r="3"/>`,
    pipeline: (r) => { let s = ""; for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) { const dx = r.x + 168 + j * 40, dy = r.y + 26 + i * 58; s += `<rect class="fp-desk" x="${dx}" y="${dy}" width="30" height="20"/><circle class="fp-furn" cx="${dx + 15}" cy="${dy + 32}" r="6"/>`; } return s; },
    pesan: (r) => `<rect class="fp-desk" x="${r.x + 120}" y="${r.y + 30}" width="80" height="30"/><rect class="fp-desk" x="${r.x + 120}" y="${r.y + 80}" width="80" height="30"/><circle class="fp-led" cx="${r.x + 194}" cy="${r.y + 36}" r="3"/>`,
    arsip: (r) => [0, 1, 2, 3].map((i) => `<rect class="fp-desk" x="${r.x + 150}" y="${r.y + 28 + i * 40}" width="78" height="14"/>`).join(""),
    lobi: (r) => `<path class="fp-furn" d="M${r.x + 200},${r.y + 40} q60,-10 100,30"/><rect class="fp-desk" x="${r.x + 220}" y="${r.y + 66}" width="70" height="16"/><path class="fp-door" d="M${r.x + 140},${r.y + r.h}h60"/><text class="fp-label" x="${r.x + 170}" y="${r.y + r.h + 16}" text-anchor="middle">MASUK</text>`,
  };
  $("#floorplan").innerHTML = `<path class="fp-corr" d="M280,20V460M640,20V460M280,280H640"/>` + rooms.map((r) => {
    const small = r.h < 120;
    return `<g class="fp-room" data-go="${r.id}" tabindex="0" role="button" aria-label="${r.name}: ${r.num} ${r.sub}">
      <path class="wall" d="${chamfer(r.x, r.y, r.w, r.h)}"/>${small ? "" : furn[r.id](r)}
      <text class="rno" x="${r.x + 16}" y="${r.y + 26}">L${r.no}</text>
      <text class="rname" x="${r.x + 16}" y="${r.y + 46}">${r.name}</text>
      ${small ? `<text class="rnum ${r.hot ? "hot" : ""}" x="${r.x + r.w - 18}" y="${r.y + r.h - 16}" text-anchor="end">${r.num}</text>`
              : `<text class="rnum ${r.hot ? "hot" : ""}" x="${r.x + 16}" y="${r.y + r.h - 34}">${r.num}</text>`}
      <text class="rsub" x="${r.x + 16}" y="${r.y + r.h - 16}">${r.sub}</text></g>`;
  }).join("");
  $$("#floorplan .fp-room").forEach((g) => g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(g.dataset.go); } }));
  $("#planStamp").textContent = "diperbarui " + fmtTime(new Date());
}
function describe(h) {
  const n = `<b>${esc(h.name)}</b>`, who = esc(nameOf(h.by));
  switch (h.type) {
    case "masuk": return `${who} menemukan ${n} (skor ${Number(h.score) || 0})`;
    case "status": return `${who} memindah ${n} ke <b>${LABEL[h.to] || ""}</b>`;
    case "draf": return `${who} menyiapkan draf untuk ${n}`;
    case "followup": return `${who} follow-up H+${h.step === "d3" ? 3 : 7} ke ${n}`;
    case "hapus": return `${who} menghapus ${n}`;
    default: return `${who} · ${n}`;
  }
}
function renderLobi() {
  renderFloorplan();
  const r = reached(Date.now() - 30 * DAY, Date.now() + DAY);
  $("#targets").innerHTML = [["dihubungi", "Prospek dihubungi", 100], ["dibalas", "Balasan", 10], ["meeting", "Meeting", 3], ["deal", "Deal", 1]].map(([k, label, goal]) => {
    const v = r[k].size;
    return `<div class="t-row" title="${label}: ${v} dari target ${goal}"><span>${label}</span><b>${v}<small> / ${goal}</small></b><div class="bar ${v >= goal ? "done" : ""}"><i style="width:${Math.min(100, (v / goal) * 100)}%"></i></div></div>`;
  }).join("");
  const q = queueList().slice(0, 6);
  $("#lobiQueue").innerHTML = q.length ? q.map((p) => `<li data-open="${esc(p.id)}">${scoreBadge(p.score, true)}<div><div class="q-name">${esc(p.name)}</div><div class="q-sub">${esc(p.category)} · ${esc(p.area)}</div></div>${p.website ? "" : '<span class="tag yes">Tanpa web</span>'}</li>`).join("")
    : `<li class="none">Antrian kosong. Pindai area baru di Ruang Radar.</li>`;
  const d = dueList().slice(0, 6);
  $("#lobiFollow").innerHTML = d.length ? d.map(({ p, f }) => `<li data-open="${esc(p.id)}"><span class="tag ${f.late ? "warn" : "yes"}">H+${f.step === "d3" ? 3 : 7}</span><div><div class="q-name">${esc(p.name)}</div><div class="q-sub">${f.late ? "Terlambat sejak " + fmtDate(f.due) : "Hari ini"}</div></div>${pill(p.status)}</li>`).join("")
    : `<li class="none">Tidak ada follow-up jatuh tempo hari ini.</li>`;
  const evs = S.events.slice(0, 14);
  $("#activity").innerHTML = evs.length ? evs.map((h) => `<li><time>${ymd(h.at) === ymd(new Date()) ? fmtTime(h.at) : fmtDate(h.at)}</time><span>${describe(h)}</span></li>`).join("")
    : `<li><time>—</time><span>${S.loaded ? "Belum ada aktivitas. Mulai dari Ruang Radar." : "Memuat data…"}</span></li>`;
}

// ---------------- 02 Radar ----------------
async function addProspects(list, area, type) {
  const existing = new Map(S.prospects.map((x) => [normKey(x), x]));
  const seen = new Set(); let added = 0, dupes = 0, skipped = 0; const out = [];
  for (const raw of list) {
    const r = {
      name: String(raw.name || "").trim().slice(0, 120),
      address: String(raw.address || "").slice(0, 240),
      phone: String(raw.phone || "").replace(/[^\d+ -]/g, "").trim().slice(0, 24),
      website: httpsOnly(raw.website).slice(0, 200),
      reviews: raw.reviews === null || raw.reviews === undefined || raw.reviews === "" || isNaN(Number(raw.reviews)) ? null : Math.max(0, Math.round(Number(raw.reviews))),
      rating: raw.rating ? Math.min(5, Math.max(0, Number(raw.rating) || 0)) || null : null,
      category: String(raw.category || type || "").slice(0, 60),
      mapsUrl: httpsOnly(raw.mapsUrl || raw.source).slice(0, 300),
    };
    if (!r.name) continue;
    const key = normKey(r);
    if (seen.has(key)) { dupes++; continue; }
    seen.add(key);
    if (S.blocked.has(key)) { skipped++; continue; }
    if (existing.has(key)) { dupes++; out.push(existing.get(key)); continue; }
    const { score, reasons } = scoreOf(r, area);
    const p = { id: uid(), key, ...r, area, query: type, score, reasons, status: "belum", owner: S.meId, notes: "", draft: "", caseStudy: null,
      contactedAt: null, followUps: { d3: null, d7: null }, createdAt: new Date().toISOString() };
    await guard(() => S.db.doc("prospects/" + p.id).set(p));
    S.prospects.push(p); existing.set(key, p); out.push(p); added++;
    logEvent(p, "masuk", { score });
  }
  return { out, added, dupes, skipped };
}
function renderResults(list, sources = []) {
  const sorted = [...list].sort((a, b) => b.score - a.score);
  $("#results").innerHTML = (sorted.length ? sorted.map((p, i) => `
    <div class="r-card" data-open="${esc(p.id)}" style="animation-delay:${i * 40}ms">
      ${scoreBadge(p.score)}
      <div><h3>${esc(p.name)}</h3><p class="addr">${esc(p.address)}</p>
        <div class="tags">
          <span class="tag ${p.website ? "no" : "yes"}">${p.website ? "Punya web" : "Tanpa web"}</span>
          <span class="tag ${p.phone ? "yes" : "no"}">${p.phone ? "Ada kontak" : "Tanpa kontak"}</span>
          <span class="tag">${p.reviews === null ? "ulasan ?" : p.reviews + " ulasan"}</span>
          ${p.rating ? `<span class="tag">★ ${esc(p.rating)}</span>` : ""}
        </div></div>${pill(p.status)}</div>`).join("") : `<div class="empty"><b class="display">Nihil</b><p>Tidak ada hasil. Coba area atau kata kunci lain.</p></div>`)
    + (sources.length ? `<ul class="sources">${sources.slice(0, 12).map((s) => httpsOnly(s) ? `<li><a href="${esc(s)}" target="_blank" rel="noopener">${esc(s.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40))}</a></li>` : "").join("")}</ul>` : "");
}

$("#searchForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const type = $("#qType").value.trim(), area = $("#qArea").value.trim();
  if (!type || !area) return;
  if (!S.sample) return toast("AI tidak tersedia di tampilan ini. Pakai tambah manual.", true);
  if (!S.webSearch) return toast("Pencarian web tidak tersedia untuk akunmu. Pakai tambah manual.", true);
  const btn = $("#scanBtn"), form = $(".radar-form");
  btn.disabled = true; btn.textContent = "Memindai…"; form.classList.add("scanning");
  $("#results").innerHTML = `<div class="empty"><span class="typing"><i></i><i></i><i></i></span><p>AI sedang mencari ${esc(type)} di ${esc(area)}. Biasanya 30–90 detik.</p></div>`;
  try {
    const data = await S.sample.json(
      `Cari di web 10 sampai 15 usaha "${type}" yang berlokasi di ${area}, Indonesia. Utamakan usaha kecil/lokal, bukan jaringan besar.\n` +
      `Balas HANYA dengan array JSON. Setiap item: {"name": string, "address": string, "phone": string atau "", "website": string atau "" (kosong jika tidak punya website sendiri; akun Instagram/GoFood/Linktree BUKAN website), "reviews": angka jumlah ulasan Google atau null jika tidak tahu, "rating": angka atau null, "category": string, "source": URL halaman tempat kamu menemukan data ini}.\n` +
      `Jangan mengarang nomor telepon, jumlah ulasan, atau website. Jika tidak yakin, isi "" atau null.`,
      { webSearch: true, modelTier: "default", cache: false });
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    const res = await addProspects(list, area, type);
    $("#resultHead").textContent = `${type} · ${area}`;
    $("#resultStats").textContent = `${res.added} baru · ${res.dupes} sudah ada · ${res.skipped} diblokir`;
    renderResults(res.out, list.map((x) => x.source).filter(Boolean));
    toast(`${res.added} prospek baru masuk pipeline.`);
    renderCounters();
  } catch (err) {
    const msg = { not_granted: "Izin AI ditolak. Muat ulang halaman lalu izinkan.", rate_limited: "Batas pemakaian AI tercapai. Coba lagi nanti.", invalid_json: "Jawaban AI tidak terbaca. Coba pindai lagi.", sampling_disabled: "AI tidak aktif untuk akun ini." }[err?.code] || (err?.message === "readonly" ? "Mode lihat saja." : "Pemindaian gagal. Coba lagi.");
    $("#results").innerHTML = `<div class="empty"><b class="display">Gagal</b><p>${esc(msg)}</p></div>`;
  } finally { btn.disabled = false; btn.textContent = "Mulai pindai"; form.classList.remove("scanning"); }
});
$("#manualForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = (id) => $("#" + id).value.trim();
  if (!v("mName")) return;
  try {
    const res = await addProspects([{ name: v("mName"), category: v("mType"), address: v("mAddr"), phone: v("mPhone"), website: v("mWeb") && !/^https?:/.test(v("mWeb")) ? "https://" + v("mWeb") : v("mWeb"), reviews: v("mReviews") }], v("mArea"), v("mType") || "usaha");
    if (res.added) { toast(`${v("mName")} masuk pipeline.`); $("#manualForm").reset(); renderResults(res.out); }
    else toast(res.skipped ? "Usaha ini ada di daftar jangan-hubungi." : "Usaha ini sudah ada di pipeline.", true);
  } catch {}
});

// ---------------- 03 Pipeline ----------------
function filtered() {
  const q = S.search.toLowerCase();
  const list = S.prospects.filter((p) => (S.filter === "semua" || p.status === S.filter) && (!S.hot || p.score >= 70) &&
    (!q || `${p.name} ${p.area} ${p.category} ${p.address}`.toLowerCase().includes(q)));
  const { key, dir } = S.sort;
  return list.sort((a, b) => {
    const va = key === "status" ? STATUSES.indexOf(a.status) : a[key], vb = key === "status" ? STATUSES.indexOf(b.status) : b[key];
    return (typeof va === "string" ? va.localeCompare(vb) : (va ?? -1) - (vb ?? -1)) * dir;
  });
}
function renderPipeline() {
  const counts = Object.fromEntries(STATUSES.map((s) => [s, S.prospects.filter((p) => p.status === s).length]));
  $("#statusChips").innerHTML = [["semua", "Semua", S.prospects.length], ...STATUSES.map((s) => [s, LABEL[s], counts[s]])]
    .map(([k, l, n]) => `<button data-f="${k}" class="${S.filter === k ? "on" : ""}">${l}<b>${n}</b></button>`).join("");
  $$("th[data-sort]").forEach((th) => th.classList.toggle("sorted", th.dataset.sort === S.sort.key));
  const list = filtered();
  if (S.view === "tabel") {
    $("#tableView").hidden = false; $("#boardView").hidden = true;
    $("#pRows").innerHTML = list.length ? list.map((p) => {
      const f = followState(p);
      const fu = !f ? '<span class="dim">—</span>' : f.step === "selesai" ? '<span class="tag no">Selesai</span>' : `<span class="tag ${f.late ? "warn" : f.today ? "yes" : ""}">H+${f.step === "d3" ? 3 : 7} · ${fmtDate(f.due)}</span>`;
      return `<tr data-open="${esc(p.id)}"><td>${scoreBadge(p.score, true)}</td>
        <td><div class="nm">${esc(p.name)}</div><div class="sub">${esc(p.category)} · ${esc(p.area)}</div></td>
        <td class="mono">${p.phone ? esc(p.phone) : '<span class="dim">—</span>'}</td>
        <td>${p.website ? '<span class="tag no">Ada</span>' : '<span class="tag yes">Belum</span>'}</td>
        <td class="mono">${p.reviews ?? "?"}</td><td>${pill(p.status)}</td>
        <td><span class="avatar sm" title="${esc(nameOf(p.owner))}">${esc(initials(nameOf(p.owner)))}</span></td><td>${fu}</td></tr>`;
    }).join("") : `<tr><td colspan="8"><div class="empty"><b class="display">Lantai sepi</b><p>${S.loaded ? "Tidak ada prospek dengan filter ini." : "Memuat data…"}</p></div></td></tr>`;
  } else {
    $("#tableView").hidden = true; $("#boardView").hidden = false;
    $("#boardView").innerHTML = STATUSES.map((s) => {
      const items = list.filter((p) => p.status === s);
      return `<div class="col" data-status="${s}"><h3>${LABEL[s]}<span>${items.length}</span></h3>${items.map((p) =>
        `<div class="kcard" draggable="true" data-id="${esc(p.id)}" data-open="${esc(p.id)}"><div><b>${esc(p.name)}</b><small>${esc(p.area)}</small></div>${scoreBadge(p.score, true)}</div>`).join("")}</div>`;
    }).join("");
  }
}
$("#statusChips").addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (b) { S.filter = b.dataset.f; renderPipeline(); } });
$("#pSearch").addEventListener("input", (e) => { S.search = e.target.value; renderPipeline(); });
$("#pHot").addEventListener("change", (e) => { S.hot = e.target.checked; renderPipeline(); });
$("#viewSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-view]"); if (!b) return; S.view = b.dataset.view; $$("#viewSeg button").forEach((x) => x.classList.toggle("on", x === b)); renderPipeline(); });
$$("th[data-sort]").forEach((th) => th.addEventListener("click", () => { const k = th.dataset.sort; S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : (k === "name" ? 1 : -1) }; renderPipeline(); }));
const board = $("#boardView");
board.addEventListener("dragstart", (e) => { const c = e.target.closest(".kcard"); if (c) e.dataTransfer.setData("text/plain", c.dataset.id); });
board.addEventListener("dragover", (e) => { const col = e.target.closest(".col"); if (col) { e.preventDefault(); $$(".col", board).forEach((c) => c.classList.toggle("over", c === col)); } });
board.addEventListener("dragleave", (e) => { if (!board.contains(e.relatedTarget)) $$(".col", board).forEach((c) => c.classList.remove("over")); });
board.addEventListener("drop", async (e) => { const col = e.target.closest(".col"); $$(".col", board).forEach((c) => c.classList.remove("over")); if (!col) return; e.preventDefault(); await setStatus(e.dataTransfer.getData("text/plain"), col.dataset.status); });

// ---------------- Aksi prospek ----------------
async function setStatus(id, status) {
  const p = byId(id); if (!p || p.status === status) return;
  if (status === "tolak" && !(await ask(`Tandai ${p.name} sebagai TOLAK?\n\nUsaha ini masuk daftar jangan-hubungi dan tidak akan muncul lagi di pencarian.`, "Tandai tolak"))) return;
  const from = p.status, fields = { status };
  if (status === "dihubungi" && !p.contactedAt) fields.contactedAt = new Date().toISOString();
  try {
    await patch(id, fields);
    if (status === "tolak") S.db.doc("blocklist/" + (p.key || normKey(p))).set({ name: p.name, at: new Date().toISOString() }).catch(() => {});
    logEvent(p, "status", { from, to: status });
    toast(`${p.name} → ${LABEL[status]}`); render();
  } catch {}
}
async function makeDraft(id, onText) {
  const p = byId(id); if (!p) return;
  if (!S.sample) throw { code: "not_granted" };
  const hay = `${p.category} ${p.name}`.toLowerCase();
  const cs = S.cases.find((c) => (c.tags || []).some((t) => hay.includes(String(t).toLowerCase()))) || S.cases[0] || null;
  const facts = { nama_usaha: p.name, kategori: p.category, alamat: p.address, punya_website: Boolean(p.website), jumlah_ulasan: p.reviews, rating: p.rating, catatan_tim: p.notes || "" };
  const { text } = await S.sample(
    "Tulis draf pesan WhatsApp perkenalan pertama dari tim Qubix Technologies (jasa website, aplikasi Android, otomasi AI, dan AI agent) untuk usaha lokal di Indonesia.\n" +
    "Aturan: bahasa Indonesia santai-sopan, maksimal 90 kata, tanpa emoji berlebihan. Sebut satu hal spesifik dari data usaha. Jangan mengarang fakta yang tidak ada di data. " +
    "Jangan menjanjikan kenaikan penjualan, omzet, atau hasil apa pun. Sebut studi kasus hanya jika diberikan, apa adanya. " +
    "Akhiri dengan satu pertanyaan ringan dan kalimat bahwa mereka boleh menolak dan tidak akan dihubungi lagi. Keluarkan hanya isi pesan.\n\n" +
    `Pengirim: ${S.meName || "tim Qubix"}\nData usaha: ${JSON.stringify(facts)}\nStudi kasus: ${cs ? JSON.stringify({ judul: cs.title, layanan: cs.service, hasil: cs.result }) : "tidak ada"}`,
    { cache: false, onText: onText ? ({ text }) => onText(text) : undefined });
  await patch(id, { draft: text.trim(), caseStudy: cs?.title || null });
  logEvent(p, "draf");
  toast("Draf siap. Baca ulang sebelum dikirim.");
}
const draftErr = (e) => toast({ not_granted: "Izin AI ditolak. Muat ulang lalu izinkan.", rate_limited: "Batas pemakaian AI tercapai. Coba lagi nanti.", refused: "AI menolak membuat draf ini." }[e?.code] || "Gagal membuat draf.", true);
function followText(p, step) {
  return step === "d3"
    ? `Halo, menindaklanjuti pesan saya beberapa hari lalu untuk ${p.name}. Kalau ada waktu, saya bisa kirim contoh tampilan singkatnya. Kalau belum perlu, tidak apa-apa, cukup balas "tidak".`
    : `Halo, ini pesan terakhir dari saya soal tawaran untuk ${p.name}. Kalau suatu saat butuh website atau otomasi, silakan hubungi nomor ini. Terima kasih atas waktunya.`;
}
async function copyText(t) { try { await navigator.clipboard.writeText(t); toast("Disalin."); } catch { toast("Browser menolak menyalin. Blok teksnya lalu salin manual.", true); } }

// ---------------- Map prospek ----------------
document.addEventListener("click", (e) => {
  const o = e.target.closest("[data-open]"); if (!o) return;
  const ctl = e.target.closest("button, a, input, textarea, select");
  if (!ctl || ctl === o) openFolder(o.dataset.open);
});
function openFolder(id) { S.openId = id; renderFolder(true); $("#folder").classList.add("open"); $("#folder").setAttribute("aria-hidden", "false"); $("#scrim").hidden = false; }
function closeFolder() { S.openId = null; $("#folder").classList.remove("open"); $("#folder").setAttribute("aria-hidden", "true"); $("#scrim").hidden = true; }
$("#scrim").onclick = closeFolder;
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && S.openId) closeFolder(); });

function renderFolder(force = false) {
  const p = byId(S.openId), el = $("#folder");
  if (!p) return closeFolder();
  if (!force && el.contains(document.activeElement) && document.activeElement.matches("textarea, select, input")) return;
  const f = followState(p);
  const hist = S.events.filter((h) => h.prospectId === p.id).slice(0, 12);
  el.innerHTML = `
    <div class="folder-tab"><span class="eyebrow">Map prospek</span><button class="btn ghost sm" data-close>Tutup</button></div>
    <div class="folder-body">
      <div style="display:flex;gap:14px;align-items:flex-start">${scoreBadge(p.score)}<div style="min-width:0"><h2>${esc(p.name)}</h2><p class="addr">${esc(p.category)} · ${esc(p.address)}</p></div></div>
      <div><p class="eyebrow">Status</p><div class="status-switch">${STATUSES.map((s) => `<button data-status="${s}" class="${p.status === s ? "on" : ""}">${LABEL[s]}</button>`).join("")}</div></div>
      <dl class="kv">
        <dt>Telepon</dt><dd class="mono">${p.phone ? esc(p.phone) : "—"}</dd>
        <dt>Website</dt><dd>${httpsOnly(p.website) ? `<a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.website.replace(/^https?:\/\//, ""))}</a>` : '<span class="tag yes">Belum punya</span>'}</dd>
        <dt>Ulasan</dt><dd class="mono">${p.reviews ?? "tidak diketahui"}${p.rating ? ` · ★ ${esc(p.rating)}` : ""}</dd>
        <dt>Sumber</dt><dd>${httpsOnly(p.mapsUrl) ? `<a href="${esc(p.mapsUrl)}" target="_blank" rel="noopener">Buka sumber</a>` : "—"}</dd>
        <dt>PIC</dt><dd><select class="input" data-owner style="min-height:34px;padding:4px 10px">${teamIds().map((id) => `<option value="${esc(id)}" ${id === p.owner ? "selected" : ""}>${esc(nameOf(id))}</option>`).join("")}</select></dd>
        <dt>Dihubungi</dt><dd>${p.contactedAt ? fmtDate(p.contactedAt) : "—"}${f && f.step !== "selesai" ? ` · follow-up H+${f.step === "d3" ? 3 : 7} pada ${fmtDate(f.due)}` : f ? " · follow-up selesai" : ""}</dd>
      </dl>
      <div><p class="eyebrow">Kenapa skor ${Number(p.score) || 0}</p><ul class="reasons">${(p.reasons || []).map(([l, v]) => `<li>${esc(l)}<b>+${Number(v) || 0}</b></li>`).join("") || "<li>Tidak ada kriteria terpenuhi</li>"}</ul></div>
      <label class="field"><span>Catatan tim</span><textarea class="input" rows="3" data-notes placeholder="mis. pemilik bernama Bu Rina, buka jam 10">${esc(p.notes)}</textarea></label>
      <div class="field"><span>Draf pesan</span><div class="paper"><textarea data-draft placeholder="Belum ada draf. Tekan Buat draf.">${esc(p.draft)}</textarea></div>${p.caseStudy ? `<p class="case-used">Studi kasus dipakai: ${esc(p.caseStudy)}</p>` : ""}</div>
      <div class="actions">
        <button class="btn" data-mkdraft>${p.draft ? "Buat ulang draf" : "Buat draf"}</button>
        <button class="btn ghost" data-copy>Salin</button>
        ${p.phone ? `<a class="btn go" target="_blank" rel="noopener" data-wa href="${waLink(p.phone, p.draft)}">Buka WhatsApp</a>` : ""}
      </div>
      <div><p class="eyebrow" style="margin-bottom:10px">Riwayat</p><ol class="timeline">${hist.map((h) => `<li><time>${fmtDate(h.at)} ${fmtTime(h.at)} · ${esc(nameOf(h.by))}</time>${h.type === "status" ? `${LABEL[h.from] || ""} → ${LABEL[h.to] || ""}` : h.type === "draf" ? "Draf dibuat" : h.type === "followup" ? `Follow-up H+${h.step === "d3" ? 3 : 7}` : h.type === "masuk" ? "Masuk dari Radar" : esc(h.type)}</li>`).join("") || "<li>Belum ada riwayat</li>"}</ol></div>
      <button class="btn danger sm" data-del style="justify-self:start">Hapus dari pipeline</button>
    </div>`;
}
$("#folder").addEventListener("click", async (e) => {
  const p = byId(S.openId); if (!p) return;
  if (e.target.closest("[data-close]")) return closeFolder();
  const st = e.target.closest("[data-status]"); if (st) return setStatus(p.id, st.dataset.status);
  const mk = e.target.closest("[data-mkdraft]");
  if (mk) {
    mk.disabled = true; mk.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    const ta = $("[data-draft]", $("#folder"));
    try { await makeDraft(p.id, (t) => { ta.value = t; }); } catch (er) { draftErr(er); }
    renderFolder(true); return;
  }
  if (e.target.closest("[data-copy]")) return copyText($("[data-draft]", $("#folder")).value);
  if (e.target.closest("[data-wa]") && p.status === "belum") {
    setTimeout(async () => { if (await ask("Pesan sudah terkirim di WhatsApp?\nTandai sebagai Dihubungi supaya follow-up H+3 dijadwalkan.", "Sudah terkirim")) setStatus(p.id, "dihubungi"); }, 700);
    return;
  }
  if (e.target.closest("[data-del]")) {
    if (!(await ask(`Hapus ${p.name} dari pipeline?`, "Hapus"))) return;
    try { await guard(() => S.db.doc("prospects/" + p.id).delete()); logEvent(p, "hapus"); S.prospects = S.prospects.filter((x) => x !== p); closeFolder(); render(); toast("Prospek dihapus."); } catch {}
  }
});
$("#folder").addEventListener("change", async (e) => {
  const p = byId(S.openId); if (!p) return;
  try {
    if (e.target.matches("[data-owner]")) { await patch(p.id, { owner: e.target.value }); toast("PIC diganti."); render(); }
    if (e.target.matches("[data-notes]")) { await patch(p.id, { notes: e.target.value.slice(0, 4000) }); toast("Catatan disimpan."); }
    if (e.target.matches("[data-draft]")) { await patch(p.id, { draft: e.target.value.slice(0, 4000) }); toast("Draf disimpan."); renderFolder(true); }
  } catch {}
});

// ---------------- 04 Meja Pesan ----------------
function renderDesk() {
  const q = queueList();
  if (!q.some((p) => p.id === S.deskId)) S.deskId = q[0]?.id || null;
  $("#deskCount").textContent = `${q.length} prospek`;
  $("#deskQueue").innerHTML = q.length ? q.map((p) => `<li data-desk="${esc(p.id)}" class="${p.id === S.deskId ? "on" : ""}">${scoreBadge(p.score, true)}<div><div class="q-name">${esc(p.name)}</div><div class="q-sub">${esc(p.category)} · ${esc(p.area)}</div></div>${p.draft ? '<span class="tag yes">Draf</span>' : ""}</li>`).join("")
    : `<li class="none">Tidak ada prospek skor ≥ 70 yang belum dihubungi.</li>`;
  const w = $("#deskWork");
  if (w.contains(document.activeElement) && document.activeElement.id === "dkText" && w.dataset.id === S.deskId) return;
  renderDeskWork();
}
function renderDeskWork() {
  const w = $("#deskWork"), p = byId(S.deskId);
  w.dataset.id = S.deskId || "";
  if (!p) { w.innerHTML = `<div class="empty"><b class="display">Meja kosong</b><p>Pilih prospek di kiri untuk menyiapkan pesan.</p></div>`; return; }
  const words = (p.draft || "").trim().split(/\s+/).filter(Boolean).length;
  w.innerHTML = `
    <div class="dw-head">${scoreBadge(p.score)}<div><h2>${esc(p.name)}</h2><p>${esc(p.address)}</p></div></div>
    <div class="facts"><span class="tag ${p.website ? "no" : "yes"}">${p.website ? "Punya web" : "Tanpa web"}</span><span class="tag">${p.reviews ?? "?"} ulasan</span><span class="tag">${esc(p.category)}</span>${p.phone ? `<span class="tag yes">${esc(p.phone)}</span>` : '<span class="tag warn">Tanpa nomor</span>'}</div>
    <div class="actions" style="margin-bottom:12px"><button class="btn" id="dkDraft">${p.draft ? "Buat ulang dengan AI" : "Buat draf dengan AI"}</button></div>
    <div class="paper"><textarea id="dkText" placeholder="Draf muncul di sini. Kamu bisa langsung mengedit.">${esc(p.draft)}</textarea><span class="wc" id="dkWc">${words} kata</span></div>
    ${p.caseStudy ? `<p class="case-used">Studi kasus dipakai: <b>${esc(p.caseStudy)}</b></p>` : ""}
    <div class="checks">
      <label><input type="checkbox" class="dkc"> Saya sudah membaca ulang pesan ini dan faktanya benar.</label>
      <label><input type="checkbox" class="dkc"> Tidak ada janji hasil penjualan, dan ada pilihan untuk menolak.</label>
    </div>
    <div class="actions">
      <button class="btn ghost" id="dkCopy">Salin</button>
      ${p.phone ? `<a class="btn go" id="dkWa" target="_blank" rel="noopener" href="${waLink(p.phone, p.draft)}">Buka WhatsApp</a>` : ""}
      <button class="btn" id="dkSent">Tandai sudah dikirim</button>
      <button class="btn ghost" data-open="${esc(p.id)}">Buka map</button>
    </div>`;
  const gate = () => {
    const ok = $$(".dkc", w).every((c) => c.checked) && $("#dkText").value.trim().length > 10;
    ["#dkWa", "#dkSent", "#dkCopy"].forEach((s) => { const el = $(s, w); if (!el) return; el.toggleAttribute("disabled", !ok); el.style.pointerEvents = ok ? "" : "none"; el.style.opacity = ok ? "" : ".45"; });
  };
  gate();
  $$(".dkc", w).forEach((c) => c.addEventListener("change", gate));
  $("#dkText").addEventListener("input", (e) => {
    $("#dkWc").textContent = e.target.value.trim().split(/\s+/).filter(Boolean).length + " kata";
    const wa = $("#dkWa"); if (wa) wa.href = waLink(p.phone, e.target.value);
    $$(".dkc", w).forEach((c) => (c.checked = false)); gate();
  });
  $("#dkText").addEventListener("change", (e) => patch(p.id, { draft: e.target.value.slice(0, 4000) }).catch(() => {}));
  $("#dkDraft").onclick = async (e) => {
    e.target.disabled = true; e.target.innerHTML = '<span class="typing"><i></i><i></i><i></i></span> Menulis…';
    const ta = $("#dkText"); ta.placeholder = "Claude sedang berpikir…";
    try { await makeDraft(p.id, (t) => { ta.value = t; }); } catch (er) { draftErr(er); }
    renderDeskWork();
  };
  $("#dkCopy").onclick = () => copyText($("#dkText").value);
  $("#dkSent").onclick = async () => {
    try {
      await patch(p.id, { draft: $("#dkText").value.slice(0, 4000) });
      await setStatus(p.id, "dihubungi");
      S.deskId = queueList()[0]?.id || null; render();
    } catch {}
  };
}
$("#deskQueue").addEventListener("click", (e) => { const li = e.target.closest("[data-desk]"); if (li) { S.deskId = li.dataset.desk; renderDesk(); } });

// ---------------- 05 Follow-up ----------------
function renderFollow() {
  const items = S.prospects.map((p) => ({ p, f: followState(p) })).filter((x) => x.f);
  const t = ymd(new Date());
  const lanes = [
    { k: "late", title: "Terlambat", list: items.filter((x) => x.f.step !== "selesai" && x.f.late) },
    { k: "today", title: "Hari ini", list: items.filter((x) => x.f.step !== "selesai" && x.f.today) },
    { k: "soon", title: "Mendatang", list: items.filter((x) => x.f.step !== "selesai" && x.f.due > t).sort((a, b) => a.f.due.localeCompare(b.f.due)) },
    { k: "done", title: "Selesai · berhenti", list: items.filter((x) => x.f.step === "selesai") },
  ];
  $("#lanes").innerHTML = lanes.map((l) => `
    <div class="plate lane ${l.k}"><h3>${l.title}<b>${l.list.length}</b></h3>
      ${l.list.map(({ p, f }) => f.step === "selesai"
        ? `<div class="fcard"><b data-open="${esc(p.id)}">${esc(p.name)}</b><small>H+3 dan H+7 sudah dikirim. Tidak dihubungi lagi.</small><div class="actions"><button class="btn sm" data-fs="${esc(p.id)}" data-to="dibalas">Dibalas</button><button class="btn ghost sm" data-fs="${esc(p.id)}" data-to="tolak">Tutup</button></div></div>`
        : `<div class="fcard"><b data-open="${esc(p.id)}">${esc(p.name)}</b><small>H+${f.step === "d3" ? 3 : 7} · ${fmtDate(f.due)} · dihubungi ${fmtDate(p.contactedAt)}</small>
            <div class="actions">${p.phone ? `<a class="btn go sm" target="_blank" rel="noopener" href="${waLink(p.phone, followText(p, f.step))}">WhatsApp</a>` : ""}
              <button class="btn sm" data-fu="${esc(p.id)}" data-step="${f.step}">Sudah</button><button class="btn ghost sm" data-fs="${esc(p.id)}" data-to="dibalas">Dibalas</button></div></div>`).join("") || '<p class="small dim">Kosong.</p>'}
    </div>`).join("");
}
$("#lanes").addEventListener("click", async (e) => {
  const fu = e.target.closest("[data-fu]");
  if (fu) {
    const p = byId(fu.dataset.fu); if (!p) return;
    try { await patch(p.id, { followUps: { ...(p.followUps || {}), [fu.dataset.step]: new Date().toISOString() } }); logEvent(p, "followup", { step: fu.dataset.step }); toast(`Follow-up ${p.name} dicatat.`); render(); } catch {}
  }
  const fs = e.target.closest("[data-fs]"); if (fs) setStatus(fs.dataset.fs, fs.dataset.to);
});

// ---------------- 06 Rapat ----------------
function weekData(offset) {
  const from = startOfWeek(offset), to = from + 7 * DAY;
  const evs = S.events.filter((h) => { const t = new Date(h.at).getTime(); return t >= from && t < to; });
  const r = reached(from, to), people = {}, byType = {};
  for (const h of evs) {
    const row = (people[h.by] ||= { masuk: 0, dihubungi: 0, dibalas: 0, meeting: 0, deal: 0, followup: 0 });
    if (h.type === "masuk") row.masuk++;
    if (h.type === "followup") row.followup++;
    if (h.type === "status" && row[h.to] !== undefined) row[h.to]++;
  }
  for (const id of r.dihubungi) {
    const p = byId(id); const k = p ? `${p.query || p.category} · ${String(p.area || "").split(",")[0]}` : "(dihapus)";
    const row = (byType[k] ||= { kontak: 0, balas: 0 }); row.kontak++; if (r.dibalas.has(id)) row.balas++;
  }
  return { from, to, r, people, byType, found: evs.filter((h) => h.type === "masuk").length, fups: evs.filter((h) => h.type === "followup").length, tolak: evs.filter((h) => h.type === "status" && h.to === "tolak").length };
}
function renderReport() {
  const w = weekData(S.week), prev = weekData(S.week + 1);
  const n = (k) => w.r[k].size, pn = (k) => prev.r[k].size;
  const delta = (a, b) => { const d = a - b; return d === 0 ? "sama dgn minggu sebelumnya" : `${d > 0 ? "+" : ""}${d} dari minggu sebelumnya`; };
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const range = `${fmtDate(w.from)} – ${fmtDate(w.to - DAY)}`;
  const maxF = Math.max(1, n("dihubungi"));
  const ppl = Object.entries(w.people), types = Object.entries(w.byType).sort((a, b) => b[1].kontak - a[1].kontak);
  const sum = [
    `Periode ${range}: tim menemukan ${w.found} prospek baru dan menghubungi ${n("dihubungi")} usaha.`,
    n("dihubungi") ? `${n("dibalas")} membalas (${pct(n("dibalas"), n("dihubungi"))}%), ${n("meeting")} sampai meeting, ${n("deal")} deal.` : `Belum ada prospek yang dihubungi di periode ini.`,
    `${w.fups} follow-up terkirim, ${w.tolak} usaha menolak dan masuk daftar jangan-hubungi.`,
    types[0] ? `Segmen paling aktif: ${types[0][0]} (${types[0][1].kontak} dihubungi, ${types[0][1].balas} balas).` : "",
  ].filter(Boolean);
  S.reportText = `LAPORAN MINGGUAN QUBIX HQ (${range})\n\n` + sum.join("\n");
  $("#report").innerHTML = `
    ${[["Dihubungi", "dihubungi"], ["Dibalas", "dibalas"], ["Meeting", "meeting"], ["Deal", "deal"]].map(([l, k]) => `<div class="plate kpi"><p class="eyebrow">${l}</p><div class="big">${n(k)}</div><p class="delta">${delta(n(k), pn(k))}</p></div>`).join("")}
    <div class="plate funnel"><div class="card-head"><p class="eyebrow">Corong · ${range}</p></div>
      ${STAGES.map((k) => `<div class="f-row" title="${LABEL[k]}: ${n(k)}"><span>${LABEL[k]}</span><div class="bar"><i style="width:${(n(k) / maxF) * 100}%"></i></div><b>${n(k)} <small>${k === "dihubungi" ? "" : pct(n(k), n("dihubungi")) + "%"}</small></b></div>`).join("")}
      <p class="foot-note">Persentase dihitung dari jumlah yang dihubungi di periode ini.</p></div>
    <div class="plate summary"><div class="card-head"><p class="eyebrow">Ringkasan untuk rapat</p></div>${sum.map((s) => `<p>${esc(s)}</p>`).join("")}</div>
    <div class="plate people"><div class="card-head"><p class="eyebrow">Per anggota tim</p></div>
      <table><thead><tr><th>Nama</th><th>Temuan</th><th>Kontak</th><th>Follow-up</th><th>Balas</th><th>Meeting</th><th>Deal</th></tr></thead>
      <tbody>${ppl.length ? ppl.map(([id, r]) => `<tr><td>${esc(nameOf(id))}</td><td>${r.masuk}</td><td>${r.dihubungi}</td><td>${r.followup}</td><td>${r.dibalas}</td><td>${r.meeting}</td><td>${r.deal}</td></tr>`).join("") : '<tr><td colspan="7" class="dim">Belum ada aktivitas.</td></tr>'}</tbody></table></div>
    <div class="plate breakdown"><div class="card-head"><p class="eyebrow">Per jenis usaha &amp; area</p></div>
      <table><thead><tr><th>Segmen</th><th>Dihubungi</th><th>Balas</th><th>Rasio</th></tr></thead>
      <tbody>${types.length ? types.map(([k, r]) => `<tr><td>${esc(k)}</td><td>${r.kontak}</td><td>${r.balas}</td><td>${pct(r.balas, r.kontak)}%</td></tr>`).join("") : '<tr><td colspan="4" class="dim">Belum ada data.</td></tr>'}</tbody></table></div>`;
}
$("#weekSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-week]"); if (!b) return; S.week = +b.dataset.week; $$("#weekSeg button").forEach((x) => x.classList.toggle("on", x === b)); renderReport(); });
$("#copyReport").onclick = () => copyText(S.reportText || "");

// ---------------- 07 Arsip ----------------
function renderCases() {
  $("#doorSettings").hidden = !S.isOwner;
  if (S.editingCases && $("#cases").contains(document.activeElement)) return;
  $("#cases").innerHTML = S.cases.map((c) => `
    <div class="plate case" data-id="${esc(c.id)}">
      <label class="field"><span>Judul proyek</span><input class="input" data-k="title" value="${esc(c.title)}"></label>
      <div class="two"><label class="field"><span>Klien</span><input class="input" data-k="client" value="${esc(c.client)}"></label>
        <label class="field"><span>Layanan</span><input class="input" data-k="service" value="${esc(c.service)}" placeholder="Website / APK / Otomasi / AI agent"></label></div>
      <label class="field"><span>Hasil nyata</span><textarea class="input" rows="3" data-k="result">${esc(c.result)}</textarea></label>
      <label class="field"><span>Tag (pisah koma)</span><input class="input" data-k="tags" value="${esc((c.tags || []).join(", "))}"></label>
      <button class="btn danger sm" data-rm="${esc(c.id)}" style="justify-self:start">Hapus</button>
    </div>`).join("") || `<div class="plate empty"><b class="display">Arsip kosong</b><p>Tambahkan studi kasus pertama. AI hanya menyebut studi kasus yang ada di sini.</p></div>`;
}
$("#cases").addEventListener("input", () => (S.editingCases = true));
$("#addCase").onclick = () => { S.cases = [...S.cases, { id: uid(), title: "", client: "", service: "", result: "", tags: [], _new: true }]; S.editingCases = false; renderCases(); };
$("#cases").addEventListener("click", async (e) => {
  const rm = e.target.closest("[data-rm]"); if (!rm) return;
  if (!(await ask("Hapus studi kasus ini?", "Hapus"))) return;
  try { await guard(() => S.db.doc("cases/" + rm.dataset.rm).delete()); S.cases = S.cases.filter((c) => c.id !== rm.dataset.rm); renderCases(); renderCounters(); } catch {}
});
$("#saveCases").onclick = async () => {
  const cards = $$("#cases .case");
  try {
    for (const el of cards) {
      const g = (k) => $(`[data-k="${k}"]`, el).value.trim();
      if (!g("title")) continue;
      const c = { title: g("title").slice(0, 120), client: g("client").slice(0, 120), service: g("service").slice(0, 60), result: g("result").slice(0, 400),
        tags: g("tags").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 12), updatedAt: new Date().toISOString() };
      await guard(() => S.db.doc("cases/" + el.dataset.id).set(c));
    }
    S.editingCases = false; toast("Arsip disimpan.");
  } catch {}
};
$("#saveCode").onclick = async () => {
  const code = $("#newCode").value;
  if (code.length < 8) return toast("Kode minimal 8 karakter.", true);
  if (!(await ask("Ganti kode akses tim?\nSemua anggota perlu kode baru saat masuk berikutnya.", "Ganti kode"))) return;
  const salt = uid();
  try {
    await S.db.doc("config/akses").set({ salt, hash: await sha256(salt + code), setAt: new Date().toISOString() });
    cfg = { salt, hash: await sha256(salt + code) };
    try { sessionStorage.setItem(unlockKey(), "1"); } catch {}
    $("#newCode").value = ""; toast("Kode akses diganti. Bagikan kode baru ke tim.");
  } catch { toast("Gagal mengganti kode.", true); }
};

// ================= Koneksi =================
function showWriteState() {
  $("#readonly").hidden = S.canWrite;
  $("#sysWr").className = "led " + (S.canWrite ? "on" : "warn");
  $("#sysWrTxt").textContent = S.canWrite ? "AKTIF" : "LIHAT";
}
function subscribe() {
  const db = S.db;
  const t = setTimeout(() => { if (!S.loaded) toast("Data lambat dimuat. Periksa koneksi.", true); }, 10000);
  db.collection("prospects").onSnapshot((snap) => {
    S.prospects = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (!snap.metadata.fromCache) { S.loaded = true; clearTimeout(t); }
    scheduleRender();
  }, () => { $("#sysDb").className = "led off"; $("#sysDbTxt").textContent = "PUTUS"; });
  db.collection("events").orderBy("at", "desc").limit(1000).onSnapshot((snap) => { S.events = snap.docs.map((d) => ({ id: d.id, ...d.data() })); scheduleRender(); }, () => {});
  db.collection("cases").onSnapshot((snap) => {
    S.cases = [...snap.docs.map((d) => ({ id: d.id, ...d.data() })), ...S.cases.filter((c) => c._new && !snap.docs.some((d) => d.id === c.id))];
    scheduleRender();
  }, () => {});
  db.collection("blocklist").onSnapshot((snap) => { S.blocked = new Set(snap.docs.map((d) => d.id)); }, () => {});
}

(async () => {
  const [db, user, sample] = await Promise.all([claude.use("db"), claude.use("user"), claude.use("sample")]);
  S.db = db; S.user = user; S.sample = sample;
  if (!db) {
    $("#whoName").textContent = "Tidak terhubung";
    gateBody(`<p class="gate-note">Gedung hanya bisa dibuka lewat link claude.ai, dalam keadaan login, oleh akun yang diundang pemilik.</p>`);
    return;
  }
  if (user) {
    try {
      const me = await user.me(); S.meId = me?.id || (await user.id()); S.meName = me?.name || "";
      S.isOwner = (await user.isOwner()) ?? false;
      const cw = await user.can("data.write"); S.canWrite = cw !== false;
    } catch {}
  }
  if (!S.meId) S.meId = "tamu";
  $("#whoName").textContent = S.meName || "Anggota tim";
  $("#whoAv").textContent = initials(S.meName || "?");
  $("#meName").textContent = S.meName || "Anggota tim";
  $("#meAvatar").textContent = initials(S.meName || "?");
  $("#sysDb").className = "led on"; $("#sysDbTxt").textContent = "ONLINE";
  if (sample) { try { S.webSearch = Boolean((await sample.limits())?.webSearch); } catch {} }
  $("#sysAi").className = "led " + (sample ? (S.webSearch ? "on" : "warn") : "off");
  $("#sysAiTxt").textContent = sample ? (S.webSearch ? "AKTIF" : "TANPA WEB") : "MATI";
  showWriteState();

  try { const c = await S.db.doc("config/akses").get(); cfg = c.exists ? c.data() : null; } catch { cfg = null; }
  subscribe();
  let ok = false; try { ok = cfg && sessionStorage.getItem(unlockKey()) === "1"; } catch {}
  if (ok) { $("#scene").hidden = true; $("#hq").hidden = false; go(location.hash.slice(1) || "lobi"); return; }
  if (!cfg) {
    if (S.isOwner) showGateSetup();
    else gateBody(`<p class="gate-note">Pemilik gedung belum memasang kode akses. Hubungi pemilik.</p>`);
  } else showGateLogin();
})();
}
