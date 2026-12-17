import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* Estado de la app (al frente / segundo plano) controlado por la prueba */
let avisarEstadoApp: ((e: { isActive: boolean }) => void) | null = null;
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: (_evento: string, fn: (e: { isActive: boolean }) => void) => {
      avisarEstadoApp = fn;
      return Promise.resolve({ remove: () => { avisarEstadoApp = null; } });
    },
  },
}));

const nativo = vi.hoisted(() => ({ getSecureCredentials: vi.fn() }));
vi.mock('@capgo/capacitor-native-biometric', () => ({ NativeBiometric: nativo, AccessControl: { BIOMETRY_ANY: 1 } }));

const login = vi.hoisted(() => vi.fn());
vi.mock('../utils/staffAuth', () => ({
  loginStaff: login,
  obtenerStaffData: () => ({ id: 1, perfil: 'vendedores' }),
  puedeVender: () => true,
}));
vi.mock('../utils/bloqueoSesion', () => ({ cerrarSesionLocal: vi.fn() }));
vi.mock('./LogoMarca', () => ({ default: () => null }));

const bloqueo = vi.hoisted(() => ({ locked: true, unlock: vi.fn() }));
vi.mock('../context/AppLockContext', () => ({
  useAppLock: () => ({ locked: bloqueo.locked, renovando: false, unlock: bloqueo.unlock, sesionExpirada: false, confirmarExpiracion: vi.fn() }),
}));

import { setupIonicReact } from '@ionic/react';
import LockScreen from './LockScreen';

setupIonicReact();

const fallo = (code: string, message = '') => Object.assign(new Error(message), { code, message });
const visibilidad = (estado: 'visible' | 'hidden') =>
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
const pantalla = () => render(<MemoryRouter><LockScreen /></MemoryRouter>);
const esperar = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe('huella en la pantalla de bloqueo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    visibilidad('visible');
    bloqueo.locked = true;
    nativo.getSecureCredentials.mockReset();
    login.mockReset().mockResolvedValue({ success: true, data: { perfil: 'vendedores' } });
    bloqueo.unlock.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('con la app al frente pide la huella sola y entra', async () => {
    nativo.getSecureCredentials.mockResolvedValue({ username: 'u', password: 'p' });
    pantalla();
    await esperar(500);
    expect(nativo.getSecureCredentials).toHaveBeenCalledTimes(1);
    expect(bloqueo.unlock).toHaveBeenCalled();
  });

  it('bloqueada en segundo plano: no pide la huella ahi, la pide al volver a la app (antes habia que tocar el boton)', async () => {
    nativo.getSecureCredentials.mockResolvedValue({ username: 'u', password: 'p' });
    visibilidad('hidden');
    pantalla();
    await act(async () => { avisarEstadoApp?.({ isActive: false }); });
    await esperar(1000);
    expect(nativo.getSecureCredentials).not.toHaveBeenCalled();

    visibilidad('visible');
    await act(async () => { avisarEstadoApp?.({ isActive: true }); });
    await esperar(500);
    expect(nativo.getSecureCredentials).toHaveBeenCalledTimes(1);
    expect(bloqueo.unlock).toHaveBeenCalled();
  });

  it('si el sistema cancela el cuadro (sensor ocupado) lo vuelve a abrir una vez', async () => {
    nativo.getSecureCredentials
      .mockRejectedValueOnce(fallo('15', 'Fingerprint operation canceled'))
      .mockResolvedValue({ username: 'u', password: 'p' });
    pantalla();
    await esperar(500);
    await esperar(800);
    expect(nativo.getSecureCredentials).toHaveBeenCalledTimes(2);
    expect(bloqueo.unlock).toHaveBeenCalled();
  });

  it('si el usuario lo cierra a proposito no se vuelve a abrir solo, ni al cerrarse el cuadro', async () => {
    nativo.getSecureCredentials.mockRejectedValue(fallo('16', 'Cancel'));
    pantalla();
    await esperar(500);
    await act(async () => { avisarEstadoApp?.({ isActive: true }); });
    await esperar(2000);
    expect(nativo.getSecureCredentials).toHaveBeenCalledTimes(1);
    expect(bloqueo.unlock).not.toHaveBeenCalled();
  });
});
