-- ============================================================
-- 既有資料庫升級：Excel 匯入的還原點（可重複執行）
-- 在 SQL Editor 執行一次即可。只有編輯者與管理者可讀寫。
-- ============================================================
-- ---------- Excel 匯入的還原點（匯入前自動建立；出錯時可一鍵還原） ----------
-- payload 記錄這次匯入「新增了哪些資料（id）」與「更新了哪些欄位（舊值／新值）」，還原時只動這些資料。
create table if not exists public.import_backups (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by text,
  file_name text,
  summary jsonb not null default '{}'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  restored_at timestamptz,
  restored_by text
);
create index if not exists import_backups_project_idx on public.import_backups(project_id, created_at desc);
alter table public.import_backups enable row level security;
drop policy if exists import_backups_select on public.import_backups;
create policy import_backups_select on public.import_backups for select to authenticated
  using (public.app_role() in ('editor','admin'));
drop policy if exists import_backups_insert on public.import_backups;
create policy import_backups_insert on public.import_backups for insert to authenticated
  with check (public.app_role() in ('editor','admin'));
drop policy if exists import_backups_update on public.import_backups;
create policy import_backups_update on public.import_backups for update to authenticated
  using (public.app_role() in ('editor','admin')) with check (public.app_role() in ('editor','admin'));
drop policy if exists import_backups_delete on public.import_backups;
create policy import_backups_delete on public.import_backups for delete to authenticated
  using (public.app_role() in ('editor','admin'));

revoke all on public.import_backups from anon;
grant select, insert, update, delete on public.import_backups to authenticated;
