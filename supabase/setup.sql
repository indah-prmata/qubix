-- Qubix HQ · setup database Supabase
-- Jalankan sekali di Supabase Dashboard → SQL Editor → New query → Run.
-- Aman dijalankan ulang.

-- 1. Daftar akun yang boleh masuk gedung (email akun tim di Authentication → Users).
create table if not exists public.qhq_members (
  email text primary key
);
alter table public.qhq_members enable row level security;
-- Sengaja tanpa policy: tabel ini tidak bisa dibaca/diubah dari browser.

-- 2. Satu tabel untuk semua data kantor: prospects, events, cases, blocklist, usage.
create table if not exists public.qhq_rows (
  coll       text        not null,
  id         text        not null,
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (coll, id)
);
create index if not exists qhq_rows_coll_updated on public.qhq_rows (coll, updated_at desc);
alter table public.qhq_rows enable row level security;
alter table public.qhq_rows replica identity full;

-- Cek anggota: dipakai semua policy.
create or replace function public.qhq_is_member()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.qhq_members m
    where lower(m.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.qhq_is_member() from public, anon;
grant execute on function public.qhq_is_member() to authenticated;

drop policy if exists "tim baca"  on public.qhq_rows;
drop policy if exists "tim tulis" on public.qhq_rows;
drop policy if exists "tim ubah"  on public.qhq_rows;
drop policy if exists "tim hapus" on public.qhq_rows;
create policy "tim baca"  on public.qhq_rows for select to authenticated using (public.qhq_is_member());
create policy "tim tulis" on public.qhq_rows for insert to authenticated with check (public.qhq_is_member());
create policy "tim ubah"  on public.qhq_rows for update to authenticated using (public.qhq_is_member()) with check (public.qhq_is_member());
create policy "tim hapus" on public.qhq_rows for delete to authenticated using (public.qhq_is_member());

revoke all on public.qhq_rows from anon;
grant select, insert, update, delete on public.qhq_rows to authenticated;

-- 3. Ubah sebagian isi data tanpa menimpa field lain.
create or replace function public.qhq_merge(p_coll text, p_id text, p_patch jsonb)
returns void
language sql security invoker set search_path = public
as $$
  update public.qhq_rows
     set data = data || p_patch, updated_at = now()
   where coll = p_coll and id = p_id;
$$;
revoke all on function public.qhq_merge(text, text, jsonb) from public, anon;
grant execute on function public.qhq_merge(text, text, jsonb) to authenticated;

-- 4. Penghitung pemakaian harian (batas biaya Google Places & AI). Dipanggil Edge Function.
create or replace function public.qhq_bump(p_key text, p_limit int)
returns int
language plpgsql security invoker set search_path = public
as $$
declare n int;
begin
  insert into public.qhq_rows (coll, id, data) values ('usage', p_key, jsonb_build_object('n', 0))
  on conflict (coll, id) do nothing;
  update public.qhq_rows
     set data = jsonb_build_object('n', coalesce((data ->> 'n')::int, 0) + 1), updated_at = now()
   where coll = 'usage' and id = p_key and coalesce((data ->> 'n')::int, 0) < p_limit
  returning (data ->> 'n')::int into n;
  return coalesce(n, -1);  -- -1 = batas tercapai
end;
$$;
revoke all on function public.qhq_bump(text, int) from public, anon;
grant execute on function public.qhq_bump(text, int) to authenticated;

-- 5. Realtime: perubahan langsung muncul di layar semua anggota tim.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'qhq_rows'
  ) then
    alter publication supabase_realtime add table public.qhq_rows;
  end if;
end $$;

-- 6. GANTI email di bawah dengan email akun tim yang kamu buat di Authentication → Users.
insert into public.qhq_members (email) values ('GANTI-email-akun-tim@contoh.com')
on conflict do nothing;
