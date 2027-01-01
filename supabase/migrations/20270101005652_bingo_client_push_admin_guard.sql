create function bingo_security.bingo_push_admin_autorizar(p_token text,p_device text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and coalesce(bingo_security.auditoria_eliminacion_sesion(p_token,p_device),false)
$$;
revoke all on function bingo_security.bingo_push_admin_autorizar(text,text) from public,anon;
grant execute on function bingo_security.bingo_push_admin_autorizar(text,text) to authenticated;
create or replace function public.bingo_push_admin_autorizar(p_token text,p_device text)
returns boolean language sql stable security invoker set search_path='' as $$
 select bingo_security.bingo_push_admin_autorizar(p_token,p_device)
$$;