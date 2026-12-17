// Qubix HQ · pengaturan koneksi
// Isi dari Supabase Dashboard → Project Settings → API.
// Dua nilai ini AMAN ditaruh di sini: data tetap dikunci oleh login + aturan RLS.
// JANGAN taruh service_role key, Google key, atau Anthropic key di file ini.
window.QHQ_CONFIG = {
  supabaseUrl: "https://GANTI.supabase.co",
  supabaseAnonKey: "GANTI-anon-public-key",
  // Email akun tim yang dibuat di Authentication → Users. Kode akses = password akun ini.
  teamEmail: "GANTI-email-akun-tim@contoh.com",
};
