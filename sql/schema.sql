-- Ejecutar en Supabase > SQL Editor
create extension if not exists btree_gist;

create table usuarios (
  id uuid primary key references auth.users(id) on delete cascade,
  nombre varchar not null,
  correo varchar not null unique,
  rol varchar not null default 'cliente' check (rol in ('admin','empleado','cliente'))
);
create table salones (
  id uuid primary key default gen_random_uuid(),
  nombre varchar not null,
  capacidad int not null check (capacidad > 0),
  precio_hora numeric(10,2) not null check (precio_hora >= 0),
  activo boolean default true
);
create table reservaciones (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references usuarios(id),
  salon_id uuid not null references salones(id),
  fecha_inicio timestamptz not null,
  fecha_fin timestamptz not null,
  estado varchar not null default 'pendiente' check (estado in ('pendiente','confirmada','cancelada')),
  total numeric(10,2),
  check (fecha_fin > fecha_inicio),
  -- evita empalmes de horario en el mismo salón
  exclude using gist (salon_id with =, tstzrange(fecha_inicio, fecha_fin) with &&) where (estado <> 'cancelada')
);
create table pagos (
  id uuid primary key default gen_random_uuid(),
  reservacion_id uuid not null references reservaciones(id) on delete cascade,
  monto numeric(10,2) not null,
  metodo varchar not null,
  fecha_pago timestamptz default now()
);
create table servicios_extra (
  id uuid primary key default gen_random_uuid(),
  nombre varchar not null,
  precio numeric(10,2) not null
);
create table reservacion_servicios (
  reservacion_id uuid references reservaciones(id) on delete cascade,
  servicio_id uuid references servicios_extra(id),
  cantidad int not null default 1,
  primary key (reservacion_id, servicio_id)
);

-- Seguridad: RLS activo y sin políticas = el acceso directo con la anon key queda bloqueado.
-- Solo la API (service_role key) puede leer/escribir.
alter table usuarios enable row level security;
alter table salones enable row level security;
alter table reservaciones enable row level security;
alter table pagos enable row level security;
alter table servicios_extra enable row level security;
alter table reservacion_servicios enable row level security;

-- Para convertir a alguien en administrador (después de que se registre):
-- update usuarios set rol = 'admin' where correo = 'tu@correo.com';
