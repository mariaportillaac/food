-- Food: límite de deuda general y por cliente.
-- Solo agrega una columna vacía a food_business y otra a food_clients. No cambia datos ni toca otras tablas.
begin;
set local lock_timeout = '10s';

alter table public.food_business add column if not exists debt_limit integer check (debt_limit between 0 and 1000000000);
alter table public.food_clients add column if not exists debt_limit integer check (debt_limit between 0 and 1000000000);

grant update (debt_limit) on public.food_business to anon;
grant insert (debt_limit), update (debt_limit) on public.food_clients to anon;

-- Quien solo vende puede editar clientes, pero no su límite.
create or replace function food_private.cuida_limite() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user = 'anon' and new.debt_limit is distinct from (case when tg_op = 'UPDATE' then old.debt_limit end) and not food_private.admin() then
    raise exception 'Solo administración cambia el límite' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function food_private.cuida_limite() from public, anon, authenticated;
create or replace trigger cuida_limite before insert or update on public.food_clients for each row execute function food_private.cuida_limite();

notify pgrst, 'reload schema';
commit;
