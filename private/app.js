(() => {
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
const waNumber = (phone) => {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.startsWith("0")) d = "62" + d.slice(1);
  return d;
};
const waLink = (phone, text) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text || "")}`;
const scoreBadge = (s, sm = false) => `<div class="score ${s >= 70 ? "hot" : s >= 40 ? "mid" : ""} ${sm ? "sm" : ""}" style="--v:${s}" title="Skor ${s} dari 100"><span>${s}</span></div>`;
const pill = (s) => `<span class="pill s-${s}">${LABEL[s] || s}</span>`;

let toastT;
function toast(text, err = false) {
  const t = $("#toast"); t.textContent = text; t.className = "toast show" + (err ? " err" : "");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2800);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "Content-Type": "application/json", "X-QHQ": "1", ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) { location.replace("/"); throw new Error("Sesi berakhir"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Gagal (${res.status})`);
  return data;
}

// ================= State =================
const S = {
  me: null, prospects: [], history: [], cases: [],
  room: "lobi", filter: "semua", search: "", hot: false, sort: { key: "score", dir: -1 }, view: "tabel",
  deskId: null, week: 0, openId: null,
};
const byId = (id) => S.prospects.find((p) => p.id === id);
function upsert(p) { const i = S.prospects.findIndex((x) => x.id === p.id); if (i >= 0) S.prospects[i] = p; else S.prospects.push(p); }

async function loadState() {
  const d = await api("/api/state");
  S.prospects = d.prospects; S.history = d.history; S.cases = d.cases;
}
async function refreshMe() {
  S.me = await api("/api/me");
  $("#meName").textContent = S.me.name;
  $("#meAvatar").textContent = initials(S.me.name);
  const photo = `/assets/tim/${encodeURIComponent(S.me.name.toLowerCase())}.jpg`;
  const img = new Image();
  img.onload = () => { $("#meAvatar").style.backgroundImage = `url("${photo}")`; $("#meAvatar").textContent = ""; };
  img.src = photo;
  $("#sysPlaces").className = "led " + (S.me.placesLive ? "on" : "warn");
  $("#sysPlacesTxt").textContent = S.me.placesLive ? "LIVE" : "DEMO";
  $("#sysAi").className = "led " + (S.me.aiLive ? "on" : "warn");
  $("#sysAiTxt").textContent = S.me.aiLive ? "LIVE" : "TEMPLATE";
  $("#sysQuota").textContent = `${S.me.usage.used}/${S.me.usage.limit}`;
}

// ================= Turunan data =================
function followState(p) {
  if (p.status !== "dihubungi" || !p.contactedAt) return null;
  const f = p.followUps || {};
  if (f.d3 && f.d7) return { step: "selesai" };
  const step = f.d3 ? "d7" : "d3";
  const due = ymd(addDays(p.contactedAt, step === "d3" ? 3 : 7));
  const t = ymd(new Date());
  return { step, due, late: due < t, today: due === t };
}
const queueList = () => S.prospects.filter((p) => p.status === "belum" && p.score >= 70).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
const dueList = () => S.prospects.map((p) => ({ p, f: followState(p) })).filter((x) => x.f && x.f.step !== "selesai" && (x.f.late || x.f.today));

// Siapa saja yang sampai tahap X dalam rentang waktu (tahap lebih tinggi ikut menghitung tahap sebelumnya)
function reached(from, to) {
  const sets = Object.fromEntries(STAGES.map((s) => [s, new Set()]));
  for (const h of S.history) {
    if (h.type !== "status") continue;
    const t = new Date(h.at).getTime();
    if (t < from || t >= to) continue;
    const idx = STAGES.indexOf(h.to);
    for (let i = 0; i <= idx; i++) sets[STAGES[i]].add(h.prospectId);
  }
  return sets;
}

// ================= Navigasi ruangan =================
const ROOMS = { lobi: "01", radar: "02", pipeline: "03", pesan: "04", followup: "05", rapat: "06", arsip: "07" };
function go(room) {
  if (!ROOMS[room]) room = "lobi";
  S.room = room;
  $$(".room").forEach((r) => (r.hidden = r.id !== "room-" + room));
  $$("#floors button").forEach((b) => b.classList.toggle("on", b.dataset.go === room));
  const sec = $("#room-" + room);
  $("#floorNo").textContent = sec.dataset.no;
  $("#floorEyebrow").textContent = "Lantai " + sec.dataset.no;
  $("#floorTitle").textContent = sec.dataset.title;
  $(".lift").classList.remove("open");
  if (location.hash !== "#" + room) history.pushState(null, "", "#" + room);
  render();
  window.scrollTo({ top: 0 });
}
document.addEventListener("click", (e) => {
  const g = e.target.closest("[data-go]");
  if (g) { e.preventDefault(); go(g.dataset.go); }
});
window.addEventListener("hashchange", () => { const r = location.hash.slice(1); if (r !== S.room) go(r); });
$("#menuBtn").onclick = () => $(".lift").classList.toggle("open");
$("#logout").onclick = async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); location.replace("/"); };

function tickClock() {
  const d = new Date();
  $("#clock").textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  $("#date").textContent = `${HARI[d.getDay()]}, ${d.getDate()} ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
}

// ================= Render utama =================
function render() {
  renderCounters();
  ({ lobi: renderLobi, radar: () => {}, pipeline: renderPipeline, pesan: renderDesk, followup: renderFollow, rapat: renderReport, arsip: renderCases })[S.room]?.();
  if (S.openId) renderFolder();
}

function renderCounters() {
  const set = (id, v, hot = false) => { const el = $("#n-" + id); el.textContent = v || ""; el.classList.toggle("hot", hot && v > 0); };
  const active = S.prospects.filter((p) => !["tolak", "deal"].includes(p.status)).length;
  set("pipeline", active);
  set("pesan", queueList().length, true);
  set("followup", dueList().length, true);
  set("arsip", S.cases.length);

  // Papan absen: aktivitas terakhir tiap anggota
  const last = {};
  for (const h of S.history) last[h.by] = h.at;
  $("#team").innerHTML = (S.me?.team || []).map((n) => {
    const isMe = n === S.me.name;
    const recent = last[n] && Date.now() - new Date(last[n]) < 30 * 60e3;
    return `<li><span class="led ${isMe || recent ? "on" : ""}"></span>${esc(n)}<b>${isMe ? "di gedung" : last[n] ? ago(last[n]) : "—"}</b></li>`;
  }).join("");
}

// ---------------- 01 Lobi ----------------
function chamfer(x, y, w, h, c = 12) { return `M${x + c},${y}H${x + w}V${y + h - c}L${x + w - c},${y + h}H${x}V${y + c}Z`; }
function renderFloorplan() {
  const q = queueList().length, due = dueList().length;
  const active = S.prospects.filter((p) => !["tolak", "deal"].includes(p.status)).length;
  const weekStart = startOfWeek(0);
  const dealsWeek = reached(weekStart, Date.now() + DAY).deal.size;
  const rooms = [
    { id: "radar", no: "02", name: "Ruang Radar", x: 20, y: 20, w: 250, h: 190, num: S.me?.usage.used ?? 0, sub: "pencarian hari ini" },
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
    followup: (r) => `<rect class="fp-desk" x="${r.x + 150}" y="${r.y + 26}" width="56" height="26"/>`,
    rapat: (r) => `<ellipse class="fp-desk" cx="${r.x + 172}" cy="${r.y + 50}" rx="36" ry="18"/>`,
  };
  const corridor = `<path class="fp-corr" d="M280,20V460M640,20V460M280,280H640"/>`;
  $("#floorplan").innerHTML = corridor + rooms.map((r) => {
    const small = r.h < 120;
    return `
    <g class="fp-room" data-go="${r.id}" tabindex="0" role="button" aria-label="${r.name}: ${r.num} ${r.sub}">
      <path class="wall" d="${chamfer(r.x, r.y, r.w, r.h)}"/>
      ${small ? "" : furn[r.id](r)}
      <text class="rno" x="${r.x + 16}" y="${r.y + 26}">L${r.no}</text>
      <text class="rname" x="${r.x + 16}" y="${r.y + 46}">${r.name}</text>
      ${small
        ? `<text class="rnum ${r.hot ? "hot" : ""}" x="${r.x + r.w - 18}" y="${r.y + r.h - 16}" text-anchor="end">${r.num}</text>`
        : `<text class="rnum ${r.hot ? "hot" : ""}" x="${r.x + 16}" y="${r.y + r.h - 34}">${r.num}</text>`}
      <text class="rsub" x="${r.x + 16}" y="${r.y + r.h - 16}">${r.sub}</text>
    </g>`;
  }).join("");
  $$("#floorplan .fp-room").forEach((g) => g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(g.dataset.go); } }));
  $("#planStamp").textContent = "diperbarui " + fmtTime(new Date());
}

function renderLobi() {
  renderFloorplan();

  const r = reached(Date.now() - 30 * DAY, Date.now() + DAY);
  const goals = [["dihubungi", "Prospek dihubungi", 100], ["dibalas", "Balasan", 10], ["meeting", "Meeting", 3], ["deal", "Deal", 1]];
  $("#targets").innerHTML = goals.map(([k, label, goal]) => {
    const v = r[k].size, pct = Math.min(100, (v / goal) * 100);
    return `<div class="t-row" title="${label}: ${v} dari target ${goal}"><span>${label}</span><b>${v}<small> / ${goal}</small></b><div class="bar ${v >= goal ? "done" : ""}"><i style="width:${pct}%"></i></div></div>`;
  }).join("");

  const q = queueList().slice(0, 6);
  $("#lobiQueue").innerHTML = q.length ? q.map((p) => `<li data-open="${p.id}">${scoreBadge(p.score, true)}<div><div class="q-name">${esc(p.name)}</div><div class="q-sub">${esc(p.category)} · ${esc(p.area)}</div></div>${p.website ? "" : '<span class="tag yes">Tanpa web</span>'}</li>`).join("")
    : `<li class="none">Antrian kosong. Pindai area baru di Ruang Radar.</li>`;

  const d = dueList().slice(0, 6);
  $("#lobiFollow").innerHTML = d.length ? d.map(({ p, f }) => `<li data-open="${p.id}"><span class="tag ${f.late ? "warn" : "yes"}">H+${f.step === "d3" ? 3 : 7}</span><div><div class="q-name">${esc(p.name)}</div><div class="q-sub">${f.late ? "Terlambat sejak " + fmtDate(f.due) : "Hari ini"}</div></div>${pill(p.status)}</li>`).join("")
    : `<li class="none">Tidak ada follow-up jatuh tempo hari ini.</li>`;

  const evs = S.history.slice(-14).reverse();
  const describe = (h) => {
    const n = `<b>${esc(h.name)}</b>`;
    switch (h.type) {
      case "masuk": return `${esc(h.by)} menemukan ${n} (skor ${h.score})`;
      case "status": return `${esc(h.by)} memindah ${n} ke <b>${LABEL[h.to]}</b>`;
      case "draf": return `${esc(h.by)} menyiapkan draf untuk ${n}`;
      case "followup": return `${esc(h.by)} follow-up H+${h.step === "d3" ? 3 : 7} ke ${n}`;
      case "hapus": return `${esc(h.by)} menghapus ${n}`;
      default: return `${esc(h.by)} · ${n}`;
    }
  };
  $("#activity").innerHTML = evs.length ? evs.map((h) => `<li><time>${ymd(h.at) === ymd(new Date()) ? fmtTime(h.at) : fmtDate(h.at)}</time><span>${describe(h)}</span></li>`).join("")
    : `<li><time>—</time><span>Belum ada aktivitas. Mulai dari Ruang Radar.</span></li>`;
}

// ---------------- 02 Radar ----------------
$("#searchForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const type = $("#qType").value.trim(), area = $("#qArea").value.trim();
  if (!type || !area) return;
  const btn = $("#scanBtn"), form = $("#searchForm");
  btn.disabled = true; btn.textContent = "Memindai…"; form.classList.add("scanning");
  $("#results").innerHTML = `<div class="empty"><span class="typing"><i></i><i></i><i></i></span><p>Memindai ${esc(type)} di ${esc(area)}…</p></div>`;
  try {
    const d = await api("/api/search", { method: "POST", body: { type, area } });
    d.results.forEach(upsert);
    await loadState(); await refreshMe();
    $("#resultHead").textContent = `${type} · ${area}`;
    $("#resultStats").textContent = `${d.added} baru · ${d.dupes} sudah ada · ${d.skipped} diblokir`;
    const list = [...d.results].sort((a, b) => b.score - a.score);
    $("#results").innerHTML = (d.demo ? `<div class="demo-banner">MODE DEMO: data contoh, bukan usaha asli. Isi GOOGLE_PLACES_KEY di .env untuk data nyata.</div>` : "") +
      (list.length ? list.map((p, i) => `
        <div class="r-card" data-open="${p.id}" style="animation-delay:${i * 40}ms">
          ${scoreBadge(p.score)}
          <div><h3>${esc(p.name)}</h3><p class="addr">${esc(p.address)}</p>
            <div class="tags">
              <span class="tag ${p.website ? "no" : "yes"}">${p.website ? "Punya web" : "Tanpa web"}</span>
              <span class="tag ${p.phone ? "yes" : "no"}">${p.phone ? "Ada kontak" : "Tanpa kontak"}</span>
              <span class="tag">${p.reviews} ulasan</span>
              ${p.rating ? `<span class="tag">★ ${p.rating}</span>` : ""}
            </div></div>
          ${pill(p.status)}
        </div>`).join("") : `<div class="empty"><b class="display">Nihil</b><p>Tidak ada hasil. Coba area atau kata kunci lain.</p></div>`);
    toast(`${d.added} prospek baru masuk pipeline.`);
    renderCounters();
  } catch (err) {
    $("#results").innerHTML = `<div class="empty"><b class="display">Gagal</b><p>${esc(err.message)}</p></div>`;
    toast(err.message, true);
  } finally {
    btn.disabled = false; btn.textContent = "Mulai pindai"; form.classList.remove("scanning");
  }
});

// ---------------- 03 Pipeline ----------------
function filtered() {
  const q = S.search.toLowerCase();
  const list = S.prospects.filter((p) =>
    (S.filter === "semua" || p.status === S.filter) &&
    (!S.hot || p.score >= 70) &&
    (!q || `${p.name} ${p.area} ${p.category} ${p.address}`.toLowerCase().includes(q)));
  const { key, dir } = S.sort;
  return list.sort((a, b) => {
    const va = key === "status" ? STATUSES.indexOf(a.status) : a[key], vb = key === "status" ? STATUSES.indexOf(b.status) : b[key];
    return (typeof va === "string" ? va.localeCompare(vb) : (va ?? 0) - (vb ?? 0)) * dir;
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
      const fu = !f ? '<span class="dim">—</span>' : f.step === "selesai" ? '<span class="tag no">Selesai</span>'
        : `<span class="tag ${f.late ? "warn" : f.today ? "yes" : ""}">H+${f.step === "d3" ? 3 : 7} · ${fmtDate(f.due)}</span>`;
      return `<tr data-open="${p.id}">
        <td>${scoreBadge(p.score, true)}</td>
        <td><div class="nm">${esc(p.name)}</div><div class="sub">${esc(p.category)} · ${esc(p.area)}</div></td>
        <td class="mono">${p.phone ? esc(p.phone) : '<span class="dim">—</span>'}</td>
        <td>${p.website ? '<span class="tag no">Ada</span>' : '<span class="tag yes">Belum</span>'}</td>
        <td class="mono">${p.reviews}</td>
        <td>${pill(p.status)}</td>
        <td><span class="avatar sm" title="${esc(p.owner)}">${initials(p.owner)}</span></td>
        <td>${fu}</td></tr>`;
    }).join("") : `<tr><td colspan="8"><div class="empty"><b class="display">Lantai sepi</b><p>Tidak ada prospek dengan filter ini.</p></div></td></tr>`;
  } else {
    $("#tableView").hidden = true; $("#boardView").hidden = false;
    $("#boardView").innerHTML = STATUSES.map((s) => {
      const items = list.filter((p) => p.status === s);
      return `<div class="col" data-status="${s}"><h3>${LABEL[s]}<span>${items.length}</span></h3>${items.map((p) =>
        `<div class="kcard" draggable="true" data-id="${p.id}" data-open="${p.id}"><div><b>${esc(p.name)}</b><small>${esc(p.area)}</small></div>${scoreBadge(p.score, true)}</div>`).join("")}</div>`;
    }).join("");
  }
}
$("#statusChips").addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (b) { S.filter = b.dataset.f; renderPipeline(); } });
$("#pSearch").addEventListener("input", (e) => { S.search = e.target.value; renderPipeline(); });
$("#pHot").addEventListener("change", (e) => { S.hot = e.target.checked; renderPipeline(); });
$("#viewSeg").addEventListener("click", (e) => {
  const b = e.target.closest("[data-view]"); if (!b) return;
  S.view = b.dataset.view; $$("#viewSeg button").forEach((x) => x.classList.toggle("on", x === b)); renderPipeline();
});
$$("th[data-sort]").forEach((th) => th.addEventListener("click", () => {
  const k = th.dataset.sort; S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : (k === "name" ? 1 : -1) }; renderPipeline();
}));
// Seret kartu antar kolom
const board = $("#boardView");
board.addEventListener("dragstart", (e) => { const c = e.target.closest(".kcard"); if (c) e.dataTransfer.setData("text/plain", c.dataset.id); });
board.addEventListener("dragover", (e) => { const col = e.target.closest(".col"); if (col) { e.preventDefault(); $$(".col", board).forEach((c) => c.classList.toggle("over", c === col)); } });
board.addEventListener("dragleave", (e) => { if (!board.contains(e.relatedTarget)) $$(".col", board).forEach((c) => c.classList.remove("over")); });
board.addEventListener("drop", async (e) => {
  const col = e.target.closest(".col"); $$(".col", board).forEach((c) => c.classList.remove("over"));
  if (!col) return; e.preventDefault();
  await setStatus(e.dataTransfer.getData("text/plain"), col.dataset.status);
});

// ---------------- Aksi prospek ----------------
async function patch(id, body) {
  const d = await api(`/api/prospects/${id}`, { method: "PATCH", body });
  upsert(d.prospect);
  await loadState();
  return d.prospect;
}
async function setStatus(id, status) {
  const p = byId(id); if (!p || p.status === status) return;
  if (status === "tolak" && !confirm(`Tandai ${p.name} sebagai TOLAK?\nUsaha ini masuk daftar jangan-hubungi dan tidak akan muncul lagi di pencarian.`)) return;
  try { await patch(id, { status }); toast(`${p.name} → ${LABEL[status]}`); render(); }
  catch (e) { toast(e.message, true); }
}
async function makeDraft(id) {
  const d = await api(`/api/prospects/${id}/draft`, { method: "POST" });
  upsert(d.prospect); await loadState();
  toast(d.source === "ai" ? "Draf AI siap. Baca ulang sebelum dikirim." : "Draf template siap (AI belum aktif).");
  return d.prospect;
}
function followText(p, step) {
  return step === "d3"
    ? `Halo, menindaklanjuti pesan saya beberapa hari lalu untuk ${p.name}. Kalau ada waktu, saya bisa kirim contoh tampilan singkatnya. Kalau belum perlu, tidak apa-apa, cukup balas "tidak".`
    : `Halo, ini pesan terakhir dari saya soal tawaran untuk ${p.name}. Kalau suatu saat butuh website atau otomasi, silakan hubungi nomor ini. Terima kasih atas waktunya.`;
}

// ---------------- Map prospek (drawer) ----------------
document.addEventListener("click", (e) => {
  const o = e.target.closest("[data-open]");
  if (!o) return;
  const ctl = e.target.closest("button, a, input, textarea, select");
  if (!ctl || ctl === o) openFolder(o.dataset.open);
});
function openFolder(id) { S.openId = id; renderFolder(); $("#folder").classList.add("open"); $("#folder").setAttribute("aria-hidden", "false"); $("#scrim").hidden = false; }
function closeFolder() { S.openId = null; $("#folder").classList.remove("open"); $("#folder").setAttribute("aria-hidden", "true"); $("#scrim").hidden = true; }
$("#scrim").onclick = closeFolder;
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && S.openId) closeFolder(); });

function renderFolder() {
  const p = byId(S.openId); const el = $("#folder");
  if (!p) return closeFolder();
  if (el.contains(document.activeElement) && document.activeElement.matches("textarea")) return; // jangan ganggu yang sedang mengetik
  const f = followState(p);
  const hist = S.history.filter((h) => h.prospectId === p.id).slice(-12).reverse();
  el.innerHTML = `
    <div class="folder-tab"><span class="eyebrow">Map prospek · ${esc(p.id.slice(0, 8))}</span><button class="btn ghost sm" data-close>Tutup</button></div>
    <div class="folder-body">
      <div style="display:flex;gap:14px;align-items:flex-start">
        ${scoreBadge(p.score)}
        <div style="min-width:0"><h2>${esc(p.name)}</h2><p class="addr">${esc(p.category)} · ${esc(p.address)}</p>
        ${p.demo ? '<p class="small" style="color:var(--amber);margin:6px 0 0">Data contoh (mode demo)</p>' : ""}</div>
      </div>

      <div><p class="eyebrow">Status</p><div class="status-switch">${STATUSES.map((s) => `<button data-status="${s}" class="${p.status === s ? "on" : ""}">${LABEL[s]}</button>`).join("")}</div></div>

      <dl class="kv">
        <dt>Telepon</dt><dd class="mono">${p.phone ? esc(p.phone) : "—"}</dd>
        <dt>Website</dt><dd>${p.website ? `<a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.website.replace(/^https?:\/\//, ""))}</a>` : '<span class="tag yes">Belum punya</span>'}</dd>
        <dt>Ulasan</dt><dd class="mono">${p.reviews}${p.rating ? ` · ★ ${p.rating}` : ""}</dd>
        <dt>Google Maps</dt><dd>${p.mapsUrl ? `<a href="${esc(p.mapsUrl)}" target="_blank" rel="noopener">Buka lokasi</a>` : "—"}</dd>
        <dt>PIC</dt><dd><select class="input" data-owner style="min-height:34px;padding:4px 10px">${(S.me.team || []).map((n) => `<option ${n === p.owner ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></dd>
        <dt>Dihubungi</dt><dd>${p.contactedAt ? fmtDate(p.contactedAt) : "—"}${f && f.step !== "selesai" ? ` · follow-up H+${f.step === "d3" ? 3 : 7} pada ${fmtDate(f.due)}` : f ? " · follow-up selesai" : ""}</dd>
      </dl>

      <div><p class="eyebrow">Kenapa skor ${p.score}</p><ul class="reasons">${(p.reasons || []).map(([l, v]) => `<li>${esc(l)}<b>+${v}</b></li>`).join("") || "<li>Tidak ada kriteria terpenuhi</li>"}</ul></div>

      <label class="field"><span>Catatan tim</span><textarea class="input" rows="3" data-notes placeholder="mis. pemilik bernama Bu Rina, buka jam 10">${esc(p.notes)}</textarea></label>

      <div class="field"><span>Draf pesan</span>
        <div class="paper"><textarea data-draft placeholder="Belum ada draf. Tekan Buat draf.">${esc(p.draft)}</textarea></div>
        ${p.caseStudy ? `<p class="case-used">Studi kasus dipakai: ${esc(p.caseStudy)}</p>` : ""}
      </div>
      <div class="actions">
        <button class="btn" data-mkdraft>${p.draft ? "Buat ulang draf" : "Buat draf"}</button>
        <button class="btn ghost" data-copy ${p.draft ? "" : "disabled"}>Salin</button>
        ${p.phone ? `<a class="btn go" target="_blank" rel="noopener" data-wa href="${waLink(p.phone, p.draft)}">Buka WhatsApp</a>` : ""}
      </div>

      <div><p class="eyebrow" style="margin-bottom:10px">Riwayat</p><ol class="timeline">${hist.map((h) => `<li><time>${fmtDate(h.at)} ${fmtTime(h.at)} · ${esc(h.by)}</time>${h.type === "status" ? `${LABEL[h.from]} → ${LABEL[h.to]}` : h.type === "draf" ? `Draf dibuat (${h.source === "ai" ? "AI" : "template"})` : h.type === "followup" ? `Follow-up H+${h.step === "d3" ? 3 : 7}` : h.type === "masuk" ? "Masuk dari Radar" : esc(h.type)}</li>`).join("") || "<li>Belum ada riwayat</li>"}</ol></div>

      <button class="btn danger sm" data-del style="justify-self:start">Hapus dari pipeline</button>
    </div>`;
}
$("#folder").addEventListener("click", async (e) => {
  const p = byId(S.openId); if (!p) return;
  if (e.target.closest("[data-close]")) return closeFolder();
  const st = e.target.closest("[data-status]"); if (st) return setStatus(p.id, st.dataset.status);
  if (e.target.closest("[data-mkdraft]")) {
    const b = e.target.closest("[data-mkdraft]"); b.disabled = true; b.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    try { await makeDraft(p.id); } catch (err) { toast(err.message, true); }
    renderFolder(); return;
  }
  if (e.target.closest("[data-copy]")) { await navigator.clipboard.writeText($("[data-draft]", $("#folder")).value); return toast("Draf disalin."); }
  if (e.target.closest("[data-wa]")) {
    if (p.status === "belum") setTimeout(() => { if (confirm("Pesan sudah terkirim? Tandai sebagai Dihubungi.")) setStatus(p.id, "dihubungi"); }, 600);
    return;
  }
  if (e.target.closest("[data-del]")) {
    if (!confirm(`Hapus ${p.name} dari pipeline?`)) return;
    await api(`/api/prospects/${p.id}`, { method: "DELETE" }); closeFolder(); await loadState(); render(); toast("Prospek dihapus.");
  }
});
$("#folder").addEventListener("change", async (e) => {
  const p = byId(S.openId); if (!p) return;
  if (e.target.matches("[data-owner]")) { await patch(p.id, { owner: e.target.value }); toast("PIC diganti."); render(); }
  if (e.target.matches("[data-notes]")) { await patch(p.id, { notes: e.target.value }); toast("Catatan disimpan."); }
  if (e.target.matches("[data-draft]")) { await patch(p.id, { draft: e.target.value }); toast("Draf disimpan."); renderFolder(); }
});

// ---------------- 04 Meja Pesan ----------------
function renderDesk() {
  const q = queueList();
  if (!q.some((p) => p.id === S.deskId)) S.deskId = q[0]?.id || null;
  $("#deskCount").textContent = `${q.length} prospek`;
  $("#deskQueue").innerHTML = q.length ? q.map((p) => `<li data-desk="${p.id}" class="${p.id === S.deskId ? "on" : ""}">${scoreBadge(p.score, true)}<div><div class="q-name">${esc(p.name)}</div><div class="q-sub">${esc(p.category)} · ${esc(p.area)}</div></div>${p.draft ? '<span class="tag yes">Draf</span>' : ""}</li>`).join("")
    : `<li class="none">Tidak ada prospek skor ≥ 70 yang belum dihubungi.</li>`;
  renderDeskWork();
}
function renderDeskWork() {
  const w = $("#deskWork"); const p = byId(S.deskId);
  if (!p) { w.innerHTML = `<div class="empty"><b class="display">Meja kosong</b><p>Pilih prospek di kiri untuk menyiapkan pesan.</p></div>`; return; }
  const words = (p.draft || "").trim().split(/\s+/).filter(Boolean).length;
  w.innerHTML = `
    <div class="dw-head">${scoreBadge(p.score)}<div><h2>${esc(p.name)}</h2><p>${esc(p.address)}</p></div></div>
    <div class="facts">
      <span class="tag ${p.website ? "no" : "yes"}">${p.website ? "Punya web" : "Tanpa web"}</span>
      <span class="tag">${p.reviews} ulasan</span>
      <span class="tag">${esc(p.category)}</span>
      ${p.phone ? `<span class="tag yes">${esc(p.phone)}</span>` : '<span class="tag warn">Tanpa nomor</span>'}
    </div>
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
      <button class="btn ghost" data-open="${p.id}">Buka map</button>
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
  $("#dkText").addEventListener("change", (e) => patch(p.id, { draft: e.target.value }).catch((er) => toast(er.message, true)));
  $("#dkDraft").onclick = async (e) => {
    e.target.disabled = true; e.target.innerHTML = '<span class="typing"><i></i><i></i><i></i></span> Menulis…';
    try { await makeDraft(p.id); } catch (er) { toast(er.message, true); }
    renderDesk();
  };
  $("#dkCopy").onclick = async () => { await navigator.clipboard.writeText($("#dkText").value); toast("Draf disalin."); };
  $("#dkSent").onclick = async () => {
    await patch(p.id, { draft: $("#dkText").value, status: "dihubungi" });
    toast(`${p.name} ditandai Dihubungi. Follow-up H+3 dijadwalkan.`);
    const next = queueList()[0]; S.deskId = next ? next.id : null; render();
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
        ? `<div class="fcard"><b data-open="${p.id}">${esc(p.name)}</b><small>H+3 dan H+7 sudah dikirim. Tidak dihubungi lagi.</small><div class="actions"><button class="btn sm" data-fs="${p.id}" data-to="dibalas">Dibalas</button><button class="btn ghost sm" data-fs="${p.id}" data-to="tolak">Tutup</button></div></div>`
        : `<div class="fcard"><b data-open="${p.id}">${esc(p.name)}</b><small>H+${f.step === "d3" ? 3 : 7} · ${fmtDate(f.due)} · dihubungi ${fmtDate(p.contactedAt)}</small>
            <div class="actions">
              ${p.phone ? `<a class="btn go sm" target="_blank" rel="noopener" href="${waLink(p.phone, followText(p, f.step))}">WhatsApp</a>` : ""}
              <button class="btn sm" data-fu="${p.id}" data-step="${f.step}">Sudah</button>
              <button class="btn ghost sm" data-fs="${p.id}" data-to="dibalas">Dibalas</button>
            </div></div>`).join("") || '<p class="small dim">Kosong.</p>'}
    </div>`).join("");
}
$("#lanes").addEventListener("click", async (e) => {
  const fu = e.target.closest("[data-fu]");
  if (fu) { try { const p = await patch(fu.dataset.fu, { followUp: fu.dataset.step }); toast(`Follow-up ${p.name} dicatat.`); render(); } catch (er) { toast(er.message, true); } }
  const fs = e.target.closest("[data-fs]");
  if (fs) setStatus(fs.dataset.fs, fs.dataset.to);
});

// ---------------- 06 Rapat ----------------
function startOfWeek(offset) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const dow = (d.getDay() + 6) % 7; // Senin = 0
  return d.getTime() - dow * DAY - offset * 7 * DAY;
}
function weekData(offset) {
  const from = startOfWeek(offset), to = from + 7 * DAY;
  const evs = S.history.filter((h) => { const t = new Date(h.at).getTime(); return t >= from && t < to; });
  const r = reached(from, to);
  const people = {};
  for (const h of evs) {
    const row = (people[h.by] ||= { masuk: 0, dihubungi: 0, dibalas: 0, meeting: 0, deal: 0, followup: 0 });
    if (h.type === "masuk") row.masuk++;
    if (h.type === "followup") row.followup++;
    if (h.type === "status" && row[h.to] !== undefined) row[h.to]++;
  }
  const byType = {};
  for (const id of r.dihubungi) {
    const p = byId(id); const k = p ? `${p.query || p.category} · ${String(p.area || "").split(",")[0]}` : "(dihapus)";
    const row = (byType[k] ||= { kontak: 0, balas: 0 });
    row.kontak++; if (r.dibalas.has(id)) row.balas++;
  }
  return { from, to, r, evs, people, byType, found: evs.filter((h) => h.type === "masuk").length, fups: evs.filter((h) => h.type === "followup").length, tolak: evs.filter((h) => h.type === "status" && h.to === "tolak").length };
}
function renderReport() {
  const w = weekData(S.week), prev = weekData(S.week + 1);
  const n = (k) => w.r[k].size, pn = (k) => prev.r[k].size;
  const delta = (a, b) => { const d = a - b; return d === 0 ? "sama dgn minggu sebelumnya" : `${d > 0 ? "+" : ""}${d} dari minggu sebelumnya`; };
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const range = `${fmtDate(w.from)} – ${fmtDate(w.to - DAY)}`;
  const maxF = Math.max(1, n("dihubungi"));
  const kpis = [["Dihubungi", "dihubungi"], ["Dibalas", "dibalas"], ["Meeting", "meeting"], ["Deal", "deal"]];
  const ppl = Object.entries(w.people);
  const types = Object.entries(w.byType).sort((a, b) => b[1].kontak - a[1].kontak);

  const sum = [
    `Periode ${range}: tim menemukan ${w.found} prospek baru dan menghubungi ${n("dihubungi")} usaha.`,
    n("dihubungi") ? `${n("dibalas")} membalas (${pct(n("dibalas"), n("dihubungi"))}%), ${n("meeting")} sampai meeting, ${n("deal")} deal.` : `Belum ada prospek yang dihubungi minggu ini.`,
    `${w.fups} follow-up terkirim, ${w.tolak} usaha menolak dan masuk daftar jangan-hubungi.`,
    types[0] ? `Segmen paling aktif: ${types[0][0]} (${types[0][1].kontak} dihubungi, ${types[0][1].balas} balas).` : "",
  ].filter(Boolean);
  S.reportText = `LAPORAN MINGGUAN QUBIX HQ (${range})\n\n` + sum.join("\n");

  $("#report").innerHTML = `
    ${kpis.map(([l, k]) => `<div class="plate kpi"><p class="eyebrow">${l}</p><div class="big">${n(k)}</div><p class="delta">${delta(n(k), pn(k))}</p></div>`).join("")}

    <div class="plate funnel"><div class="card-head"><p class="eyebrow">Corong minggu ini · ${range}</p></div>
      ${STAGES.map((k) => `<div class="f-row" title="${LABEL[k]}: ${n(k)}"><span>${LABEL[k]}</span><div class="bar"><i style="width:${(n(k) / maxF) * 100}%"></i></div><b>${n(k)} <small>${k === "dihubungi" ? "" : pct(n(k), n("dihubungi")) + "%"}</small></b></div>`).join("")}
      <p class="foot-note">Persentase dihitung dari jumlah yang dihubungi minggu ini.</p>
    </div>

    <div class="plate summary"><div class="card-head"><p class="eyebrow">Ringkasan untuk rapat</p></div>${sum.map((s) => `<p>${esc(s)}</p>`).join("")}</div>

    <div class="plate people"><div class="card-head"><p class="eyebrow">Per anggota tim</p></div>
      <table><thead><tr><th>Nama</th><th>Temuan</th><th>Kontak</th><th>Follow-up</th><th>Balas</th><th>Meeting</th><th>Deal</th></tr></thead>
      <tbody>${ppl.length ? ppl.map(([name, r]) => `<tr><td>${esc(name)}</td><td>${r.masuk}</td><td>${r.dihubungi}</td><td>${r.followup}</td><td>${r.dibalas}</td><td>${r.meeting}</td><td>${r.deal}</td></tr>`).join("") : '<tr><td colspan="7" class="dim">Belum ada aktivitas.</td></tr>'}</tbody></table>
    </div>

    <div class="plate breakdown"><div class="card-head"><p class="eyebrow">Per jenis usaha &amp; area</p></div>
      <table><thead><tr><th>Segmen</th><th>Dihubungi</th><th>Balas</th><th>Rasio</th></tr></thead>
      <tbody>${types.length ? types.map(([k, r]) => `<tr><td>${esc(k)}</td><td>${r.kontak}</td><td>${r.balas}</td><td>${pct(r.balas, r.kontak)}%</td></tr>`).join("") : '<tr><td colspan="4" class="dim">Belum ada data.</td></tr>'}</tbody></table>
    </div>`;
}
$("#weekSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-week]"); if (!b) return; S.week = +b.dataset.week; $$("#weekSeg button").forEach((x) => x.classList.toggle("on", x === b)); renderReport(); });
$("#copyReport").onclick = async () => { await navigator.clipboard.writeText(S.reportText || ""); toast("Ringkasan disalin. Tempel di grup tim."); };
$("#printReport").onclick = () => window.print();

// ---------------- 07 Arsip ----------------
function renderCases() {
  $("#cases").innerHTML = S.cases.map((c, i) => `
    <div class="plate case" data-i="${i}">
      <div class="case-img" style="${c.image ? `background-image:url('/assets/studi-kasus/${encodeURIComponent(c.image)}')` : ""}">${c.image ? "" : "gambar: /assets/studi-kasus/…"}</div>
      <label class="field"><span>Judul proyek</span><input class="input" data-k="title" value="${esc(c.title)}"></label>
      <div class="two">
        <label class="field"><span>Klien</span><input class="input" data-k="client" value="${esc(c.client)}"></label>
        <label class="field"><span>Layanan</span><input class="input" data-k="service" value="${esc(c.service)}" placeholder="Website / APK / Otomasi / AI agent"></label>
      </div>
      <label class="field"><span>Hasil nyata</span><textarea class="input" rows="3" data-k="result">${esc(c.result)}</textarea></label>
      <div class="two">
        <label class="field"><span>Tag (pisah koma)</span><input class="input" data-k="tags" value="${esc((c.tags || []).join(", "))}"></label>
        <label class="field"><span>Nama file gambar</span><input class="input" data-k="image" value="${esc(c.image)}" placeholder="kafe-senja.jpg"></label>
      </div>
      <button class="btn danger sm" data-rm="${i}" style="justify-self:start">Hapus</button>
    </div>`).join("") || `<div class="plate empty"><b class="display">Arsip kosong</b><p>Tambahkan studi kasus pertama.</p></div>`;
}
function collectCases() {
  return $$("#cases .case").map((el) => Object.fromEntries($$("[data-k]", el).map((i) => [i.dataset.k, i.dataset.k === "tags" ? i.value.split(",").map((t) => t.trim()).filter(Boolean) : i.value])));
}
$("#addCase").onclick = () => { S.cases = [...collectCases(), { title: "", client: "", service: "", result: "", tags: [], image: "" }]; renderCases(); };
$("#cases").addEventListener("click", (e) => { const rm = e.target.closest("[data-rm]"); if (rm) { const c = collectCases(); c.splice(+rm.dataset.rm, 1); S.cases = c; renderCases(); } });
$("#saveCases").onclick = async () => {
  try { const d = await api("/api/cases", { method: "PUT", body: { cases: collectCases() } }); S.cases = d.cases; renderCases(); renderCounters(); toast("Arsip disimpan."); }
  catch (e) { toast(e.message, true); }
};

// ================= Mulai =================
(async () => {
  tickClock(); setInterval(tickClock, 15000);
  await refreshMe();
  await loadState();
  go(location.hash.slice(1) || "lobi");
  // Sinkron dengan tim tiap menit
  setInterval(async () => {
    if (document.hidden) return;
    try { await loadState(); await refreshMe(); if (!["radar", "arsip"].includes(S.room)) render(); else renderCounters(); } catch {}
  }, 60000);
})();
})();
