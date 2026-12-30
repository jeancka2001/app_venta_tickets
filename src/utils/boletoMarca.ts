import { plataformaDe } from './plataformaApp';

/* Boleto digital con la marca de la ticketera (igual que el panel web de Mushuc, utils/BoletoDigital en mushuc-tickets).
   ticket_pdf_link devuelve siempre el boleto de Tickets Ecuador (.../ticket_pdf/<datos>). Para un evento de Mushuc,
   con los MISMOS <datos> se abre el boleto de Mushuc en su pagina (/boleto/<datos>): mismo QR (sale del backend),
   la puerta lo valida igual. Si el enlace no trae datos que se puedan leer, se deja el de Tickets. */

export const SITIO_BOLETO: Record<string, string> = {
  mushuc: 'https://conciertos.mushucticket.com',
};

const intentar = <T,>(fn: () => T): T | undefined => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};

// base64 (normal o "url-safe", con o sin relleno) a texto UTF-8
const desdeBase64 = (b64: string): string => {
  const limpio = b64.replace(/-/g, '+').replace(/_/g, '/');
  const relleno = limpio + '='.repeat((4 - (limpio.length % 4)) % 4);
  const binario = atob(relleno);
  const bytes = Uint8Array.from(binario, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

/* Los <datos> son un JSON en base64 con los datos de la compra (a veces con % de por medio) */
export const datosBoletoValidos = (crudo: string): boolean => {
  const texto = String(crudo || '').trim().replace(/^\/+|\/+$/g, '');
  if (!texto) return false;
  const candidatos = [texto];
  const sinPorcentajes = intentar(() => decodeURIComponent(texto));
  if (sinPorcentajes && sinPorcentajes !== texto) candidatos.push(sinPorcentajes);
  for (const c of candidatos) {
    const json = intentar(() => desdeBase64(c));
    for (const t of [json, json ? intentar(() => decodeURIComponent(json)) : undefined]) {
      const obj = t ? intentar(() => JSON.parse(t)) : undefined;
      if (obj && typeof obj === 'object') return true;
    }
  }
  return false;
};

export const enlaceBoletoMarca = (link: string, plataforma: unknown): string => {
  const sitio = SITIO_BOLETO[plataformaDe(plataforma)];
  const texto = String(link || '');
  if (!sitio) return texto;
  const partes = texto.split('/ticket_pdf/');
  if (partes.length !== 2) return texto;
  const datos = partes[1].split(/[?#]/)[0];
  if (!datosBoletoValidos(datos)) return texto;
  return `${sitio}/boleto/${datos}`;
};
