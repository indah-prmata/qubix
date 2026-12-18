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

  // n8n: alamat Production URL dari node "Web Qubix HQ", mis.
  // "https://namakamu.app.n8n.cloud/webhook/qubix-radar". Kosongkan kalau belum ada.
  n8nUrl: "https://qubixid.app.n8n.cloud/webhook/4dd10caf-7f66-4036-ae71-5106cca83139",

  // Link Form Naya (Production URL dari node "Form Naya"), mis. "https://namakamu.app.n8n.cloud/form/qubix-naya".
  nayaUrl: "https://qubixid.app.n8n.cloud/form/qubix-naya",

  // Mode lokal: hash SHA-256 dari (salt + kode akses). Kode TIDAK disimpan di sini.
  localSalt: "870f05b586cbbc48",
  localHash: "7bd056ade064ac35fee491d733f0facf30519d65183cc64d72abc69449c1d64f",
};
