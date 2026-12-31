-- Guarda aperturas de WhatsApp de compras activas; el registro se copia al historial al eliminar.
-- El clic no constituye evidencia de que el usuario haya enviado un mensaje.
create table bingo_security.aperturas_whatsapp_compra (
 evento uuid primary key,
 inscripcion_id bigint not null references public.inscripciones(id) on delete cascade,
 abierta_en timestamptz not null default clock_timestamp(),
 usuario uuid,
 dispositivo text not null
);
create index aperturas_whatsapp_compra_id_fecha on bingo_security.aperturas_whatsapp_compra(inscripcion_id,abierta_en desc);
alter table bingo_security.aperturas_whatsapp_compra enable row level security;
revoke all on bingo_security.aperturas_whatsapp_compra from public,anon,authenticated,service_role;
alter table bingo_security.compras_eliminadas
 add column whatsapp_aperturas integer,
 add column whatsapp_primera_apertura timestamptz,
 add column whatsapp_ultima_apertura timestamptz,
 add column whatsapp_ultimo_dispositivo text,
 add column aviso_sin_contacto_confirmado boolean;

create function bingo_security.resumen_aperturas_whatsapp(_id bigint)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'aperturas',count(*)::integer,'primera_apertura',min(abierta_en),'ultima_apertura',max(abierta_en),
  'ultimo_dispositivo',(array_agg(dispositivo order by abierta_en desc,evento desc))[1]
 ) from bingo_security.aperturas_whatsapp_compra where inscripcion_id=_id
$$;
revoke all on function bingo_security.resumen_aperturas_whatsapp(bigint) from public,anon,authenticated,service_role;

create function bingo_security.registrar_apertura_whatsapp(_id bigint,_evento uuid,_session_token text,_device_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(bingo_security.auditoria_eliminacion_sesion(_session_token,_device_id),false) then
   raise exception 'Vuelve a entrar al administrador.' using errcode='42501';end if;
 if _evento is null then raise exception 'Identificador de apertura inválido.';end if;
 -- Evita que un clic llegue después de que la compra ya fue eliminada.
 perform 1 from public.inscripciones where id=_id and length(btrim(coalesce(telefono,'')))>0 for key share;
 if not found then raise exception 'La compra ya no está disponible o no tiene teléfono.' using errcode='P0002';end if;
 insert into bingo_security.aperturas_whatsapp_compra(evento,inscripcion_id,usuario,dispositivo)
 values(_evento,_id,auth.uid(),_device_id) on conflict(evento) do nothing;
 if not exists(select 1 from bingo_security.aperturas_whatsapp_compra where evento=_evento and inscripcion_id=_id and usuario=auth.uid() and dispositivo=_device_id) then
   raise exception 'Identificador de apertura inválido.';end if;
 return bingo_security.resumen_aperturas_whatsapp(_id);
end $$;
revoke all on function bingo_security.registrar_apertura_whatsapp(bigint,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function bingo_security.registrar_apertura_whatsapp(bigint,uuid,text,text) to authenticated;
create function public.rpc_registrar_apertura_whatsapp(_id bigint,_evento uuid,_session_token text,_device_id text)
returns jsonb language sql set search_path='' as $$
 select bingo_security.registrar_apertura_whatsapp(_id,_evento,_session_token,_device_id)
$$;
revoke all on function public.rpc_registrar_apertura_whatsapp(bigint,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.rpc_registrar_apertura_whatsapp(bigint,uuid,text,text) to authenticated;

create function bingo_security.estado_apertura_whatsapp(_id bigint,_session_token text,_device_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(bingo_security.auditoria_eliminacion_sesion(_session_token,_device_id),false) then
   raise exception 'Vuelve a entrar al administrador.' using errcode='42501';end if;
 if not exists(select 1 from public.inscripciones where id=_id) then raise exception 'La compra ya no está disponible.' using errcode='P0002';end if;
 return bingo_security.resumen_aperturas_whatsapp(_id);
end $$;
revoke all on function bingo_security.estado_apertura_whatsapp(bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function bingo_security.estado_apertura_whatsapp(bigint,text,text) to authenticated;
create function public.rpc_estado_apertura_whatsapp(_id bigint,_session_token text,_device_id text)
returns jsonb language sql set search_path='' as $$
 select bingo_security.estado_apertura_whatsapp(_id,_session_token,_device_id)
$$;
revoke all on function public.rpc_estado_apertura_whatsapp(bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function public.rpc_estado_apertura_whatsapp(bigint,text,text) to authenticated;

CREATE OR REPLACE FUNCTION bingo_security.registrar_compra_eliminada()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g bigint; motivo text; ruta text; contactado boolean; contacto text; whatsapp jsonb; aviso_confirmado boolean;
begin
 if current_setting('bingo_security.eliminacion_masiva',true)='true' then return old;end if;
 motivo:=nullif(btrim(current_setting('bingo_security.motivo_eliminacion',true)),'');
 if motivo is null then
   if auth.role() is distinct from 'service_role' then
      raise exception 'Actualiza el administrador e indica el motivo de eliminación.' using errcode='42501';
   end if;
   motivo:='Eliminación por servicio autorizado';
 end if;
 contacto:=nullif(current_setting('bingo_security.cliente_contactado',true),'');
 if contacto in ('true','false') then
   contactado:=contacto::boolean;
 elsif auth.role() is distinct from 'service_role' then
   raise exception 'Selecciona Sí o No en la pregunta sobre el contacto al cliente.' using errcode='22023';
 end if;
 whatsapp:=bingo_security.resumen_aperturas_whatsapp(old.id);
 aviso_confirmado:=nullif(current_setting('bingo_security.aviso_sin_contacto_confirmado',true),'')='true';
 if auth.role() is distinct from 'service_role' and (
   contactado is false or coalesce((whatsapp->>'aperturas')::integer,0)=0
 ) and not coalesce(aviso_confirmado,false) then
   raise exception 'Confirma que deseas eliminar la compra sin contacto registrado.' using errcode='22023';
 end if;
 ruta:=substring(old.comprobante from '^https://dbkixcpwirjwjvjintkr[.]supabase[.]co/storage/v1/object/public/comprobantes/([A-Za-z0-9/_-]+[.](jpg|jpeg|png|webp))$');
 -- substring de expresión con grupos toma el primer grupo, es decir la ruta completa.
 select generacion into g from bingo_security.eliminaciones_sorteo where singleton;
 insert into bingo_security.compras_eliminadas(generacion,usuario,correo,dispositivo,motivo,compra,comprobante,cliente_contactado,whatsapp_aperturas,whatsapp_primera_apertura,whatsapp_ultima_apertura,whatsapp_ultimo_dispositivo,aviso_sin_contacto_confirmado)
 values(g,auth.uid(),auth.jwt()->>'email',nullif(current_setting('bingo_security.dispositivo_eliminacion',true),''),motivo,to_jsonb(old),ruta,contactado,coalesce((whatsapp->>'aperturas')::integer,0),
 (whatsapp->>'primera_apertura')::timestamptz,(whatsapp->>'ultima_apertura')::timestamptz,
 whatsapp->>'ultimo_dispositivo',coalesce(aviso_confirmado,false));
 return old;
end $function$
;
CREATE OR REPLACE FUNCTION bingo_security.eliminar_compra_auditada(_id bigint, _motivo text, _session_token text, _device_id text, _cliente_contactado boolean, _confirmar_aviso boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare liberados integer;
begin
 if not coalesce(bingo_security.auditoria_eliminacion_sesion(_session_token,_device_id),false) then
    raise exception 'Vuelve a entrar al administrador.' using errcode='42501';
 end if;
 if length(btrim(coalesce(_motivo,''))) not between 3 and 300 then raise exception 'Indica un motivo de 3 a 300 caracteres.';end if;
 if _cliente_contactado is null then raise exception 'Selecciona Sí o No en la pregunta sobre el contacto al cliente.' using errcode='22023';end if;
 -- Serializa el registro de aperturas con la eliminación de esta misma compra.
 perform 1 from public.inscripciones where id=_id for update;
 if not found then return 0;end if;
 if (_cliente_contactado is false or not exists (
   select 1 from bingo_security.aperturas_whatsapp_compra where inscripcion_id=_id
 )) and not coalesce(_confirmar_aviso,false) then
   raise exception 'Confirma que deseas eliminar la compra sin contacto registrado.' using errcode='22023';
 end if;
 perform set_config('bingo_security.aviso_sin_contacto_confirmado',coalesce(_confirmar_aviso,false)::text,true);
 perform set_config('bingo_security.cliente_contactado',_cliente_contactado::text,true);
 perform set_config('bingo_security.motivo_eliminacion',btrim(_motivo),true);
 perform set_config('bingo_security.dispositivo_eliminacion',_device_id,true);
 liberados:=public.rpc_eliminar_inscripcion_seguro(_id);
 perform set_config('bingo_security.aviso_sin_contacto_confirmado','',true);
 perform set_config('bingo_security.cliente_contactado','',true);
 perform set_config('bingo_security.motivo_eliminacion','',true);
 perform set_config('bingo_security.dispositivo_eliminacion','',true);
 return liberados;
end $function$
;
revoke all on function bingo_security.eliminar_compra_auditada(bigint,text,text,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function bingo_security.eliminar_compra_auditada(bigint,text,text,text,boolean,boolean) to authenticated;
create function public.rpc_eliminar_compra_auditada(_id bigint,_motivo text,_session_token text,_device_id text,_cliente_contactado boolean,_confirmar_aviso boolean)
returns integer language sql set search_path='' as $$
 select bingo_security.eliminar_compra_auditada(_id,_motivo,_session_token,_device_id,_cliente_contactado,_confirmar_aviso)
$$;
revoke all on function public.rpc_eliminar_compra_auditada(bigint,text,text,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.rpc_eliminar_compra_auditada(bigint,text,text,text,boolean,boolean) to authenticated;
-- Las versiones anteriores no pueden saltarse la confirmación nueva.
create or replace function bingo_security.eliminar_compra_auditada(_id bigint,_motivo text,_session_token text,_device_id text,_cliente_contactado boolean)
returns integer language sql security definer set search_path='' as $$
 select bingo_security.eliminar_compra_auditada(_id,_motivo,_session_token,_device_id,_cliente_contactado,false)
$$;

CREATE OR REPLACE FUNCTION bingo_security.consultar_compras_eliminadas(_session_token text, _device_id text, _texto text DEFAULT ''::text, _pagina integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
   'fecha',eliminada_en,'correo',correo,'dispositivo',dispositivo,'motivo',motivo,'cliente_contactado',cliente_contactado,
   'whatsapp_aperturas',whatsapp_aperturas,'whatsapp_primera_apertura',whatsapp_primera_apertura,
   'whatsapp_ultima_apertura',whatsapp_ultima_apertura,'whatsapp_ultimo_dispositivo',whatsapp_ultimo_dispositivo,
   'aviso_sin_contacto_confirmado',aviso_sin_contacto_confirmado,
   'nombre',compra->>'nombre','cedula',compra->>'cedula','telefono',compra->>'telefono',
   'cartones',compra->'cartones','estado',compra->>'estado','monto',compra->>'monto_bs',
   'referencia',compra->>'referencia4dig','id',compra->>'id',
   'comprobante',comprobante) order by evento desc) from pagina),'[]'::jsonb))
 into resultado;
 return resultado;
end $function$
;
