create table public.bingo_app_installations (
 id uuid primary key,
 first_seen timestamptz not null default now(),
 last_seen timestamptz not null default now(),
 subscription_id uuid references public.bingo_push_subscriptions(id) on delete set null
);
create index bingo_app_installations_subscription_idx on public.bingo_app_installations(subscription_id);
alter table public.bingo_app_installations enable row level security;
revoke all on public.bingo_app_installations from public,anon,authenticated;
grant select,insert,update,delete on public.bingo_app_installations to service_role;

create function public.bingo_app_installation_seen(p_id uuid,p_observed boolean,p_endpoint text,p_auth text)
returns void language plpgsql security invoker set search_path='' as $$
declare linked uuid;
begin
 if p_observed and p_endpoint is not null and p_auth is not null then
  select id into linked from public.bingo_push_subscriptions where endpoint=p_endpoint and auth_key=p_auth and active;
 end if;
 insert into public.bingo_app_installations(id,subscription_id) values(p_id,linked)
 on conflict(id) do update set last_seen=now(),subscription_id=case when p_observed then excluded.subscription_id else bingo_app_installations.subscription_id end;
end $$;
revoke all on function public.bingo_app_installation_seen(uuid,boolean,text,text) from public,anon,authenticated;
grant execute on function public.bingo_app_installation_seen(uuid,boolean,text,text) to service_role;

create function public.bingo_app_installation_stats()
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
  'installed',count(*),
  'with_notifications',count(s.id) filter(where s.active),
  'without_notifications',count(*)-count(s.id) filter(where s.active)
 ) from public.bingo_app_installations i left join public.bingo_push_subscriptions s on s.id=i.subscription_id
$$;
revoke all on function public.bingo_app_installation_stats() from public,anon,authenticated;
grant execute on function public.bingo_app_installation_stats() to service_role;
