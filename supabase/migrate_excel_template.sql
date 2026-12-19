-- ============================================================
-- 既有資料庫升級：每個專案可保存原始 Excel 檔當匯出範本（可重複執行）
-- 在 SQL Editor 執行一次即可。
-- 讀取：已驗證的使用者（唯讀以上）；新增/修改/刪除：編輯者與管理者。
-- ============================================================
-- ---------- 專案 Excel 範本（匯出「與原檔格式相同」的 Excel 用；每個專案一份） ----------
-- 保存使用者上傳的原始 .xlsx（base64）與欄位對應，匯出時把目前資料寫回這份檔案，沿用原本的格式。
create table if not exists public.project_excel_files (
  project_id uuid primary key references public.projects(id) on delete cascade,
  file_name text not null,
  data text not null,
  mapping jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.project_excel_files enable row level security;
drop policy if exists project_excel_files_select on public.project_excel_files;
create policy project_excel_files_select on public.project_excel_files for select to authenticated
  using (public.app_role() in ('viewer','editor','admin'));
drop policy if exists project_excel_files_insert on public.project_excel_files;
create policy project_excel_files_insert on public.project_excel_files for insert to authenticated
  with check (public.app_role() in ('editor','admin'));
drop policy if exists project_excel_files_update on public.project_excel_files;
create policy project_excel_files_update on public.project_excel_files for update to authenticated
  using (public.app_role() in ('editor','admin')) with check (public.app_role() in ('editor','admin'));
drop policy if exists project_excel_files_delete on public.project_excel_files;
create policy project_excel_files_delete on public.project_excel_files for delete to authenticated
  using (public.app_role() in ('editor','admin'));

revoke all on public.project_excel_files from anon;
grant select, insert, update, delete on public.project_excel_files to authenticated;
