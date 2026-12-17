import axios, { AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _limpiarCacheEventos, agregarCabecerasPlataforma, eventoDeMiTicketera, plataformaDe, plataformaStaff } from './plataformaApp';

/* JWT de prueba (sin firma real: la app solo lee el payload) */
const jwt = (payload: object) => `x.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.y`;
const sesion = (payload: object | null) => {
  if (payload) localStorage.setItem('staffToken', jwt({ exp: Math.floor(Date.now() / 1000) + 3600, ...payload }));
  else localStorage.removeItem('staffToken');
};
const llamada = (url: string) => agregarCabecerasPlataforma({ url, headers: new AxiosHeaders() } as InternalAxiosRequestConfig);

describe('ticketera del usuario en la app de venta', () => {
  beforeEach(() => { localStorage.clear(); _limpiarCacheEventos(); });
  afterEach(() => vi.restoreAllMocks());

  it('la plataforma sale del JWT; vacia o desconocida = tickets', () => {
    expect(plataformaDe('mushuc')).toBe('mushuc');
    expect(plataformaDe(' MUSHUC ')).toBe('mushuc');
    expect(plataformaDe(undefined)).toBe('tickets');
    expect(plataformaDe('otra')).toBe('tickets');
    sesion({ id: 3, perfil: 'vendedores', plataforma: 'mushuc' });
    expect(plataformaStaff()).toBe('mushuc');
    sesion({ id: 4, perfil: 'admin' }); // JWT viejo sin el campo
    expect(plataformaStaff()).toBe('tickets');
    sesion(null);
    expect(plataformaStaff()).toBeNull();
  });

  it('las llamadas a ms_login llevan x-origen y la ticketera del usuario; las demas no se tocan', () => {
    sesion({ id: 3, perfil: 'vendedores', plataforma: 'mushuc' });
    const ms = llamada('https://api.t-ickets.com/ms_login/api/v1/listarRegistros');
    expect(ms.headers.get('x-origen')).toBe('app-venta');
    expect(ms.headers.get('x-plataforma')).toBe('mushuc');
    const otra = llamada('https://api.t-ickets.com/mikroti/Boleteria/BoletoScan/1');
    expect(otra.headers.get('x-plataforma')).toBeUndefined();
    expect(otra.headers.get('x-origen')).toBeUndefined();
  });

  it('antes de iniciar sesion (login) solo va x-origen', () => {
    const login = llamada('https://api.t-ickets.com/ms_login/api/v1/auth_admin');
    expect(login.headers.get('x-origen')).toBe('app-venta');
    expect(login.headers.get('x-plataforma')).toBeUndefined();
  });

  it('canje: entrada de la otra ticketera (403 del guardia) se bloquea; cualquier otra falla no frena la puerta', async () => {
    sesion({ id: 3, perfil: 'vendedores', plataforma: 'mushuc' });
    const get = vi.spyOn(axios, 'get');
    const error = (status: number, message = '') => Object.assign(new axios.AxiosError('x'), { response: { status, data: { message } } });
    get.mockRejectedValueOnce(error(403, 'Ese evento pertenece a otra ticketera'));
    expect(await eventoDeMiTicketera('TK1')).toBe(false);
    expect(await eventoDeMiTicketera('tk1')).toBe(false); // de la memoria, sin otra llamada
    get.mockResolvedValueOnce({ data: { success: true } });
    expect(await eventoDeMiTicketera('MU1')).toBe(true);
    get.mockRejectedValueOnce(error(500));
    expect(await eventoDeMiTicketera('OTRO')).toBe(true);
    get.mockRejectedValueOnce(new Error('sin red'));
    expect(await eventoDeMiTicketera('OTRO2')).toBe(true);
    expect(get).toHaveBeenCalledTimes(4);
    expect(String(get.mock.calls[0][0])).toBe('https://api.t-ickets.com/ms_login/evento_por_codigo/TK1');
    expect(await eventoDeMiTicketera('')).toBe(true);
  });
});
