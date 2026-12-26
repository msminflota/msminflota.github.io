-- Flota MSMIN · Correos del check list (función avisos-check) · 26-12-2026
-- Pegar en Supabase > SQL Editor > Run. Se puede correr más de una vez sin problema.

-- 1) Cada check manda sus correos (copia y alarma) una sola vez: la función marca la hora del envío.
alter table public.checks add column if not exists avisado timestamptz;

-- 2) La alarma de mantención llega una vez por camioneta y etapa, no en cada check.
--    Guarda qué alarma ya se mandó, como "km_prox_mant-p" (próxima) o "km_prox_mant-v" (vencida).
--    Si el km de la próxima mantención cambia (se hizo la mantención), la alarma vuelve a armarse sola.
alter table public.vehiculos add column if not exists alarma_mant text;

-- 3) Los checks que ya existían se dan por avisados (no se reenvían correos de checks antiguos).
update public.checks set avisado = fecha where avisado is null;
