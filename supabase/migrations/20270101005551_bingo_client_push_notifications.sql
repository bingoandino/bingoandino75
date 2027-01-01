
create table public.bingo_push_keys (
 singleton boolean primary key default true check(singleton),
 public_key text not null,
 private_key text not null
);
create table public.bingo_push_subscriptions (
 id uuid primary key default gen_random_uuid(),
 endpoint text not null unique check(length(endpoint)<=2048),
 p256dh text not null,
 auth_key text not null,
 active boolean not null default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table public.bingo_push_campaigns (
 id uuid primary key,
 title text not null check(length(title) between 1 and 80),
 body text not null check(length(body) between 1 and 240),
 created_at timestamptz not null default now()
);
create table public.bingo_push_targets (
 campaign_id uuid not null references public.bingo_push_campaigns(id),
 subscription_id uuid not null references public.bingo_push_subscriptions(id),
 status text not null default 'pending' check(status in('pending','sending','accepted','expired','failed','skipped')),
 updated_at timestamptz not null default now(),
 primary key(campaign_id,subscription_id)
);
create index bingo_push_targets_status_idx on public.bingo_push_targets(campaign_id,status);
alter table public.bingo_push_keys enable row level security;
alter table public.bingo_push_subscriptions enable row level security;
alter table public.bingo_push_campaigns enable row level security;
alter table public.bingo_push_targets enable row level security;
revoke all on public.bingo_push_keys,public.bingo_push_subscriptions,public.bingo_push_campaigns,public.bingo_push_targets from public,anon,authenticated;
grant select,insert,update,delete on public.bingo_push_keys,public.bingo_push_subscriptions,public.bingo_push_campaigns,public.bingo_push_targets to service_role;

create function public.bingo_push_admin_autorizar(p_token text,p_device text)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(bingo_security.auditoria_eliminacion_sesion(p_token,p_device),false)
$$;
revoke all on function public.bingo_push_admin_autorizar(text,text) from public,anon;
grant execute on function public.bingo_push_admin_autorizar(text,text) to authenticated;

create function public.bingo_push_create_campaign(p_id uuid,p_title text,p_body text)
returns uuid language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(750027);
 if exists(select 1 from public.bingo_push_campaigns where id=p_id) then return p_id; end if;
 if exists(select 1 from public.bingo_push_targets where status in('pending','sending')) then
  raise exception 'Hay un envío pendiente. Continúalo primero.';
 end if;
 if exists(select 1 from public.bingo_push_campaigns where created_at>now()-interval '1 minute') then
  raise exception 'Espera un minuto entre envíos.';
 end if;
 insert into public.bingo_push_campaigns(id,title,body) values(p_id,p_title,p_body);
 insert into public.bingo_push_targets(campaign_id,subscription_id)
 select p_id,id from public.bingo_push_subscriptions where active;
 return p_id;
end $$;
revoke all on function public.bingo_push_create_campaign(uuid,text,text) from public,anon,authenticated;
grant execute on function public.bingo_push_create_campaign(uuid,text,text) to service_role;

create function public.bingo_push_claim(p_id uuid)
returns table(subscription_id uuid,endpoint text,p256dh text,auth_key text)
language plpgsql security invoker set search_path='' as $$
begin
 update public.bingo_push_targets t set status='failed',updated_at=now()
 where t.campaign_id=p_id and t.status='sending' and t.updated_at<now()-interval '2 minutes';
 update public.bingo_push_targets t set status='skipped',updated_at=now()
 where t.campaign_id=p_id and t.status='pending' and not exists(select 1 from public.bingo_push_subscriptions s where s.id=t.subscription_id and s.active);
 return query with selected as (
  select t.subscription_id from public.bingo_push_targets t where t.campaign_id=p_id and t.status='pending'
  order by t.subscription_id limit 20 for update skip locked
 ), updated as (
  update public.bingo_push_targets t set status='sending',updated_at=now() from selected q
  where t.campaign_id=p_id and t.subscription_id=q.subscription_id returning t.subscription_id
 ) select s.id,s.endpoint,s.p256dh,s.auth_key from updated u join public.bingo_push_subscriptions s on s.id=u.subscription_id;
end $$;
revoke all on function public.bingo_push_claim(uuid) from public,anon,authenticated;
grant execute on function public.bingo_push_claim(uuid) to service_role;

create function public.bingo_push_summary(p_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',c.id,'title',c.title,'body',c.body,'created_at',c.created_at,
 'total',count(t.subscription_id),
 'pending',count(t.subscription_id) filter(where t.status='pending'),
 'sending',count(t.subscription_id) filter(where t.status='sending'),
 'accepted',count(t.subscription_id) filter(where t.status='accepted'),
 'expired',count(t.subscription_id) filter(where t.status='expired'),
 'failed',count(t.subscription_id) filter(where t.status='failed'),
 'skipped',count(t.subscription_id) filter(where t.status='skipped'))
 from public.bingo_push_campaigns c left join public.bingo_push_targets t on t.campaign_id=c.id
 where c.id=p_id group by c.id
$$;
revoke all on function public.bingo_push_summary(uuid) from public,anon,authenticated;
grant execute on function public.bingo_push_summary(uuid) to service_role;
