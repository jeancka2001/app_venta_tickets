import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IonApp, setupIonicReact } from '@ionic/react';

vi.mock('../utils/panelesAdmin', () => ({
  ventasDeLocalidad: vi.fn(),
  renumerarMesas: vi.fn(),
  asignarAsientosCompra: vi.fn(),
  localidadesDelEvento: vi.fn(),
}));
import * as api from '../utils/panelesAdmin';
import { VentasLocalidadPanel } from './VentasLocalidad';
import { agruparAsientos, type AsientoVenta } from '../utils/ventasLocalidad';
import { puedeVerClave } from '../utils/permisosPaginas';

setupIonicReact();

const silla = (id: number, fila: string, mesa: string, n: number, extra: Partial<AsientoVenta> = {}): AsientoVenta => ({
  id, typo: 'mesa', fila, mesa, silla: `${mesa}-s-${n}`, current: null, etiqueta: `Mesa ${mesa} silla ${n}`, ocupado: false, compra: null, ...extra,
});
const DATOS = {
  success: true, tipo: 'mesa', factor: 1, otrosEventos: [],
  asientos: [
    silla(1, 'A', 'A1', 1, { ocupado: true, compra: 9 }), silla(2, 'A', 'A1', 2, { ocupado: true, compra: 9 }),
    silla(3, 'B', 'B1', 1), silla(4, 'B', 'B1', 2), silla(5, 'B', 'B2', 1, { ocupado: true, compra: 8 }),
  ],
  compras: [
    { id: 9, nombre: 'Ana Pérez', cedula: '0911', estado_pago: 'Pagado', asientos: [1, 2] },
    { id: 8, nombre: 'Luis', cedula: '0922', estado_pago: 'Pagado', asientos: [5] },
  ],
};

describe('Ventas y asientos (app de venta)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.ventasDeLocalidad).mockResolvedValue(DATOS);
  });

  it('agrupa por fila y mesa', () => {
    expect(agruparAsientos(DATOS.asientos, 'mesa').map((f) => [f.titulo, f.grupos.map((g) => g.titulo)]))
      .toEqual([['Fila A', ['Mesa A1']], ['Fila B', ['Mesa B1', 'Mesa B2']]]);
  });

  it('vendedores ven el botón por defecto; otros roles no', () => {
    expect(puedeVerClave('evento_ventas_asientos', 'vendedores', null)).toBe(true);
    expect(puedeVerClave('evento_ventas_asientos', 'suscriptores', null)).toBe(false);
  });

  it('cambiar los asientos de una compra: elige libres, no deja tomar los de otra compra y guarda', async () => {
    vi.mocked(api.asignarAsientosCompra).mockResolvedValue({ success: true, movidos: 2, reenviado: true });
    const toast = vi.fn();
    render(<IonApp><VentasLocalidadPanel codigoEvento="EV1" loc={{ id_localidades: 7, localidad: 'VIP' }} toast={toast} onCerrar={() => {}} /></IonApp>);
    expect(await screen.findByText('Ana Pérez')).toBeTruthy();
    expect(screen.getByText('Mesa A1 silla 1, Mesa A1 silla 2')).toBeTruthy();
    fireEvent.click(screen.getAllByText('Cambiar asientos')[0]);
    fireEvent.click(screen.getByText('Quitar todos'));
    expect((screen.getByLabelText('Mesa B2 silla 1') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Mesa B1 silla 1'));
    fireEvent.click(screen.getByLabelText('Mesa B1 silla 2'));
    fireEvent.click(screen.getByText('Guardar y reenviar boletos'));
    await waitFor(() => expect(api.asignarAsientosCompra).toHaveBeenCalledWith('EV1', 7, 9, [3, 4]));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringMatching(/mismo QR/)));
  });

  it('numerar mesas: revisa y muestra los cambios', async () => {
    vi.mocked(api.renumerarMesas).mockResolvedValue({ success: true, revision: true, mesas: 3, renombradas: 2, asientos: 3, compras: 1, otrosEventos: [],
      nombres: [{ de: 'A1', a: 'A1' }, { de: 'B1', a: 'A2' }, { de: 'B2', a: 'A3' }] });
    render(<IonApp><VentasLocalidadPanel codigoEvento="EV1" loc={{ id_localidades: 7, localidad: 'VIP' }} toast={() => {}} onCerrar={() => {}} /></IonApp>);
    fireEvent.click(await screen.findByText('Revisar'));
    await waitFor(() => expect(api.renumerarMesas).toHaveBeenCalledWith('EV1', 7, 'A', 1, false));
    expect(await screen.findByText(/B1 → A2 · B2 → A3/)).toBeTruthy();
  });
});
