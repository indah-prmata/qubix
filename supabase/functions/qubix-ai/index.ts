// Qubix HQ · Edge Function "qubix-ai"
// Menjalankan pencarian Google Places dan draf pesan AI di server Supabase,
// supaya API key tidak pernah sampai ke browser.
//
// Secrets yang dibaca (Dashboard → Edge Functions → Secrets):
//   GOOGLE_PLACES_KEY   kunci Google Places API (New)
//   ANTHROPIC_API_KEY   kunci Claude API
//   ALLOWED_ORIGIN      mis. https://namakamu.github.io  (boleh kosong = semua)
//   PLACES_DAILY_LIMIT  batas pencarian per hari (default 50)
//   AI_DAILY_LIMIT      batas draf AI per hari (default 200)
//   ANTHROPIC_MODEL     default claude-opus-5-5
// SUPABASE_URL dan SUPABASE_ANON_KEY sudah otomatis tersedia.

import { createClient } from "npm:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";

const env = (k: string, d = "") => Deno.env.get(k) ?? d;
const ORIGIN = env("ALLOWED_ORIGIN", "*");
const MODEL = env("ANTHROPIC_MODEL", "claude-opus-5-5");

const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); // tanggal WIB

// ---------- Google Places ----------
async function searchPlaces(type: string, area: string) {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": env("GOOGLE_PLACES_KEY"),
      "X-Goog-FieldMask": [
        "places.id", "places.displayName", "places.formattedAddress", "places.nationalPhoneNumber",
        "places.internationalPhoneNumber", "places.websiteUri", "places.userRatingCount", "places.rating",
        "places.primaryTypeDisplayName", "places.googleMapsUri",
      ].join(","),
    },
    body: JSON.stringify({ textQuery: `${type} di ${area}`, languageCode: "id", regionCode: "ID", pageSize: 20 }),
  });
  if (!res.ok) throw new Error(`Google Places menolak (${res.status}).`);
  const data = await res.json();
  // deno-lint-ignore no-explicit-any
  return (data.places || []).map((pl: any) => ({
    placeId: pl.id,
    name: pl.displayName?.text || "Tanpa nama",
    address: pl.formattedAddress || "",
    phone: pl.nationalPhoneNumber || pl.internationalPhoneNumber || "",
    website: pl.websiteUri || "",
    reviews: pl.userRatingCount ?? 0,
    rating: pl.rating ?? null,
    category: pl.primaryTypeDisplayName?.text || type,
    mapsUrl: pl.googleMapsUri || "",
  }));
}

// ---------- Draf pesan ----------
const SYSTEM =
  "Kamu menulis draf pesan WhatsApp perkenalan pertama dari tim Qubix Technologies (jasa website, aplikasi Android, otomasi AI, dan AI agent) untuk usaha lokal di Indonesia. " +
  "Aturan: bahasa Indonesia santai-sopan, maksimal 90 kata, tanpa emoji berlebihan, tanpa huruf kapital semua. " +
  "Sebut satu hal spesifik dari data usaha. Jangan mengarang fakta yang tidak ada di data. " +
  "Jangan menjanjikan kenaikan penjualan, omzet, atau hasil apa pun. " +
  "Sebut studi kasus hanya jika diberikan, apa adanya. " +
  "Akhiri dengan satu pertanyaan ringan dan kalimat bahwa mereka boleh menolak dan tidak akan dihubungi lagi. " +
  "Keluarkan hanya isi pesan, tanpa pembuka atau penjelasan.";

// deno-lint-ignore no-explicit-any
function templateDraft(p: any, sender: string, cs: any) {
  const need = !p.punya_website ? "belum ada website resmi yang muncul di Google" : "website-nya bisa dibuat lebih mudah dipakai pelanggan";
  return [
    `Halo, selamat siang. Saya ${sender} dari Qubix Technologies.`,
    `Saya lihat ${p.nama_usaha} di Google Maps, dan ${need}. Kami membantu usaha seperti ${String(p.kategori || "ini").toLowerCase()} membuat website, aplikasi, dan otomasi sederhana (misalnya balas chat dan pesanan otomatis).`,
    cs ? `Contoh yang pernah kami kerjakan: ${cs.judul}. ${cs.hasil || ""}` : "",
    `Kalau berkenan, boleh saya kirim contoh tampilan singkat untuk ${p.nama_usaha}? Tidak ada kewajiban apa pun. Kalau tidak tertarik, cukup balas "tidak", kami tidak akan menghubungi lagi.`,
  ].filter(Boolean).join("\n\n");
}

// deno-lint-ignore no-explicit-any
async function draft(facts: any, sender: string, cs: any) {
  if (!env("ANTHROPIC_API_KEY")) return { text: templateDraft(facts, sender, cs), source: "template" };
  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system: SYSTEM,
    messages: [{
      role: "user",
      content: `Pengirim: ${sender}\nData usaha (JSON): ${JSON.stringify(facts)}\nStudi kasus yang dipakai: ${cs ? JSON.stringify(cs) : "tidak ada"}`,
    }],
  // deno-lint-ignore no-explicit-any
  } as any);
  if (response.stop_reason === "refusal") return { error: "refused" };
  // deno-lint-ignore no-explicit-any
  const text = response.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("").trim();
  return { text: text || templateDraft(facts, sender, cs), source: "ai" };
}

// ---------- Pintu masuk ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const auth = req.headers.get("Authorization") || "";
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: member, error: memErr } = await sb.rpc("qhq_is_member");
  if (memErr || member !== true) return json({ error: "unauthorized" }, 401);

  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  const clip = (v: unknown, n: number) => String(v ?? "").slice(0, n);

  try {
    if (body.action === "status") {
      return json({ places: Boolean(env("GOOGLE_PLACES_KEY")), ai: Boolean(env("ANTHROPIC_API_KEY")) });
    }

    if (body.action === "search") {
      const type = clip(body.type, 60).trim(), area = clip(body.area, 80).trim();
      if (!type || !area) return json({ error: "bad_input" }, 400);
      if (!env("GOOGLE_PLACES_KEY")) return json({ error: "no_places_key" }, 503);
      const n = await sb.rpc("qhq_bump", { p_key: "places-" + today(), p_limit: Number(env("PLACES_DAILY_LIMIT", "50")) });
      if (n.error) throw n.error;
      if (n.data === -1) return json({ error: "limit" }, 429);
      return json({ places: await searchPlaces(type, area), used: n.data });
    }

    if (body.action === "draft") {
      const f = body.facts || {};
      const facts = {
        nama_usaha: clip(f.nama_usaha, 120), kategori: clip(f.kategori, 60), alamat: clip(f.alamat, 240),
        punya_website: Boolean(f.punya_website), jumlah_ulasan: f.jumlah_ulasan ?? null, rating: f.rating ?? null,
        catatan_tim: clip(f.catatan_tim, 600),
      };
      const cs = body.caseStudy ? { judul: clip(body.caseStudy.judul, 120), layanan: clip(body.caseStudy.layanan, 60), hasil: clip(body.caseStudy.hasil, 400) } : null;
      const sender = clip(body.sender, 40) || "tim Qubix";
      if (env("ANTHROPIC_API_KEY")) {
        const n = await sb.rpc("qhq_bump", { p_key: "ai-" + today(), p_limit: Number(env("AI_DAILY_LIMIT", "200")) });
        if (n.error) throw n.error;
        if (n.data === -1) return json({ error: "limit" }, 429);
      }
      const out = await draft(facts, sender, cs);
      return json(out, out.error ? 422 : 200);
    }

    return json({ error: "unknown_action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "server", message: e instanceof Error ? e.message.slice(0, 200) : "error" }, 500);
  }
});
