import { useSyncExternalStore } from 'react';
import logoTickets from '../images/MARCA_TICKETS.png';
import logoMushuc from '../images/MARCA_MUSHUC.png';
import { EVENTO_SESION_STAFF, STAFF_PLATAFORMA_KEY } from './sesionStaffMarca';
import { plataformaDe } from './plataformaApp';

/* Marca de la app segun la ticketera del usuario que entro:
   - Tickets Ecuador (la principal): logo T-ickets y barras azules, como siempre.
   - Mushuc Ticket: su logo para fondo oscuro y barras negras, la paleta de su pagina (clase marca-mushuc en <body>,
     ver theme/marca.css).
   La pantalla de login no cambia: ahi todavia no se sabe quien va a entrar. */

export interface MarcaApp {
  clave: string;
  nombre: string;
  logo: string;
}

const MARCAS: Record<string, MarcaApp> = {
  tickets: { clave: 'tickets', nombre: 'T-ickets', logo: logoTickets },
  mushuc: { clave: 'mushuc', nombre: 'Mushuc Ticket', logo: logoMushuc },
};

export const marcaDe = (plataforma: unknown): MarcaApp => MARCAS[plataformaDe(plataforma)] ?? MARCAS.tickets;

const leerPlataforma = (): string => {
  try {
    return localStorage.getItem(STAFF_PLATAFORMA_KEY) ?? '';
  } catch {
    return '';
  }
};

export const marcaActual = (): MarcaApp => marcaDe(leerPlataforma());

const suscribir = (aviso: () => void): (() => void) => {
  window.addEventListener(EVENTO_SESION_STAFF, aviso);
  window.addEventListener('storage', aviso);
  return () => {
    window.removeEventListener(EVENTO_SESION_STAFF, aviso);
    window.removeEventListener('storage', aviso);
  };
};

/* Para componentes: se vuelve a pintar cuando entra o sale alguien */
export const useMarca = (): MarcaApp => marcaDe(useSyncExternalStore(suscribir, leerPlataforma));

const CLASES_MARCA = Object.keys(MARCAS).map((clave) => `marca-${clave}`);

export const aplicarMarcaDocumento = (): void => {
  const clase = `marca-${marcaActual().clave}`;
  document.body.classList.remove(...CLASES_MARCA.filter((c) => c !== clase));
  document.body.classList.add(clase);
};

let instalada = false;
export const instalarMarcaDocumento = (): void => {
  aplicarMarcaDocumento();
  if (instalada) return;
  suscribir(aplicarMarcaDocumento);
  instalada = true;
};
