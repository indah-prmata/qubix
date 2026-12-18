# n8n · Kantor Digital Qubix HQ

`Qubix_HQ_Kantor_Digital.json` berisi satu workflow dengan empat meja:

| Meja | Tugas |
|---|---|
| **Resepsionis** | Cek kode akses dari web. Mengunci 1 jam setelah 10 kode salah. Batas 5 pemindaian per hari (patroli ikut dihitung). |
| **Arka** | Cari usaha di Google Maps lewat **Apify** (tombol Pindai di web + patroli 07.30), saring, kelompokkan, AI pilih tawaran, simpan ke Ruang Data. |
| **Naya** | Form proposal (dilindungi Basic Auth). Harga dan waktu kerja diisi manusia; yang kosong ditulis `PERLU DIISI`. Maks 20 proposal/hari. |
| **Gilang** | Senin–Sabtu 08.00 kirim daftar follow-up H+3 dan H+7 ke Telegram, plus laporan mingguan tiap Senin. |

Tidak ada meja yang mengirim pesan ke calon klien. Semua pesan tetap dikirim manusia.

```
Web Radar → Webhook → Resepsionis → Arka: Apify Google Maps → buang yang punya website, tutup,
          ganda, jaringan besar, status Tolak, sudah ada di sheet → kelompok + skor → AI pilih
          Website / APK / AI agent / Otomasi AI → balas ke web → tambah baris di Ruang Data
```

## Yang dicari

| Kelompok | Kata pencarian Maps | Tanda |
|---|---|---|
| kafe baru | kafe, coffee shop | ulasan < 30 |
| kafe maju | kafe, coffee shop | ulasan ≥ 100, rating ≥ 4,3 |
| resto | restoran, rumah makan | – |
| umkm / umkm maju | toko, usaha rumahan, laundry, salon | maju: ulasan ≥ 100, rating ≥ 4,3 |
| perusahaan baru | perusahaan, startup, kantor jasa | ulasan < 30 |
| perusahaan maju | perusahaan, kantor jasa, distributor | ulasan ≥ 30, rating ≥ 4 |
| **prioritas** | kafe baru, kafe maju, resto, umkm maju, perusahaan baru, perusahaan maju | dibagi rata |

Kata lain (mis. "klinik gigi") ikut dicari apa adanya. Hasil maksimal 30 per pencarian.
Ubah kata pencarian di node *Siapkan Apify*.

## 1. Siapkan Google Sheets

Buat satu spreadsheet, bagikan **hanya ke tim**, lalu buat dua tab dengan baris pertama persis seperti ini:

**Tab `Ruang Data`**
```
place_id	tanggal_masuk	area	kelompok	sumber	link_maps	nama_usaha	kategori	alamat	kontak	sosmed	ulasan	rating	skor	tawaran	alasan	status	pic	tanggal_dihubungi	fu_3	fu_7	catatan
```

**Tab `Proposal`**
```
id	tanggal	nama_usaha	masalah	solusi	harga	waktu	isi	pesan_wa	status
```

Salin satu baris lalu tempel di sel A1; kolomnya terpisah otomatis.
ID spreadsheet adalah bagian URL di antara `/d/` dan `/edit`.

## 2. Import dan isi

1. n8n → **Workflows → Import from file** → `Qubix_HQ_Kantor_Digital.json`.
2. Ganti tiga tanda ini:
   - `GANTI_ID_SPREADSHEET` → ID spreadsheet (semua node Google Sheets).
   - `GANTI_KODE_AKSES` → kode akses tim, **sama dengan kode pintu web** (node *Resepsionis*).
   - `GANTI_CHAT_ID_TELEGRAM` → chat ID grup tim (node *Telegram: patroli* dan *Telegram: Gilang*).
3. Buat Credentials (Overview → Credentials):

   | Credential | Jenis | Isi |
   |---|---|---|
   | Google Sheets Qubix | Google Sheets OAuth2 | Login akun Google pemilik spreadsheet |
   | Apify (Authorization: Bearer) | Header Auth | Name `Authorization`, Value `Bearer apify_api_…` (console.apify.com → Settings → API & Integrations) |
   | Anthropic (x-api-key) | Header Auth | Name `x-api-key`, Value key dari console.anthropic.com |
   | Basic Auth Form Naya | Basic Auth | Username + password untuk tim |
   | Telegram Qubix | Telegram API | Token dari @BotFather |

   Tanpa kunci Anthropic, Arka tetap jalan (tawaran dipilih pakai aturan) dan Naya memakai kerangka biasa.
4. Pasang batas biaya: **Apify** → Settings → Usage limits; **Anthropic** → spend limit.
   Actor `compass/crawler-google-places` dibayar per tempat yang diambil; cek harganya di halaman actor.
   Satu pemindaian = maks 8 kata pencarian × 12 tempat.

## 3. Coba, lalu nyalakan

1. Klik **Coba sekarang** (manual) → jalankan. Arka memindai satu area patroli dan menulis ke Ruang Data.
2. Kalau beres, aktifkan node **Patroli 07.30** dan **Gilang 08.00** (sengaja dimatikan), lalu nyalakan **Active**.
3. Salin dua **Production URL**:
   - node *Web Qubix HQ* → `…/webhook/qubix-radar`
   - node *Form Naya* → `…/form/qubix-naya`
4. Isi ke `docs/config.js` → `n8nUrl` dan `nayaUrl`, lalu push ke GitHub.

Setelah itu web sinkron dengan Ruang Data saat pintu dibuka, muncul tombol **Sinkron**, dan setiap perubahan
status / PIC / catatan / follow-up di web langsung tertulis ke sheet.

## Keamanan

- Jangan upload file export workflow ke GitHub **setelah** kode akses diisi.
  File di repo ini hanya berisi tanda `GANTI_…`.
- Semua API key hanya di Credentials n8n, tidak di web atau GitHub.
- Kalau kode akses bocor: buat kode baru, ganti hash di `docs/config.js` (lihat README utama) dan di node *Resepsionis*.

## Area patroli

Tebet, Kemang, Ciputat, Kelapa Gading, Kebon Jeruk, bergiliran satu area per patroli. Ubah di node *Patroli*.
