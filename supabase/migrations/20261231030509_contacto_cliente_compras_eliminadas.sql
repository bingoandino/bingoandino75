-- Contacto al cliente: respuesta obligatoria en eliminaciones manuales.
alter table bingo_security.compras_eliminadas add column cliente_contactado boolean;
CREATE OR REPLACE FUNCTION bingo_security.registrar_compra_eliminada()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g bigint; motivo text; ruta text; contactado boolean; contacto text;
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
 ruta:=substring(old.comprobante from '^https://dbkixcpwirjwjvjintkr[.]supabase[.]co/storage/v1/object/public/comprobantes/([A-Za-z0-9/_-]+[.](jpg|jpeg|png|webp))$');
 -- substring de expresión con grupos toma el primer grupo, es decir la ruta completa.
 select generacion into g from bingo_security.eliminaciones_sorteo where singleton;
 insert into bingo_security.compras_eliminadas(generacion,usuario,correo,dispositivo,motivo,compra,comprobante,cliente_contactado)
 values(g,auth.uid(),auth.jwt()->>'email',nullif(current_setting('bingo_security.dispositivo_eliminacion',true),''),motivo,to_jsonb(old),ruta,contactado);
 return old;
end $function$
;
CREATE OR REPLACE FUNCTION bingo_security.eliminar_compra_auditada(_id bigint, _motivo text, _session_token text, _device_id text, _cliente_contactado boolean)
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
 perform set_config('bingo_security.cliente_contactado',_cliente_contactado::text,true);
 perform set_config('bingo_security.motivo_eliminacion',btrim(_motivo),true);
 perform set_config('bingo_security.dispositivo_eliminacion',_device_id,true);
 liberados:=public.rpc_eliminar_inscripcion_seguro(_id);
 perform set_config('bingo_security.cliente_contactado','',true);
 perform set_config('bingo_security.motivo_eliminacion','',true);
 perform set_config('bingo_security.dispositivo_eliminacion','',true);
 return liberados;
end $function$
;
revoke all on function bingo_security.eliminar_compra_auditada(bigint,text,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function bingo_security.eliminar_compra_auditada(bigint,text,text,text,boolean) to authenticated;
create function public.rpc_eliminar_compra_auditada(_id bigint,_motivo text,_session_token text,_device_id text,_cliente_contactado boolean)
returns integer language sql set search_path='' as $$
 select bingo_security.eliminar_compra_auditada(_id,_motivo,_session_token,_device_id,_cliente_contactado)
$$;
revoke all on function public.rpc_eliminar_compra_auditada(bigint,text,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.rpc_eliminar_compra_auditada(bigint,text,text,text,boolean) to authenticated;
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
   'nombre',compra->>'nombre','cedula',compra->>'cedula','telefono',compra->>'telefono',
   'cartones',compra->'cartones','estado',compra->>'estado','monto',compra->>'monto_bs',
   'referencia',compra->>'referencia4dig','id',compra->>'id',
   'comprobante',comprobante) order by evento desc) from pagina),'[]'::jsonb))
 into resultado;
 return resultado;
end $function$
;
-- La versión anterior no permite responder la pregunta nueva; pide actualizar.
create or replace function bingo_security.eliminar_compra_auditada(_id bigint,_motivo text,_session_token text,_device_id text)
returns integer language plpgsql security definer set search_path='' as $$
begin
 raise exception 'Actualiza el administrador y responde si se le escribió al cliente.' using errcode='22023';
end $$;
