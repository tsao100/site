-- ============================================================
-- 既有資料庫升級：每個專案可上傳自己的簡報版面（匯出 PowerPoint 用）（可重複執行）
-- 在 SQL Editor 執行一次即可。
-- 讀取：已驗證的使用者（唯讀以上）；新增/修改/刪除：編輯者與管理者。
-- ============================================================
-- ---------- 專案簡報版面（匯出 PowerPoint 用；每個專案一份，由上傳的 .pptx 擷取而來） ----------
-- 與 projects 分開存放：版面含圖片，若放在 projects 會讓每次登入都載入大量資料。
create table if not exists public.project_templates (
  project_id uuid primary key references public.projects(id) on delete cascade,
  template jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.project_templates enable row level security;
drop policy if exists project_templates_select on public.project_templates;
create policy project_templates_select on public.project_templates for select to authenticated
  using (public.app_role() in ('viewer','editor','admin'));
drop policy if exists project_templates_insert on public.project_templates;
create policy project_templates_insert on public.project_templates for insert to authenticated
  with check (public.app_role() in ('editor','admin'));
drop policy if exists project_templates_update on public.project_templates;
create policy project_templates_update on public.project_templates for update to authenticated
  using (public.app_role() in ('editor','admin')) with check (public.app_role() in ('editor','admin'));
drop policy if exists project_templates_delete on public.project_templates;
create policy project_templates_delete on public.project_templates for delete to authenticated
  using (public.app_role() in ('editor','admin'));

revoke all on public.project_templates from anon;
grant select, insert, update, delete on public.project_templates to authenticated;
