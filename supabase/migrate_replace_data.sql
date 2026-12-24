-- ============================================================
-- 既有資料庫升級：「清除全部並重新匯入」功能（可重複執行）
-- 在 SQL Editor 執行一次即可。需先執行過 migrate_import_backups.sql（還原點）。
-- ============================================================
-- ---------- 清除本專案全部 ICD 資料並整批寫入（「全部清除／重新匯入」與它的還原用） ----------
-- 單一交易：任何一步失敗就整個取消，原資料不受影響。僅管理者可執行。
-- 刪除 ICD 會連帶刪除它的版次紀錄與往來文件（on delete cascade）。
create or replace function public.replace_project_data(p_project uuid, p_icds jsonb, p_revs jsonb, p_corr jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_del int; n_icd int; n_rev int; n_corr int;
begin
  if coalesce(public.app_role(), '') <> 'admin' then raise exception '只有管理者可以清除全部資料'; end if;
  if not exists (select 1 from public.projects where id = p_project) then raise exception '找不到專案'; end if;

  delete from public.icds where project_id = p_project;
  get diagnostics n_del = row_count;

  insert into public.icds
  select * from jsonb_populate_recordset(null::public.icds, coalesce((
    select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'created_at', now(), 'updated_at', now())
                     || jsonb_strip_nulls(e) || jsonb_build_object('project_id', p_project))
    from jsonb_array_elements(p_icds) e), '[]'::jsonb));
  get diagnostics n_icd = row_count;

  insert into public.icd_revisions
  select * from jsonb_populate_recordset(null::public.icd_revisions, coalesce((
    select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'created_at', now()) || jsonb_strip_nulls(e))
    from jsonb_array_elements(p_revs) e
    where (e->>'icd_id')::uuid in (select id from public.icds where project_id = p_project)), '[]'::jsonb));
  get diagnostics n_rev = row_count;

  insert into public.icd_correspondence
  select * from jsonb_populate_recordset(null::public.icd_correspondence, coalesce((
    select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'created_at', now()) || jsonb_strip_nulls(e))
    from jsonb_array_elements(p_corr) e
    where (e->>'icd_id')::uuid in (select id from public.icds where project_id = p_project)), '[]'::jsonb));
  get diagnostics n_corr = row_count;

  return jsonb_build_object('deleted', n_del, 'icds', n_icd, 'revs', n_rev, 'corr', n_corr);
end $$;
revoke all on function public.replace_project_data(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.replace_project_data(uuid, jsonb, jsonb, jsonb) to authenticated;

