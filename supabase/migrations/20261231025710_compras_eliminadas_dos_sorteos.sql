
-- Historial privado de eliminaciones: dos sorteos consecutivos, no dos días.
create table bingo_security.eliminaciones_sorteo (
  singleton boolean primary key default true check(singleton),
  generacion bigint not null default 1 check(generacion>0)
);
insert into bingo_security.eliminaciones_sorteo(singleton) values(true);
create table bingo_security.compras_eliminadas (
  evento bigint generated always as identity primary key,
  generacion bigint not null,
  eliminada_en timestamptz not null default clock_timestamp(),
  usuario uuid,
  correo text,
  dispositivo text,
  motivo text not null,
  compra jsonb not null,
  comprobante text
);
create index compras_eliminadas_generacion on bingo_security.compras_eliminadas(generacion, evento desc);
create index compras_eliminadas_comprobante on bingo_security.compras_eliminadas(comprobante) where comprobante is not null;
-- Solo conserva identificadores de archivo aleatorios hasta confirmar el borrado por Storage API.
create table bingo_security.comprobantes_eliminados_purga (
  ruta text primary key
);
alter table bingo_security.eliminaciones_sorteo enable row level security;
alter table bingo_security.compras_eliminadas enable row level security;
alter table bingo_security.comprobantes_eliminados_purga enable row level security;
revoke all on bingo_security.eliminaciones_sorteo,bingo_security.compras_eliminadas,bingo_security.comprobantes_eliminados_purga from public,anon,authenticated,service_role;

create function bingo_security.auditoria_eliminacion_sesion(_token text,_device text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.es_admin_bingo() and exists(
  select 1 from public.sesiones_activas s
  where s.session_token=_token and s.device_id=_device
    and s.activa and s.tipo='admin' and s.autenticacion_tipo='otp' and s.expires_at>now()
    and lower(s.user_email)=lower(auth.jwt()->>'email')
 )
$$;
revoke all on function bingo_security.auditoria_eliminacion_sesion(text,text) from public,anon,authenticated,service_role;

-- El propio respaldo transaccional identifica los reinicios y las restauraciones.
create function bingo_security.rotar_compras_eliminadas()
returns trigger language plpgsql security definer set search_path='' as $$
declare g bigint;
begin
 if new.reason not in ('Antes de reiniciar sorteo','Antes de restaurar otro respaldo') then return new;end if;
 perform set_config('bingo_security.eliminacion_masiva','true',true);
 if new.reason='Antes de reiniciar sorteo' then
   update bingo_security.eliminaciones_sorteo set generacion=generacion+1 where singleton returning generacion into g;
   insert into bingo_security.comprobantes_eliminados_purga(ruta)
      select distinct comprobante from bingo_security.compras_eliminadas
      where generacion<g-1 and comprobante is not null on conflict do nothing;
   delete from bingo_security.compras_eliminadas where generacion<g-1;
 end if;
 return new;
end $$;
revoke all on function bingo_security.rotar_compras_eliminadas() from public,anon,authenticated,service_role;
create trigger rotar_compras_eliminadas after insert on bingo_security.snapshots
 for each row execute function bingo_security.rotar_compras_eliminadas();

create function bingo_security.registrar_compra_eliminada()
returns trigger language plpgsql security definer set search_path='' as $$
declare g bigint; motivo text; ruta text;
begin
 if current_setting('bingo_security.eliminacion_masiva',true)='true' then return old;end if;
 motivo:=nullif(btrim(current_setting('bingo_security.motivo_eliminacion',true)),'');
 if motivo is null then
   if auth.role() is distinct from 'service_role' then
      raise exception 'Actualiza el administrador e indica el motivo de eliminación.' using errcode='42501';
   end if;
   motivo:='Eliminación por servicio autorizado';
 end if;
 ruta:=substring(old.comprobante from '^https://dbkixcpwirjwjvjintkr[.]supabase[.]co/storage/v1/object/public/comprobantes/([A-Za-z0-9/_-]+[.](jpg|jpeg|png|webp))$');
 -- substring de expresión con grupos toma el primer grupo, es decir la ruta completa.
 select generacion into g from bingo_security.eliminaciones_sorteo where singleton;
 insert into bingo_security.compras_eliminadas(generacion,usuario,correo,dispositivo,motivo,compra,comprobante)
 values(g,auth.uid(),auth.jwt()->>'email',nullif(current_setting('bingo_security.dispositivo_eliminacion',true),''),motivo,to_jsonb(old),ruta);
 return old;
end $$;
revoke all on function bingo_security.registrar_compra_eliminada() from public,anon,authenticated,service_role;
create trigger auditar_compra_eliminada before delete on public.inscripciones
 for each row execute function bingo_security.registrar_compra_eliminada();

create function bingo_security.eliminar_compra_auditada(_id bigint,_motivo text,_session_token text,_device_id text)
returns integer language plpgsql security definer set search_path='' as $$
declare liberados integer;
begin
 if not coalesce(bingo_security.auditoria_eliminacion_sesion(_session_token,_device_id),false) then
    raise exception 'Vuelve a entrar al administrador.' using errcode='42501';
 end if;
 if length(btrim(coalesce(_motivo,''))) not between 3 and 300 then raise exception 'Indica un motivo de 3 a 300 caracteres.';end if;
 perform set_config('bingo_security.motivo_eliminacion',btrim(_motivo),true);
 perform set_config('bingo_security.dispositivo_eliminacion',_device_id,true);
 liberados:=public.rpc_eliminar_inscripcion_seguro(_id);
 perform set_config('bingo_security.motivo_eliminacion','',true);
 perform set_config('bingo_security.dispositivo_eliminacion','',true);
 return liberados;
end $$;
revoke all on function bingo_security.eliminar_compra_auditada(bigint,text,text,text) from public,anon,authenticated,service_role;
grant execute on function bingo_security.eliminar_compra_auditada(bigint,text,text,text) to authenticated;
create function public.rpc_eliminar_compra_auditada(_id bigint,_motivo text,_session_token text,_device_id text)
returns integer language sql set search_path='' as $$
 select bingo_security.eliminar_compra_auditada(_id,_motivo,_session_token,_device_id)
$$;
revoke all on function public.rpc_eliminar_compra_auditada(bigint,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.rpc_eliminar_compra_auditada(bigint,text,text,text) to authenticated;

create function bingo_security.consultar_compras_eliminadas(_session_token text,_device_id text,_texto text default '',_pagina integer default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g bigint; q text:=lower(btrim(coalesce(_texto,''))); resultado jsonb;
begin
 if not coalesce(bingo_security.auditoria_eliminacion_sesion(_session_token,_device_id),false) then
   raise exception 'Vuelve a entrar al administrador.' using errcode='42501';end if;
 if length(q)>100 or _pagina is null or _pagina not between 0 and 10000 then raise exception 'Búsqueda inválida';end if;
 select generacion into g from bingo_security.eliminaciones_sorteo where singleton;
 with filtradas as (
  select e.* from bingo_security.compras_eliminadas e
   where e.generacion>=g-1 and (
   q='' or position(q in lower(coalesce(e.compra->>'nombre','')))>0
   or position(q in coalesce(e.compra->>'cedula',''))>0
   or position(q in coalesce(e.compra->>'telefono',''))>0
   or q=e.compra->>'referencia4dig'
   or exists(select 1 from jsonb_array_elements_text(coalesce(e.compra->'cartones','[]'::jsonb)) c where c=q)
  )
 ), pagina as (
  select * from filtradas order by evento desc limit 50 offset _pagina*50
 )
 select jsonb_build_object('total',(select count(*) from filtradas),
 'registros',coalesce((select jsonb_agg(jsonb_build_object(
   'evento',evento,'sorteo',case when generacion=g then 'Actual' else 'Anterior' end,
   'fecha',eliminada_en,'correo',correo,'dispositivo',dispositivo,'motivo',motivo,
   'nombre',compra->>'nombre','cedula',compra->>'cedula','telefono',compra->>'telefono',
   'cartones',compra->'cartones','estado',compra->>'estado','monto',compra->>'monto_bs',
   'referencia',compra->>'referencia4dig','id',compra->>'id',
   'comprobante',comprobante) order by evento desc) from pagina),'[]'::jsonb))
 into resultado;
 return resultado;
end $$;
revoke all on function bingo_security.consultar_compras_eliminadas(text,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function bingo_security.consultar_compras_eliminadas(text,text,text,integer) to authenticated;
create function public.rpc_consultar_compras_eliminadas(_session_token text,_device_id text,_texto text default '',_pagina integer default 0)
returns jsonb language sql set search_path='' as $$
 select bingo_security.consultar_compras_eliminadas(_session_token,_device_id,_texto,_pagina)
$$;
revoke all on function public.rpc_consultar_compras_eliminadas(text,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.rpc_consultar_compras_eliminadas(text,text,text,integer) to authenticated;

-- No se borra ni reemplaza una captura archivada, incluso desde una versión anterior de la web.
create function bingo_security.comprobante_eliminado_protegido(_ruta text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from bingo_security.compras_eliminadas where comprobante=_ruta)
$$;
create function bingo_security.comprobante_eliminado_pendiente(_ruta text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from bingo_security.comprobantes_eliminados_purga where ruta=_ruta)
$$;
create function bingo_security.comprobante_compra_vigente(_ruta text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.inscripciones where comprobante='https://dbkixcpwirjwjvjintkr.supabase.co/storage/v1/object/public/comprobantes/'||_ruta)
$$;
revoke all on function bingo_security.comprobante_eliminado_protegido(text),bingo_security.comprobante_eliminado_pendiente(text),bingo_security.comprobante_compra_vigente(text) from public,anon,authenticated,service_role;
grant execute on function bingo_security.comprobante_eliminado_protegido(text),bingo_security.comprobante_eliminado_pendiente(text),bingo_security.comprobante_compra_vigente(text) to anon,authenticated;
create policy comprobantes_eliminados_no_borrar on storage.objects as restrictive for delete to anon,authenticated
 using(bucket_id<>'comprobantes' or (not bingo_security.comprobante_eliminado_protegido(name)
 and (not bingo_security.comprobante_eliminado_pendiente(name) or not bingo_security.comprobante_compra_vigente(name))));
create policy comprobantes_eliminados_no_reemplazar on storage.objects as restrictive for update to anon,authenticated
 using(bucket_id<>'comprobantes' or (not bingo_security.comprobante_eliminado_protegido(name) and not bingo_security.comprobante_eliminado_pendiente(name)))
 with check(bucket_id<>'comprobantes' or (not bingo_security.comprobante_eliminado_protegido(name) and not bingo_security.comprobante_eliminado_pendiente(name)));
create policy comprobantes_eliminados_privados on storage.objects as restrictive for select to anon,authenticated
 using(bucket_id<>'comprobantes' or public.es_admin_bingo() or
 (not bingo_security.comprobante_eliminado_protegido(name) and not bingo_security.comprobante_eliminado_pendiente(name)));

-- La limpieza física usa la API Storage, nunca DELETE directo sobre storage.objects.
create function bingo_security.purgar_comprobantes_eliminados(_session_token text,_device_id text)
returns text[] language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(bingo_security.auditoria_eliminacion_sesion(_session_token,_device_id),false) then
   raise exception 'Vuelve a entrar al administrador.' using errcode='42501';end if;
 delete from bingo_security.comprobantes_eliminados_purga p
  where not exists(select 1 from storage.objects o where o.bucket_id='comprobantes' and o.name=p.ruta)
     or bingo_security.comprobante_compra_vigente(p.ruta)
     or exists (
       select 1 from bingo_security.snapshots s
       cross join lateral jsonb_array_elements(coalesce(s.payload->'inscripciones','[]'::jsonb)) i
       where i->>'comprobante'='https://dbkixcpwirjwjvjintkr.supabase.co/storage/v1/object/public/comprobantes/'||p.ruta
     );
 return array(select p.ruta from bingo_security.comprobantes_eliminados_purga p
  where not bingo_security.comprobante_eliminado_protegido(p.ruta) order by p.ruta limit 100);
end $$;
revoke all on function bingo_security.purgar_comprobantes_eliminados(text,text) from public,anon,authenticated,service_role;
grant execute on function bingo_security.purgar_comprobantes_eliminados(text,text) to authenticated;
create function public.rpc_purgar_comprobantes_eliminados(_session_token text,_device_id text)
returns text[] language sql set search_path='' as $$
 select bingo_security.purgar_comprobantes_eliminados(_session_token,_device_id)
$$;
revoke all on function public.rpc_purgar_comprobantes_eliminados(text,text) from public,anon,authenticated,service_role;
grant execute on function public.rpc_purgar_comprobantes_eliminados(text,text) to authenticated;
