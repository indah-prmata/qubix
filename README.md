# Qubix HQ: Kantor Prospek

Kantor virtual untuk mencari prospek, menyiapkan pesan, dan mencatat follow-up.
Seluruh tim memakai **satu kode akses** dan mengetik nama masing-masing, jadi aktivitas tetap tercatat per orang.

## Versi online: `namakamu.github.io/qubix`

| Bagian | Di mana | Biaya |
|---|---|---|
| Tampilan kantor (folder `docs/`) | GitHub Pages | Gratis |
| Login + database tim | Supabase | Gratis |
| Google Places + draf AI (folder `supabase/functions/qubix-ai`) | Supabase Edge Function | Gratis (API-nya bayar sesuai pemakaian) |

Kode akses = password satu akun Supabase. Database dikunci aturan RLS: tanpa login yang benar,
isi database tidak bisa dibaca sama sekali walaupun file web-nya publik.

### 1. Supabase (database + login)

1. Daftar di supabase.com → **New project** (region Singapore). Simpan password database-nya sendiri.
2. **Authentication → Sign In / Providers**: matikan **Allow new users to sign up**.
3. **Authentication → Users → Add user → Create new user**:
   email akun tim (boleh email apa saja milikmu) + password = **kode akses tim**. Centang *Auto Confirm User*.
4. **SQL Editor → New query**: tempel isi `supabase/setup.sql`, ganti email di baris paling bawah
   dengan email akun tim tadi, lalu **Run**.
5. **Project Settings → API**: salin **Project URL** dan **anon public key** ke `docs/config.js`,
   isi juga `teamEmail`. Dua nilai ini memang aman untuk publik. **Jangan** pernah menaruh `service_role` key di sana.

### 2. Edge Function (Google Places + AI, API key tetap rahasia)

1. **Edge Functions → Deploy a new function → Via editor**, nama: `qubix-ai`.
   Tempel isi `supabase/functions/qubix-ai/index.ts` → **Deploy**.
2. **Edge Functions → Secrets**, tambahkan:
   - `GOOGLE_PLACES_KEY` (Google Cloud → Places API (New); pasang juga budget alert di Billing)
   - `ANTHROPIC_API_KEY` (console.anthropic.com; pasang spend limit di sana)
   - `ALLOWED_ORIGIN` = `https://namakamu.github.io`
   - opsional: `PLACES_DAILY_LIMIT` (default 50), `AI_DAILY_LIMIT` (default 200)
3. Tanpa kunci Google → Ruang Radar menolak dan kamu bisa pakai *Tambah manual*.
   Tanpa kunci Anthropic → draf memakai template biasa.

### 3. GitHub Pages (alamat pakai nama GitHub kamu)

1. Buat repo **`qubix`** di github.com. Paket gratis GitHub Pages butuh repo **Public**:
   yang terlihat publik hanya kode tampilan, **data prospek tetap di Supabase dan terkunci**.
2. Push folder ini ke repo itu.
3. Repo → **Settings → Pages** → Source: *Deploy from a branch* → Branch `main`, folder **`/docs`** → Save.
4. 1–2 menit kemudian web hidup di `https://namakamu.github.io/qubix/`.
5. Kirim link + kode akses ke tim lewat chat pribadi (bukan grup publik).

### Ganti kode akses / keluarkan semua orang

Di Supabase **SQL Editor**:

```sql
update auth.users set encrypted_password = crypt('KODE-BARU', gen_salt('bf'))
 where email = 'email-akun-tim@contoh.com';
delete from auth.sessions
 where user_id = (select id from auth.users where email = 'email-akun-tim@contoh.com');
```

Semua orang keluar paling lambat 1 jam kemudian dan harus memakai kode baru.

## Versi server lokal (opsional)

Folder `server.js` + `public/` + `private/` adalah versi lama yang jalan di komputer sendiri:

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

- Kode akses dicek oleh Supabase, bukan di browser. Supabase membatasi percobaan login beruntun.
- Database hanya bisa dibaca/diubah akun yang terdaftar di tabel `qhq_members` (RLS).
- API key Google dan Anthropic hanya ada di Edge Function. Ada batas harian pencarian dan draf AI.
- Status **Tolak** = usaha masuk daftar jangan-hubungi dan tidak muncul lagi di pencarian.
- Prospek yang belum dihubungi dihapus otomatis setelah 30 hari (ketentuan penyimpanan Google Places).
- Tidak ada kirim massal: setiap pesan dibuka dan dikirim manual, setelah dua kotak cek dicentang.
- Draf AI dilarang menjanjikan hasil penjualan dan selalu menawarkan pilihan untuk menolak.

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
