// Supabase Edge Function: avisos-check
// La llama la app justo después de guardar un check list. Envía dos correos:
//  1. Copia del check (con el PDF adjunto) al conductor que lo hizo, si su cuenta tiene correo.
//  2. Alarma a los administradores activos si a la camioneta le faltan AVISO_KM km o menos para la mantención (o ya se pasó).
// Los correos salen por el SMTP de Gmail de GMR Labs. Secretos (Edge Functions > Secrets):
//   SMTP_USER = alonso@gmrlabs.cl · SMTP_PASS = contraseña de aplicación de Google · SMTP_FROM = notificaciones@gmrlabs.cl
// La función valida la sesión de quien llama (por eso verify_jwt está desactivado, igual que admin-usuarios).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import nodemailer from "npm:nodemailer@6.9.16";

const AVISO_KM = 1000; // igual que en la app (index.html)
const APP = "https://flota.gmrlabs.cl";
const DOMINIO_FALSO = "@flota-msmin.app"; // usuarios sin correo real
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const nf = (n: unknown) => n == null || n === "" || isNaN(Number(n)) ? "—" : Number(n).toLocaleString("es-CL");
const pat = (p: string) => String(p || "").toUpperCase();
const fechaCL = (d: string) => new Date(d).toLocaleString("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const diaCL = (d: string | null) => d ? d.slice(0, 10).split("-").reverse().join("-") : "—";
const correoReal = (e: unknown) => {
  const t = String(e ?? "").trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(t) && !t.endsWith(DOMINIO_FALSO) ? t : "";
};

function claveServicio(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try { const o = JSON.parse(raw); const v = Object.values(o)[0]; if (typeof v === "string") return v; } catch { return raw; }
  }
  throw new Error("Falta la clave de servicio del proyecto.");
}

// Plantilla igual a los correos de cuenta (logos MSMIN y Codelco)
const plantilla = (titulo: string, color: string, cuerpo: string) => `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title></head>
<body style="margin:0;padding:0;background:#f2f4f8;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f4f8;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e2e6ee">
  <tr><td style="padding:20px 24px;border-bottom:4px solid #e8571e">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td align="left" valign="middle"><img src="${APP}/email-logo-msmin.png" alt="MSMIN by SGS" width="150" style="display:block;border:0;height:auto"></td>
      <td align="right" valign="middle"><img src="${APP}/email-logo-codelco.png" alt="Codelco" width="64" style="display:block;border:0;height:auto"></td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:26px 28px 10px">
    <p style="margin:0 0 4px;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#6b7280">Flota MSMIN · Check list diario</p>
    <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:${color}">${esc(titulo)}</h1>
    ${cuerpo}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 22px"><tr>
      <td style="border-radius:8px;background:#1f3f95"><a href="${APP}" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px">Abrir la app</a></td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:14px 28px;background:#f7f8fb;border-top:1px solid #e2e6ee;font-size:12px;color:#6b7280">Correo automático de la app Flota MSMIN. No respondas a este mensaje.</td></tr>
</table></td></tr></table></body></html>`;

const tabla = (filas: [string, string][]) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border-collapse:collapse;font-size:14px">
${filas.map(([l, v]) => `<tr><td style="padding:7px 10px;border:1px solid #e2e6ee;background:#f7f8fb;color:#6b7280;width:42%">${esc(l)}</td><td style="padding:7px 10px;border:1px solid #e2e6ee;font-weight:bold">${v}</td></tr>`).join("\n")}
</table>`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, claveServicio(), { auth: { persistSession: false, autoRefreshToken: false } });

    // Quién llama
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: quien } = jwt ? await admin.auth.getUser(jwt) : { data: null };
    if (!quien?.user) return resp({ error: "Tu sesión expiró. Vuelve a ingresar." }, 401);

    const b = await req.json();
    const { data: ch } = await admin.from("checks").select("id,fecha,patente,usuario_id,conductor,sap,km,km_mant,combustible,fatiga_alerta,extintor_vence,rev_tec_vence,permiso_vence,obs").eq("id", String(b.id ?? "")).maybeSingle();
    if (!ch) return resp({ error: "No encontré ese check." }, 404);
    if (ch.usuario_id !== quien.user.id) return resp({ error: "Ese check no es tuyo." }, 403);
    const { data: perfil } = await admin.from("perfiles").select("email,activo").eq("id", ch.usuario_id).maybeSingle();
    if (!perfil?.activo) return resp({ error: "Tu usuario está desactivado." }, 403);
    // Solo checks recientes (evita reenvíos de checks antiguos)
    if (Date.now() - new Date(ch.fecha).getTime() > 7 * 86400000) return resp({ copia: "antiguo", alarma: false });

    const user = Deno.env.get("SMTP_USER"), pass = Deno.env.get("SMTP_PASS");
    if (!user || !pass) return resp({ error: "Faltan los secretos SMTP_USER y SMTP_PASS de la función." }, 500);
    const from = `Flota MSMIN <${Deno.env.get("SMTP_FROM") || user}>`;
    const smtp = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });

    // Una sola vez por check: se reclama el envío de forma atómica (columna checks.avisado, ver 4-avisos-correo.sql)
    const { data: reclamo, error: eRec } = await admin.from("checks").update({ avisado: new Date().toISOString() }).eq("id", ch.id).is("avisado", null).select("id");
    if (eRec) throw eRec;
    if (!reclamo?.length) return resp({ copia: "ya_enviado", alarma: false });

    const { data: v } = await admin.from("vehiculos").select("patente,interno,marca,modelo,faena,km_actual,km_prox_mant,alarma_mant").eq("patente", ch.patente).maybeSingle();
    const km = Math.max(Number(v?.km_actual) || 0, Number(ch.km) || 0);
    const prox = Number(v?.km_prox_mant) > 0 ? Number(v!.km_prox_mant) : Number(ch.km_mant) > 0 ? Number(ch.km_mant) : null;
    const rest = prox == null ? null : prox - km;
    const camioneta = `${pat(ch.patente)}${v?.interno ? " · N° " + v.interno : ""}`;
    const fallas: string[] = Array.isArray(b.fallas) ? b.fallas.map(String).slice(0, 40) : [];
    const res: Record<string, unknown> = { copia: "sin_correo", alarma: false };

    // 1. Copia al conductor
    const para = correoReal(perfil?.email) || correoReal(quien.user.email);
    if (para) try {
      const pdf = typeof b.pdf === "string" && b.pdf.length < 6_000_000 ? b.pdf.replace(/^data:[^,]*,/, "") : "";
      const cuerpo = `<p style="margin:0 0 14px;font-size:15px;line-height:1.55">Hola ${esc(ch.conductor)}, este es el respaldo de tu check list.${pdf ? " Va adjunto en PDF." : ""}</p>
${tabla([
  ["Camioneta", esc(camioneta)], ["Fecha", esc(fechaCL(ch.fecha))], ["KM actual", nf(ch.km) + " km"],
  ["KM próxima mantención", prox ? nf(prox) + " km" : "—"], ["Combustible", ch.combustible != null ? ch.combustible + " %" : "—"],
  ["Vence revisión técnica", diaCL(ch.rev_tec_vence)], ["Vence permiso circulación", diaCL(ch.permiso_vence)], ["Vence extintor", diaCL(ch.extintor_vence)],
])}
<p style="margin:0 0 10px;font-size:14px;line-height:1.5;color:${fallas.length ? "#b42318" : "#1e7b3a"}"><b>${fallas.length ? `${fallas.length} ítem(s) con problema:` : "Todos los ítems en Bueno o N/A."}</b>${fallas.length ? " " + esc(fallas.join(", ")) : ""}</p>
${ch.fatiga_alerta ? `<p style="margin:0 0 10px;font-size:14px;color:#b42318"><b>Atención:</b> marcaste una respuesta de riesgo en la encuesta de fatiga.</p>` : ""}
${ch.obs ? `<p style="margin:0 0 10px;font-size:14px;line-height:1.5"><b>Observaciones:</b> ${esc(ch.obs)}</p>` : ""}`;
      await smtp.sendMail({
        from, to: para, subject: `Copia de tu check list · ${pat(ch.patente)} · ${fechaCL(ch.fecha).slice(0, 10)}`,
        html: plantilla("Copia de tu check list", "#1f3f95", cuerpo),
        attachments: pdf ? [{ filename: `check-${pat(ch.patente)}-${fechaCL(ch.fecha).slice(0, 10)}.pdf`, content: pdf, encoding: "base64" }] : [],
      });
      res.copia = "enviada";
    } catch (e) { res.copia = "error"; res.errorCopia = String((e as Error).message ?? e); console.error("copia", e);
      await admin.from("checks").update({ avisado: null }).eq("id", ch.id); // que un reintento pueda mandarla (la alarma tiene su propio candado)
    }

    // 2. Alarma de mantención a los administradores
    if (rest != null && rest <= AVISO_KM) {
      const { data: admins } = await admin.from("perfiles").select("id,email").eq("rol", "admin").eq("activo", true);
      const correos = new Set<string>();
      for (const a of admins ?? []) {
        let e = correoReal(a.email);
        if (!e) { const { data: u } = await admin.auth.admin.getUserById(a.id); e = correoReal(u?.user?.email); }
        if (e) correos.add(e);
      }
      // Una vez por camioneta y etapa (próxima / vencida) para el mismo km de mantención
      const vencida = rest < 0;
      const clave = `${prox}-${vencida ? "v" : "p"}`;
      let reclamada = false;
      if (correos.size && v && v.alarma_mant !== clave) {
        const { data: r } = await admin.from("vehiculos").update({ alarma_mant: clave }).eq("patente", v.patente)
          .or(`alarma_mant.is.null,alarma_mant.neq.${clave}`).select("patente");
        reclamada = !!r?.length;
      }
      if (!reclamada) res.alarma = correos.size ? "ya_avisada" : "sin_admins";
      else try {
        const estado = vencida ? `Pasada por ${nf(-rest)} km` : `Faltan ${nf(rest)} km`;
        const cuerpo = `<p style="margin:0 0 14px;font-size:15px;line-height:1.55">${vencida ? "Esta camioneta ya pasó el kilometraje de su mantención." : `A esta camioneta le quedan ${nf(rest)} km o menos para su mantención.`} El dato viene del check list que acaba de hacer ${esc(ch.conductor)}.</p>
${tabla([
  ["Camioneta", esc(camioneta)], ["Vehículo", esc([v?.marca, v?.modelo].filter(Boolean).join(" ") || "—")], ["Faena / área", esc(v?.faena || "—")],
  ["Mantención", `<span style="color:${vencida ? "#b42318" : "#b54708"}">${estado}</span>`],
  ["KM actual", nf(km) + " km"], ["KM próxima mantención", nf(prox) + " km"],
  ["Check list", esc(`${fechaCL(ch.fecha)} · ${ch.conductor}`)],
])}`;
        await smtp.sendMail({
          from, to: [...correos], subject: `${vencida ? "Mantención vencida" : "Mantención próxima"} · ${pat(ch.patente)} · ${estado}`,
          html: plantilla(vencida ? "Alarma: mantención vencida" : "Alarma: mantención próxima", vencida ? "#b42318" : "#b54708", cuerpo),
        });
        res.alarma = true;
      } catch (e) {
        res.errorAlarma = String((e as Error).message ?? e); console.error("alarma", e);
        // No salió: se deja como estaba para que el próximo check lo intente de nuevo
        await admin.from("vehiculos").update({ alarma_mant: v!.alarma_mant ?? null }).eq("patente", v!.patente).eq("alarma_mant", clave);
      }
    }
    return resp(res);
  } catch (e) {
    return resp({ error: String((e as Error).message ?? e) }, 500);
  }
});
