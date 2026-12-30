-- Food: datos de la cuenta bancaria para los mensajes de cobro.
-- Solo agrega una columna de texto vacía a food_business. No cambia datos ni toca otras tablas.
begin;
set local lock_timeout = '10s';
alter table public.food_business add column if not exists bank text not null default '' check (length(bank) <= 500);
grant update (bank) on public.food_business to anon;
notify pgrst, 'reload schema';
commit;
