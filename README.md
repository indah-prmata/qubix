# Qubix HQ: Kantor Prospek

Kantor virtual untuk mencari prospek, menyiapkan pesan, dan mencatat follow-up.
Pintu masuknya dikunci oleh server. Seluruh tim memakai satu kode (`TEAM_CODE`) dan mengetik nama masing-masing,
jadi aktivitas tetap tercatat per orang. Kalau kode bocor, ganti `TEAM_CODE`: semua sesi langsung tidak berlaku.

## Menjalankan

```
npm install
copy .env.example .env      (lalu isi TEAM_CODE dan SESSION_SECRET)
npm start
```

Buka http://localhost:3000.

- Tanpa `GOOGLE_PLACES_KEY` → Ruang Radar memakai **data contoh** (ada label DEMO).
- Tanpa `ANTHROPIC_API_KEY` → draf pesan memakai template biasa.

## Lantai

| Lantai | Isi |
|---|---|
| 01 Lobi | Denah kantor (klik ruangan), papan target 30 hari, antrian prioritas, follow-up jatuh tempo, buku tamu |
| 02 Ruang Radar | Cari lewat Google Places, data ganda disaring, skor otomatis 40/30/20/10 |
| 03 Lantai Pipeline | Tabel atau papan seret-lepas per status, filter, map prospek |
| 04 Meja Pesan | Draf AI, wajib centang "sudah dicek", kirim manual lewat WhatsApp |
| 05 Ruang Follow-up | Pengingat H+3 dan H+7, lalu berhenti |
| 06 Ruang Rapat | Laporan mingguan, salin ringkasan, cetak/PDF |
| 07 Arsip | Studi kasus yang dipakai AI |

## Aturan yang sudah dipasang

- Kode akses dicek di server, bukan di browser. Login dibatasi 6 percobaan per 15 menit.
- Mengganti `TEAM_CODE` lalu restart server = semua orang langsung keluar.
- API key hanya ada di server. Ada batas pencarian per hari (`PLACES_DAILY_LIMIT`).
- Status **Tolak** = usaha masuk daftar jangan-hubungi dan tidak muncul lagi di pencarian.
- Prospek yang belum dihubungi dihapus otomatis setelah 30 hari (ketentuan penyimpanan Google Places).
- Tidak ada kirim massal: setiap pesan dibuka dan dikirim manual.

## Online: GitHub (kode + database) + Render (server)

GitHub Pages **tidak bisa** menjalankan web ini (hanya file statis, kunci akses tidak akan jalan).
Kode disimpan di GitHub, Render menjalankannya, dan datanya disimpan di repo GitHub terpisah.

| Repo | Isi | Visibilitas |
|---|---|---|
| `qubix-hq` | Kode web | Private |
| `qubix-hq-data` | `db.json` (prospek) + `case-studies.json` | **Private**, centang "Add a README file" |

1. Buat dua repo di atas di github.com.
2. Buat token: Settings → Developer settings → Fine-grained tokens → Generate.
   Repository access: **Only select repositories** → `qubix-hq-data`. Permissions → **Contents: Read and write**.
3. Push kode ke `qubix-hq`.
4. Di render.com: New → Blueprint → pilih repo `qubix-hq`. Render membaca `render.yaml` (paket gratis).
5. Isi di Render: `TEAM_CODE`, `GITHUB_DATA_REPO` (= `username/qubix-hq-data`), `GITHUB_DATA_TOKEN`,
   lalu `GOOGLE_PLACES_KEY` dan `ANTHROPIC_API_KEY` kalau sudah ada.
6. Selesai. Alamatnya mirip `https://qubix-hq.onrender.com`, sudah HTTPS.

Catatan:
- Setiap perubahan disimpan ke GitHub paling lambat ±8 detik kemudian, sebagai satu commit.
  Riwayat commit di `qubix-hq-data` sekaligus jadi backup: data lama bisa dikembalikan kapan saja.
- Paket gratis Render "tidur" setelah 15 menit tidak dipakai; buka pertama kali bisa butuh ±1 menit.
- Token hanya bisa mengubah repo data, tidak bisa menyentuh kode web.

## Aset yang bisa kamu buat

Taruh di `public/assets/`. Semua opsional, web tetap jalan tanpa ini.

| File | Ukuran | Dipakai di |
|---|---|---|
| `logo-q.png` | 512×512, latar transparan, hanya huruf Q | Pojok kiri atas kantor |
| `favicon.png` | 64×64, Q saja | Ikon tab browser |
| `pintu.jpg` | 1920×1080, gelap | Tekstur daun pintu di halaman kunci |
| `lobi.jpg` | 1920×1080, gelap | Ruangan yang terlihat saat pintu terbuka |
| `tim/<nama>.jpg` | 256×256, persegi | Foto profil, nama file huruf kecil sesuai nama yang diketik saat masuk (mis. `tim/alfil.jpg`) |
| `studi-kasus/<file>.jpg` | 1600×700 | Gambar kartu di Arsip, isi nama filenya di kartu |
