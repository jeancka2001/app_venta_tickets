import { beforeEach, describe, expect, it, vi } from 'vitest';

const nativo = vi.hoisted(() => ({ getSecureCredentials: vi.fn() }));
vi.mock('@capgo/capacitor-native-biometric', () => ({ NativeBiometric: nativo, AccessControl: { BIOMETRY_ANY: 1 } }));

import { pedirCredencialesBiometricas } from './biometricAuth';

/* Como rechaza el plugin: { code, message } */
const fallo = (code: string, message = '') => Object.assign(new Error(message), { code });

describe('dedo mal leido', () => {
  beforeEach(() => { nativo.getSecureCredentials.mockReset(); });

  it('el plugin cierra el cuadro al primer dedo que no reconoce: se vuelve a abrir (hasta 2 veces)', async () => {
    nativo.getSecureCredentials
      .mockRejectedValueOnce(fallo('4', 'Too many failed attempts'))
      .mockResolvedValue({ username: 'u', password: 'p' });
    await expect(pedirCredencialesBiometricas()).resolves.toEqual({ ok: true, usuario: 'u', contrasena: 'p' });

    nativo.getSecureCredentials.mockReset().mockImplementation(async () => { throw fallo('4', 'Too many failed attempts'); });
    const r = await pedirCredencialesBiometricas();
    expect(r.ok).toBe(false);
    expect(nativo.getSecureCredentials).toHaveBeenCalledTimes(3);
  });

  it('el bloqueo real del sensor (texto de Android) no se reintenta', async () => {
    nativo.getSecureCredentials.mockImplementation(async () => { throw fallo('4', 'Too many attempts. Try again later.'); });
    const r = await pedirCredencialesBiometricas();
    expect(r).toMatchObject({ ok: false, codigo: '4' });
    expect(nativo.getSecureCredentials).toHaveBeenCalledTimes(1);
  });
});
