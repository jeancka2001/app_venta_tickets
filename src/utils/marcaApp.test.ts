import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aplicarMarcaDocumento, instalarMarcaDocumento, marcaActual, marcaDe } from './marcaApp';
import { loginStaff, logoutStaff } from './staffAuth';

const jwt = (payload: object) => `x.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.y`;
const entrar = async (payload: object) => {
  vi.spyOn(axios, 'post').mockResolvedValueOnce({
    data: { success: true, token: jwt({ exp: Math.floor(Date.now() / 1000) + 3600, ...payload }) },
  });
  const r = await loginStaff('u', 'p');
  expect(r.success).toBe(true);
};
const esperarAviso = () => new Promise((r) => setTimeout(r, 5));

describe('marca de la app segun la ticketera del usuario', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
  });
  afterEach(() => vi.restoreAllMocks());

  it('Mushuc tiene su propio logo; vacio o desconocido = T-ickets', () => {
    expect(marcaDe('mushuc').nombre).toBe('Mushuc Ticket');
    expect(marcaDe('tickets').nombre).toBe('T-ickets');
    expect(marcaDe(undefined).clave).toBe('tickets');
    expect(marcaDe('otra').clave).toBe('tickets');
    expect(marcaDe('mushuc').logo).not.toBe(marcaDe('tickets').logo);
    expect(marcaActual().clave).toBe('tickets'); // nadie ha entrado
  });

  it('al entrar un usuario de Mushuc la app toma su marca; al entrar uno de Tickets vuelve la de siempre', async () => {
    instalarMarcaDocumento();
    await entrar({ id: 7, perfil: 'vendedores', plataforma: 'mushuc' });
    await esperarAviso();
    expect(marcaActual().clave).toBe('mushuc');
    expect(document.body.classList.contains('marca-mushuc')).toBe(true);

    await entrar({ id: 8, perfil: 'admin' }); // JWT sin plataforma = tickets
    await esperarAviso();
    expect(marcaActual().clave).toBe('tickets');
    expect(document.body.classList.contains('marca-mushuc')).toBe(false);
    expect(document.body.classList.contains('marca-tickets')).toBe(true);
  });

  it('si la sesion vence se queda la marca (pantalla de bloqueo); al cerrar sesion a proposito se quita', async () => {
    await entrar({ id: 7, perfil: 'vendedores', plataforma: 'mushuc' });
    logoutStaff(); // vencio
    aplicarMarcaDocumento();
    expect(marcaActual().clave).toBe('mushuc');
    expect(document.body.classList.contains('marca-mushuc')).toBe(true);

    logoutStaff({ renovable: false }); // cerro sesion
    aplicarMarcaDocumento();
    expect(marcaActual().clave).toBe('tickets');
    expect(document.body.classList.contains('marca-mushuc')).toBe(false);
  });
});
