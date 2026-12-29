-- Ventas y abonos: esquema, permisos y seguridad por filas.
-- Convive con otros aplicativos en el mismo proyecto de Supabase: todo lleva el prefijo food_
-- y no se modifica nada fuera de él. En particular, no hay disparadores en auth.users.
-- Todos los valores de dinero están en centavos.
create schema if not exists food_private;
revoke all on schema food_private from public;
grant usage on schema food_private to authenticated, service_role;

create table public.food_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  username text not null unique check (length(username) between 1 and 120),
  role text not null default 'seller' check (role in ('admin','seller')),
  active boolean not null default false,
  owner boolean not null default false,
  updated_at timestamptz not null default clock_timestamp()
);
create unique index food_una_sola_duena on public.food_profiles (owner) where owner;

create table public.food_business (
  id boolean primary key default true check (id),
  name text not null default 'Mi negocio' check (length(name) between 1 and 60),
  sub text not null default '' check (length(sub) <= 90),
  color text not null default '#ffc21a' check (color ~ '^#[0-9a-fA-F]{6}$'),
  phone text not null default '' check (length(phone) <= 30),
  addr text not null default '' check (length(addr) <= 120),
  currency text not null default '$' check (length(currency) between 1 and 4),
  cc text not null default '593' check (cc ~ '^[0-9]{0,4}$'),
  foot text not null default '' check (length(foot) <= 200),
  logo text not null default '',
  updated_at timestamptz not null default clock_timestamp()
);
insert into public.food_business default values;

create table public.food_products (
  id text primary key check (id ~ '^[a-z0-9]{6,40}$'),
  name text not null check (length(name) between 1 and 60),
  price integer not null check (price > 0 and price <= 1000000000),
  image text not null default '',
  off boolean not null default false,
  updated_at timestamptz not null default clock_timestamp()
);
-- El costo va aparte para que quien solo vende no pueda leerlo.
create table public.food_product_costs (
  product_id text primary key references public.food_products(id) on delete cascade,
  cost integer not null check (cost >= 0 and cost <= 1000000000)
);

create table public.food_clients (
  id text primary key check (id ~ '^[a-z0-9]{6,40}$'),
  name text not null check (length(name) between 1 and 80),
  phone text not null default '' check (length(phone) <= 30),
  note text not null default '' check (length(note) <= 150),
  off boolean not null default false,
  updated_at timestamptz not null default clock_timestamp()
);

create table public.food_moves (
  id text primary key check (id ~ '^[a-z0-9]{6,40}$'),
  kind text not null check (kind in ('v','a')),               -- v: venta, a: abono
  client_id text references public.food_clients(id),
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array' and length(items::text) < 20000),
  amount integer not null check (amount > 0 and amount <= 1000000000),
  status text check (status in ('paid','debt')),
  day date not null,
  method text not null default '' check (length(method) <= 30),
  note text not null default '' check (length(note) <= 200),
  created_by uuid default auth.uid() references public.food_profiles(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  voided boolean not null default false,
  voided_by uuid references public.food_profiles(id) on delete set null,
  updated_at timestamptz not null default clock_timestamp(),
  check ((kind = 'v' and status is not null) or (kind = 'a' and status is null)),
  check (client_id is not null or (kind = 'v' and status = 'paid'))
);
create index food_moves_updated on public.food_moves (updated_at, id);
create index food_moves_client on public.food_moves (client_id);
create index food_moves_created_by on public.food_moves (created_by);
create index food_moves_voided_by on public.food_moves (voided_by);
create table public.food_move_costs (
  move_id text primary key references public.food_moves(id) on delete cascade,
  cost bigint not null,
  complete boolean not null
);

-- Quién es quién. Viven en un esquema que la API no expone.
create function food_private.activo() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.food_profiles where id = auth.uid() and active) $$;
create function food_private.admin() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.food_profiles where id = auth.uid() and active and role = 'admin') $$;

create function food_private.marca() returns trigger language plpgsql set search_path = '' as
$$ begin new.updated_at := clock_timestamp(); return new; end $$;
create trigger marca before update on public.food_profiles for each row execute function food_private.marca();
create trigger marca before update on public.food_business for each row execute function food_private.marca();
create trigger marca before update on public.food_products for each row execute function food_private.marca();
create trigger marca before update on public.food_clients for each row execute function food_private.marca();
create trigger marca before update on public.food_moves for each row execute function food_private.marca();

create function food_private.cuida_cuentas() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.role, new.active) is distinct from (old.role, old.active) then
    if old.owner then raise exception 'La cuenta dueña no se puede limitar' using errcode = '42501'; end if;
    if old.id = auth.uid() then raise exception 'No puedes cambiar tu propio permiso' using errcode = '42501'; end if;
  end if;
  return new;
end $$;
create trigger cuida_cuentas before update on public.food_profiles for each row execute function food_private.cuida_cuentas();

create function food_private.quien_anula() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.voided is distinct from old.voided then new.voided_by := auth.uid(); end if;
  return new;
end $$;
create trigger quien_anula before update on public.food_moves for each row execute function food_private.quien_anula();

-- Guarda el costo vigente al momento de vender, sin mostrarlo a quien vende.
create function food_private.costo_venta() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'v' then
    insert into public.food_move_costs (move_id, cost, complete)
    select new.id, coalesce(sum(c.cost), 0), count(*) = count(c.cost)
    from jsonb_array_elements(new.items) i left join public.food_product_costs c on c.product_id = i->>'p';
  end if;
  return new;
end $$;
create trigger costo_venta after insert on public.food_moves for each row execute function food_private.costo_venta();

create function public.food_guardar_producto(p_id text, p_name text, p_price integer, p_cost integer, p_image text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if not food_private.admin() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  insert into public.food_products (id, name, price, image) values (p_id, p_name, p_price, coalesce(p_image, ''))
  on conflict (id) do update set name = excluded.name, price = excluded.price, image = coalesce(p_image, public.food_products.image);
  insert into public.food_product_costs (product_id, cost) values (p_id, p_cost)
  on conflict (product_id) do update set cost = excluded.cost;
end $$;

-- Lo único visible sin entrar: nombre, frase, color y logo, para la pantalla de ingreso.
create function public.food_portada() returns json language sql stable security definer set search_path = '' as
$$ select json_build_object('name', name, 'sub', sub, 'color', color, 'logo', logo) from public.food_business $$;

-- Permisos
alter table public.food_profiles enable row level security;
alter table public.food_business enable row level security;
alter table public.food_products enable row level security;
alter table public.food_product_costs enable row level security;
alter table public.food_clients enable row level security;
alter table public.food_moves enable row level security;
alter table public.food_move_costs enable row level security;

revoke all on public.food_profiles, public.food_business, public.food_products, public.food_product_costs, public.food_clients, public.food_moves, public.food_move_costs from anon, authenticated;
revoke all on all functions in schema food_private from public, anon, authenticated;
revoke all on function public.food_guardar_producto(text,text,integer,integer,text), public.food_portada() from public, anon, authenticated;
grant execute on function food_private.activo(), food_private.admin() to authenticated;
grant execute on function public.food_guardar_producto(text,text,integer,integer,text) to authenticated;
grant execute on function public.food_portada() to anon, authenticated;

grant select on public.food_profiles, public.food_business, public.food_products, public.food_product_costs, public.food_clients, public.food_moves, public.food_move_costs to authenticated;
grant update (name, role, active) on public.food_profiles to authenticated;
grant update (name, sub, color, phone, addr, currency, cc, foot, logo) on public.food_business to authenticated;
grant insert (id, name, price, image), update (name, price, image, off) on public.food_products to authenticated;
grant insert, update on public.food_product_costs to authenticated;
grant insert (id, name, phone, note), update (name, phone, note, off) on public.food_clients to authenticated;
grant insert (id, kind, client_id, items, amount, status, day, method, note), update (amount, status, day, note, voided) on public.food_moves to authenticated;
grant select, insert, update on public.food_profiles to service_role;

create policy leer on public.food_profiles for select to authenticated using (id = (select auth.uid()) or (select food_private.activo()));
create policy cambiar on public.food_profiles for update to authenticated using ((select food_private.admin())) with check ((select food_private.admin()));
create policy leer on public.food_business for select to authenticated using ((select food_private.activo()));
create policy cambiar on public.food_business for update to authenticated using ((select food_private.admin())) with check ((select food_private.admin()));
create policy leer on public.food_products for select to authenticated using ((select food_private.activo()));
create policy crear on public.food_products for insert to authenticated with check ((select food_private.admin()));
create policy cambiar on public.food_products for update to authenticated using ((select food_private.admin())) with check ((select food_private.admin()));
create policy leer on public.food_product_costs for select to authenticated using ((select food_private.admin()));
create policy crear on public.food_product_costs for insert to authenticated with check ((select food_private.admin()));
create policy cambiar on public.food_product_costs for update to authenticated using ((select food_private.admin())) with check ((select food_private.admin()));
create policy leer on public.food_clients for select to authenticated using ((select food_private.activo()));
create policy crear on public.food_clients for insert to authenticated with check ((select food_private.activo()));
create policy cambiar on public.food_clients for update to authenticated using ((select food_private.activo())) with check ((select food_private.activo()));
create policy leer on public.food_moves for select to authenticated using ((select food_private.activo()));
create policy crear on public.food_moves for insert to authenticated with check ((select food_private.activo()));
create policy cambiar on public.food_moves for update to authenticated using ((select food_private.admin())) with check ((select food_private.admin()));
create policy leer on public.food_move_costs for select to authenticated using ((select food_private.admin()));

-- Fotos: cualquiera con la dirección las ve, solo administración las sube o borra.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('food_fotos', 'food_fotos', true, 5242880, array['image/jpeg']) on conflict (id) do nothing;
create policy food_fotos_leer on storage.objects for select to authenticated using (bucket_id = 'food_fotos' and (select food_private.admin()));
create policy food_fotos_subir on storage.objects for insert to authenticated with check (bucket_id = 'food_fotos' and (select food_private.admin()));
create policy food_fotos_borrar on storage.objects for delete to authenticated using (bucket_id = 'food_fotos' and (select food_private.admin()));

-- Avisos en vivo entre dispositivos
alter publication supabase_realtime add table public.food_profiles, public.food_business, public.food_products, public.food_clients, public.food_moves;

-- Código de un solo uso para crear la cuenta dueña (o recuperar su contraseña).
-- Aquí solo se guarda su huella; únicamente la función food-cuentas puede consultarlo.
create table food_private.codigos (
  huella text primary key check (huella ~ '^[0-9a-f]{64}$'),
  vence timestamptz not null default now() + interval '7 days',
  usado timestamptz
);
alter table food_private.codigos enable row level security;
create function public.food_codigo(p_huella text, p_usar boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_usar then
    update food_private.codigos set usado = now() where huella = p_huella and usado is null and vence > now();
    return found;
  end if;
  return exists (select 1 from food_private.codigos where huella = p_huella and usado is null and vence > now());
end $$;
revoke all on function public.food_codigo(text, boolean) from public, anon, authenticated;
grant execute on function public.food_codigo(text, boolean) to service_role;
