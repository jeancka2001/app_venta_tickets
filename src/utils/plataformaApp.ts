import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import { obtenerStaffData, staffAuthHeaders } from './staffAuth';

/* Una sola app de venta para las dos ticketeras que comparten el backend (MS-LOGIN-BOLETERIA):
   - Tickets Ecuador ("tickets", la principal) y Mushuc Ticket ("mushuc").
   - La plataforma de cada usuario viaja en su JWT (columna admin.plataforma; JWT viejo o sin el campo = tickets).

   Todas las llamadas a ms_login llevan:
   - x-origen: app-venta  -> el login deja entrar a usuarios de Mushuc (en la web solo entran por su panel).
   - x-plataforma: <la del usuario>  -> el backend (function/guardiaPlataforma.js) corta lo de la otra ticketera.
     Hace falta sobre todo en las llamadas que usan el token de servicio (registros, reporte, detalle de compra,
     venta...): sin la cabecera el backend no sabe de que ticketera es el vendedor y devolvia todo mezclado. */

export const PLATAFORMA_PRINCIPAL = 'tickets';
const PLATAFORMAS = ['tickets', 'mushuc'];
const URL_MS_LOGIN = 'https://api.t-ickets.com/ms_login';

export const plataformaDe = (valor: unknown): string => {
  const p = String(valor ?? '').trim().toLowerCase();
  return PLATAFORMAS.includes(p) ? p : PLATAFORMA_PRINCIPAL;
};

/* Plataforma del usuario con sesion (null = sin sesion) */
export const plataformaStaff = (): string | null => {
  const staff = obtenerStaffData();
  return staff ? plataformaDe(staff.plataforma) : null;
};

export const esLlamadaMsLogin = (url?: string): boolean => !!url && url.startsWith(URL_MS_LOGIN);

export const agregarCabecerasPlataforma = (config: InternalAxiosRequestConfig): InternalAxiosRequestConfig => {
  if (!esLlamadaMsLogin(config.url)) return config;
  config.headers.set('x-origen', 'app-venta');
  const plataforma = plataformaStaff();
  if (plataforma) config.headers.set('x-plataforma', plataforma);
  return config;
};

let instalado = false;
export const instalarCabecerasPlataforma = (instancia: AxiosInstance = axios): void => {
  if (instalado && instancia === axios) return;
  instancia.interceptors.request.use(agregarCabecerasPlataforma);
  if (instancia === axios) instalado = true;
};

/* ---------- Canje en puerta: la entrada debe ser de un evento de la ticketera del usuario ----------
   El canje va por flasapi (mikroti), que no sabe de ticketeras. Se pregunta a ms_login por el evento de la entrada:
   el guardia responde 403 si es de la otra ticketera. Ante cualquier otra respuesta (o sin conexion) no se bloquea,
   para no frenar la puerta. Se guarda por evento (en la puerta casi todas las entradas son del mismo). */
const cacheEventos = new Map<string, boolean>();

export const eventoDeMiTicketera = async (codigoEvento?: string | null): Promise<boolean> => {
  const codigo = String(codigoEvento ?? '').trim();
  const plataforma = plataformaStaff();
  if (!codigo || !plataforma) return true;
  const clave = `${plataforma}:${codigo.toUpperCase()}`;
  const guardado = cacheEventos.get(clave);
  if (guardado !== undefined) return guardado;
  try {
    await axios.get(`${URL_MS_LOGIN}/evento_por_codigo/${encodeURIComponent(codigo)}`, { headers: staffAuthHeaders() });
    cacheEventos.set(clave, true);
    return true;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 403
      && /otra ticketera/i.test(String((err.response.data as { message?: string } | undefined)?.message ?? ''))) {
      cacheEventos.set(clave, false);
      return false;
    }
    return true;
  }
};

export const _limpiarCacheEventos = (): void => cacheEventos.clear();
