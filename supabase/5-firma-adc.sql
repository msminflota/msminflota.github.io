-- Flota MSMIN · Firma del administrador de contrato (ADC) en el PDF del check · 29-12-2026
-- Pegar en Supabase > SQL Editor > New query > Run. Se puede correr más de una vez sin problema.
-- Crea una tabla chica de ajustes de la app. Ahí queda la firma del ADC (imagen) y su nombre.
-- La leen todos los usuarios activos (para ponerla en el PDF de su check); solo un administrador la cambia.

create table if not exists public.ajustes (
  clave text primary key,
  valor jsonb not null default '{}',
  actualizado timestamptz not null default now(),
  actualizado_por uuid default auth.uid() references public.perfiles(id) on delete set null
);

alter table public.ajustes enable row level security;

drop policy if exists ajustes_leer on public.ajustes;
create policy ajustes_leer on public.ajustes for select to authenticated using (public.es_activo());
drop policy if exists ajustes_admin on public.ajustes;
create policy ajustes_admin on public.ajustes for all to authenticated using (public.es_admin()) with check (public.es_admin());

grant select, insert, update, delete on public.ajustes to authenticated;
revoke all on public.ajustes from anon;

-- La fecha y quién la cambió las pone la base (no la app), en cada cambio
create or replace function public.ajustes_marca() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.actualizado := now();
  new.actualizado_por := auth.uid();
  return new;
end $$;
drop trigger if exists trg_ajustes_marca on public.ajustes;
create trigger trg_ajustes_marca before insert or update on public.ajustes for each row execute function public.ajustes_marca();
revoke execute on function public.ajustes_marca() from anon, public, authenticated;

-- La firma solo puede ser una imagen PNG guardada dentro de la base (no un enlace externo) y de tamaño razonable
alter table public.ajustes drop constraint if exists ajustes_firma_adc_valida;
alter table public.ajustes add constraint ajustes_firma_adc_valida check (
  clave <> 'firma_adc' or ((valor->>'img') like 'data:image/png;base64,%' and length(valor->>'img') < 400000)
);
