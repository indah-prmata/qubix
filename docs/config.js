// Qubix HQ · pengaturan koneksi
//
// MODE TIM (data bersama, rekomendasi): isi tiga nilai Supabase di bawah.
//   Ambil dari Supabase Dashboard → Project Settings → API. Dua nilai ini AMAN ditaruh di sini.
//   JANGAN taruh service_role key, Google key, atau Anthropic key di file ini.
//
// MODE LOKAL (selama Supabase belum diisi): kode akses dicek di browser,
//   data tersimpan di browser masing-masing dan TIDAK terbagi ke anggota tim lain.
window.QHQ_CONFIG = {
  supabaseUrl: "",
  supabaseAnonKey: "",
  teamEmail: "",

  // n8n: alamat Production URL dari node "Webhook Radar", mis.
  // "https://namakamu.app.n8n.cloud/webhook/qubix-radar". Kosongkan kalau belum ada.
  n8nUrl: "",

  // Mode lokal: hash SHA-256 dari (salt + kode akses). Kode TIDAK disimpan di sini.
  localSalt: "166ce661538f36ed",
  localHash: "9ef5c4ed53ce93cc822ce26e189bbd92dfaa5c9252ddbfdf2f22fb3210cc2a33",
};
