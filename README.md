# Ventas y abonos

Aplicativo de ventas sin inventario: productos con foto, ventas pagadas o a crédito, abonos, estado de cuenta por cliente, reporte mensual y usuarios con contraseña.

- `public/`: el sitio (HTML, CSS y JavaScript, sin compilación). Cloudflare lo publica con cada cambio en `main`.
- `public/config.js`: dirección y clave **publicable** de Supabase. Nunca pongas aquí la clave secreta.
- `supabase/migrations/`: tablas `food_`, permisos y almacenamiento. Conviven con otros aplicativos del mismo proyecto y no los modifican.
- `supabase/functions/food-cuentas/`: crea cuentas y cambia contraseñas.

## Cuenta dueña
Se activa en `/#activar` con un código de un solo uso. Si se pierde la contraseña, se genera otro código: se guarda su huella SHA-256 (en mayúsculas, sin guiones) en `food_private.codigos` y se vuelve a usar la misma pantalla.
