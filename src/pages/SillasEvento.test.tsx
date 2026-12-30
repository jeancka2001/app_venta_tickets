import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IonApp, setupIonicReact } from '@ionic/react';

vi.mock('../utils/panelesAdmin', () => ({
  disenoRevisar: vi.fn(), disenoAplicar: vi.fn(), localidadNueva: vi.fn(), opcionCompraGuardar: vi.fn(), localidadesDelEvento: vi.fn(),
}));
import { EditarAsientos, type LocalidadEvento } from './AdminLocalidadesEditor';
import { puedeVerClave } from '../utils/permisosPaginas';

setupIonicReact();

const LOC: LocalidadEvento = {
  id_localidades: 8, localidad: 'PALCO', precio_normal: '10', tipo: 'fila', asientos: 4, ocupados: 1,
  diseno: { tipo: 'fila', filas: [{ fila: 'A', sillas: 2, ocupados: 1 }, { fila: 'B', sillas: 2, ocupados: 0 }] } as LocalidadEvento['diseno'],
};
const abrir = (soloSillas: boolean) => render(
  <IonApp><EditarAsientos codigoEvento="EV1" loc={LOC} soloSillas={soloSillas} toast={() => {}} onCerrar={() => {}} onCambio={() => {}} /></IonApp>,
);
// (Ionic no aplica "disabled" a ion-select en jsdom: aqui se revisa el titulo y el aviso; el backend rechaza igual el cambio)

describe('Agregar o quitar sillas (permiso evento_sillas)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('solo sillas: titulo y aviso de que el tipo y los boletos por precio no se cambian', () => {
    abrir(true);
    expect(screen.getByText(/Agregar o quitar sillas · PALCO/)).toBeTruthy();
    expect(screen.getByText(/Puedes agregar o quitar sillas, mesas o filas libres/)).toBeTruthy();
  });

  it('editor completo: como siempre', () => {
    abrir(false);
    expect(screen.getByText(/Editar asientos · PALCO/)).toBeTruthy();
    expect(screen.queryByText(/Puedes agregar o quitar sillas/)).toBeNull();
  });

  it('por defecto solo admin y super_admin tienen la pagina; a otros se les da en Permisos de paginas', () => {
    expect(puedeVerClave('evento_sillas', 'admin', null)).toBe(true);
    expect(puedeVerClave('evento_sillas', 'vendedores', null)).toBe(false);
    expect(puedeVerClave('evento_sillas', 'vendedores', ['evento_sillas'])).toBe(true);
  });
});
