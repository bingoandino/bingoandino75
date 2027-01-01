create function public.bingo_push_count()
returns bigint language sql stable security invoker set search_path='' as $$
 select count(*) from public.bingo_push_subscriptions where active
$$;
revoke all on function public.bingo_push_count() from public,anon,authenticated;
grant execute on function public.bingo_push_count() to service_role;