// Mode lokal: bentuk API sama, data di localStorage browser ini.
window.makeLocalDb = function makeLocalDb() {
  const KEY = "qhq-local-db";
  let all = {};
  try { all = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { all = {}; }
  const subs = {};
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { const er = new Error("penuh"); er.code = "quota_exceeded"; throw er; } };
  const coll = (c) => (all[c] ||= {});
  const snap = (c) => ({ docs: Object.entries(coll(c)).map(([id, d]) => ({ id, data: () => d })), metadata: { fromCache: false } });
  const notify = (c) => (subs[c] || []).forEach((fn) => fn(snap(c)));
  const on = (c, cb) => { (subs[c] ||= new Set()).add(cb); setTimeout(() => cb(snap(c)), 0); return () => subs[c].delete(cb); };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  addEventListener("storage", (e) => { if (e.key !== KEY) return; try { all = JSON.parse(e.newValue || "{}"); } catch {} Object.keys(subs).forEach(notify); });
  return {
    onStatus(fn) { fn("LOCAL"); },
    collection(c) {
      return {
        onSnapshot: (cb) => on(c, cb),
        orderBy(field, dir = "asc") {
          const q = { _limit: 0, limit(n) { q._limit = n; return q; },
            onSnapshot: (cb) => on(c, (s) => {
              const docs = [...s.docs].sort((a, b) => { const va = a.data()[field] ?? "", vb = b.data()[field] ?? ""; return (va < vb ? -1 : va > vb ? 1 : 0) * (dir === "desc" ? -1 : 1); });
              cb({ ...s, docs: q._limit ? docs.slice(0, q._limit) : docs });
            }) };
          return q;
        },
        async add(data) { const id = uid(); coll(c)[id] = data; save(); notify(c); return { id }; },
      };
    },
    doc(path) {
      const i = path.indexOf("/"), c = path.slice(0, i), id = path.slice(i + 1);
      return {
        async get() { const d = coll(c)[id]; return { exists: Boolean(d), data: () => d }; },
        async set(data) { coll(c)[id] = data; save(); notify(c); },
        async update(f) { if (coll(c)[id]) { coll(c)[id] = { ...coll(c)[id], ...f }; save(); notify(c); } },
        async delete() { delete coll(c)[id]; save(); notify(c); },
      };
    },
  };
};

// Qubix HQ · lapisan database di atas Supabase.
// Bentuknya sengaja mirip API koleksi/dokumen: collection(..).onSnapshot, doc("koleksi/id").set/update/delete.
// Semua data ada di satu tabel public.qhq_rows (coll, id, data) yang dikunci RLS.
window.makeQhqDb = function makeQhqDb(sb) {
  const T = "qhq_rows";
  const cache = {};      // coll -> Map(id -> data)
  const subs = {};       // coll -> Set(fn)
  const loading = {};    // coll -> Promise

  const map = (c) => (cache[c] ||= new Map());
  const snap = (c) => ({
    docs: [...map(c)].map(([id, data]) => ({ id, data: () => data })),
    metadata: { fromCache: false },
  });
  const notify = (c) => (subs[c] || []).forEach((fn) => { try { fn(snap(c)); } catch (e) { console.error(e); } });
  const fail = (error) => {
    if (!error) return;
    const e = new Error(error.message || "db");
    e.code = error.code === "42501" || /row-level security|permission/i.test(error.message || "") ? "invalid_argument" : error.code;
    throw e;
  };

  async function load(c) {
    const m = map(c);
    let from = 0;
    for (;;) {
      const { data, error } = await sb.from(T).select("id,data").eq("coll", c)
        .order("updated_at", { ascending: false }).range(from, from + 999);
      fail(error);
      for (const r of data) m.set(r.id, r.data);
      if (data.length < 1000) break;
      from += 1000;
    }
  }

  // Satu saluran realtime untuk semua koleksi.
  let status = "connecting";
  const statusFns = new Set();
  sb.channel("qhq-rows")
    .on("postgres_changes", { event: "*", schema: "public", table: T }, (msg) => {
      const row = msg.eventType === "DELETE" ? msg.old : msg.new;
      if (!row || !row.coll || !cache[row.coll]) return;
      if (msg.eventType === "DELETE") map(row.coll).delete(row.id);
      else map(row.coll).set(row.id, row.data);
      notify(row.coll);
    })
    .subscribe((s) => { status = s; statusFns.forEach((fn) => fn(s)); });

  function onSnapshot(c, cb, onErr) {
    (subs[c] ||= new Set()).add(cb);
    (loading[c] ||= load(c)).then(() => cb(snap(c)), (e) => { delete loading[c]; onErr?.(e); });
    return () => subs[c].delete(cb);
  }

  const split = (path) => { const i = path.indexOf("/"); return [path.slice(0, i), path.slice(i + 1)]; };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  return {
    onStatus(fn) { statusFns.add(fn); fn(status); },
    collection(c) {
      return {
        onSnapshot: (cb, err) => onSnapshot(c, cb, err),
        // orderBy/limit: data diurutkan & dipotong di browser.
        orderBy(field, dir = "asc") {
          const q = {
            _limit: 0,
            limit(n) { q._limit = n; return q; },
            onSnapshot: (cb, err) => onSnapshot(c, (s) => {
              const docs = [...s.docs].sort((a, b) => {
                const va = a.data()[field] ?? "", vb = b.data()[field] ?? "";
                return (va < vb ? -1 : va > vb ? 1 : 0) * (dir === "desc" ? -1 : 1);
              });
              cb({ ...s, docs: q._limit ? docs.slice(0, q._limit) : docs });
            }, err),
          };
          return q;
        },
        async add(data) {
          const id = uid();
          const { error } = await sb.from(T).insert({ coll: c, id, data });
          fail(error);
          if (cache[c]) { map(c).set(id, data); notify(c); }
          return { id };
        },
      };
    },
    doc(path) {
      const [c, id] = split(path);
      return {
        async get() {
          const { data, error } = await sb.from(T).select("data").eq("coll", c).eq("id", id).maybeSingle();
          fail(error);
          return { exists: Boolean(data), data: () => data?.data };
        },
        async set(data) {
          const { error } = await sb.from(T).upsert({ coll: c, id, data, updated_at: new Date().toISOString() });
          fail(error);
          if (cache[c]) { map(c).set(id, data); notify(c); }
        },
        async update(fields) {
          const { error } = await sb.rpc("qhq_merge", { p_coll: c, p_id: id, p_patch: fields });
          fail(error);
          if (cache[c] && map(c).has(id)) { map(c).set(id, { ...map(c).get(id), ...fields }); notify(c); }
        },
        async delete() {
          const { error } = await sb.from(T).delete().eq("coll", c).eq("id", id);
          fail(error);
          if (cache[c]) { map(c).delete(id); notify(c); }
        },
      };
    },
  };
};
