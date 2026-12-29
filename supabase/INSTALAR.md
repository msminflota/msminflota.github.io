# Conectar la app Flota MSMIN a Supabase

Proyecto: **Check List camionetas** (https://atbsumphjckdhygefuld.supabase.co)

## 1. Crear las tablas (2 min)
Supabase > **SQL Editor** > New query > pega todo `1-base-de-datos.sql` > **Run**.
Crea las tablas `perfiles`, `vehiculos` y `checks`, con permisos:
- Conductor: ve la flota, crea sus checks y ve solo los suyos.
- Administrador: ve y gestiona todo.

## 2. Crear la función de usuarios (3 min)
Supabase > **Edge Functions** > Deploy a new function > **Via Editor**.
- Nombre: `admin-usuarios` (exacto).
- Borra el ejemplo y pega todo `admin-usuarios.ts` > **Deploy**.
Con esta función, los administradores crean, editan, desactivan y cambian la clave de usuarios desde la app.

## 3. Crear el primer administrador (2 min)
1. **Authentication > Users > Add user > Create new user**
   - Email: `admin@flota-msmin.app`
   - Password: la clave que quieras
   - Activa **Auto Confirm User**
2. **SQL Editor** > pega `2-primer-admin.sql` > **Run**.

En la app ingresas con usuario **admin** y esa clave. Los demás usuarios los creas desde la pestaña Usuarios de la app.

## 4. Desactivar el registro público
**Authentication > Sign In / Providers > Email**: desactiva **Allow new users to sign up**.
Así nadie puede crearse una cuenta por su cuenta; solo los administradores desde la app.

## 5. Clave pública de la app
**Project Settings > API Keys**: copia la **publishable key** (o la **anon public**). Esa clave es pública y está hecha para ir en la app.
Nunca compartas la **secret** ni la **service_role**.

## 6. Correos del check list (copia al conductor y alarma de mantención)
La función `avisos-check` la llama la app cada vez que se guarda un check:
- **Copia al conductor**: le llega un resumen y el PDF del check, si su usuario tiene correo (los usuarios sin correo no reciben copia).
- **Alarma a los administradores**: si a la camioneta le faltan **1.000 km o menos** para la mantención, o ya la pasó, les llega un aviso a todos los administradores activos con correo.

Pasos:
1. **Contraseña de aplicación**: en https://myaccount.google.com/apppasswords (cuenta alonso@gmrlabs.cl) crea una llamada `Flota avisos` y copia las 16 letras.
2. Supabase > **Edge Functions** > **Secrets** > agrega tres:
   - `SMTP_USER` = `alonso@gmrlabs.cl`
   - `SMTP_PASS` = las 16 letras (sin espacios)
   - `SMTP_FROM` = `notificaciones@gmrlabs.cl`
3. Supabase > **Edge Functions** > Deploy a new function > **Via Editor**.
   - Nombre: `avisos-check` (exacto).
   - Borra el ejemplo, pega todo `functions/avisos-check/index.ts` > **Deploy**.
4. En la función > **Details** (o Settings): desactiva **Verify JWT** (igual que `admin-usuarios`) y guarda.

Si la función no está o falla, el check se guarda igual; solo no salen los correos.

### 6b. Correos una sola vez (26-12-2026)
Orden obligatorio: **primero** SQL Editor > pega `4-avisos-correo.sql` > Run; **después** re-despliega `avisos-check` (Code > pega el archivo > Deploy updates).
Si se despliega la función sin correr la SQL, no sale ningún correo.

## 7. Firma del administrador de contrato (ADC) en el PDF (29-12-2026)
1. SQL Editor > New query > pega `5-firma-adc.sql` > Run (crea la tabla `ajustes`).
2. En la app, como administrador: pestaña **Usuarios** > recuadro **Firma del administrador de contrato (ADC)** > escribe el nombre, elige la foto de la firma (tinta oscura sobre papel blanco) > **Guardar**.
3. Desde ahí la firma sale sola en el recuadro "V°B° Administrador de contrato" del PDF de todos los check (descarga y correo).
