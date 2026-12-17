# n8n · Radar Prospek Qubix

Workflow `qubix-radar.workflow.json` adalah mesin pencari prospek untuk Ruang Radar:

```
Web (Radar) → Webhook → cek kode akses + batas harian → Google Places (per jenis usaha)
            → buang data ganda, jaringan besar, dan usaha yang sudah punya website → skor 40/30/20/10
            → AI pilih layanan (Website / APK / AI agent / Otomasi AI) + alasan → kembali ke web
```

API key Google dan Anthropic disimpan di **Credentials n8n**, tidak pernah sampai ke browser.

## Pasang

1. n8n → **Workflows → Import from file** → pilih `qubix-radar.workflow.json`.
2. Node **Cek kode & siapkan**: ganti `GANTI_KODE_AKSES` dengan kode akses tim (sama dengan kode pintu web).
   Atur `BATAS_HARIAN` kalau perlu (default 30 pemindaian per hari).
3. Node **Google Places** → Credential: *Header Auth* baru
   - Name: `X-Goog-Api-Key`
   - Value: API key Google (Places API (New) harus aktif; pasang budget alert di Google Cloud Billing).
4. Node **AI pilih layanan** → Credential: *Header Auth* baru
   - Name: `x-api-key`
   - Value: API key dari console.anthropic.com (pasang spend limit di sana).
   - Tanpa kunci ini workflow tetap jalan; layanan dipilih pakai aturan sederhana.
5. Node **Webhook Radar** → Options → *Allowed Origins (CORS)* sudah berisi `https://indah-prmata.github.io`.
6. Simpan, lalu nyalakan **Active**. Salin **Production URL** dari node Webhook Radar
   (mirip `https://namakamu.app.n8n.cloud/webhook/qubix-radar`).
7. Isi URL itu ke `docs/config.js` → `n8nUrl`, lalu upload ulang.

## Atur sasaran

- Node **Saring & skor**:
  - `KHUSUS_TANPA_WEB = true`: hanya usaha tanpa website (Instagram/GoFood/Linktree dihitung belum punya website).
  - Daftar `BESAR`: nama jaringan besar yang dibuang. Tambah kalau perlu.
  - Label **baru** = ulasan < 30; label **ramai/maju** = ulasan ≥ 100 dan rating ≥ 4.3.
- Tombol **+ Paket prioritas** di web mengisi: kafe, kafe baru, toko UMKM, usaha rumahan, perusahaan baru, jasa lokal.
