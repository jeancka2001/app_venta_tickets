/* Ventas y asientos de una localidad: tipos y como se agrupan los asientos en el selector (ver pages/VentasLocalidad.tsx) */

export interface AsientoVenta {
  id: number; typo: string; fila: string | null; mesa: string | null; silla: string | null; current: number | null;
  etiqueta: string; ocupado: boolean; compra: number | null;
}
export interface CompraVenta { id: number; nombre: string; cedula: string; estado_pago: string; asientos: number[] }
export interface DatosVentas { tipo: string; factor: number; asientos: AsientoVenta[]; compras: CompraVenta[]; otrosEventos?: string[] }

export const numeroDe = (a: AsientoVenta) => {
  const m = String(a.silla ?? '').match(/(\d+)\s*$/);
  return m ? m[1] : String(a.current ?? '');
};
export const mostrarMesa = (m: unknown) => String(m ?? '').split('__')[0];
const orden = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });

// Asientos como en el mapa: filas -> mesas (o la fila entera) -> sillas en orden
export function agruparAsientos(asientos: AsientoVenta[], tipo: string) {
  const porNumero = (a: AsientoVenta, b: AsientoVenta) => Number(numeroDe(a)) - Number(numeroDe(b));
  if (tipo === 'correlativo') return [{ titulo: '', grupos: [{ titulo: '', asientos: [...asientos].sort(porNumero) }] }];
  const filas = new Map<string, Map<string, AsientoVenta[]>>();
  for (const a of asientos) {
    const f = String(a.fila ?? '');
    if (!filas.has(f)) filas.set(f, new Map());
    const g = tipo === 'mesa' ? String(a.mesa ?? '') : '';
    const mapa = filas.get(f)!;
    if (!mapa.has(g)) mapa.set(g, []);
    mapa.get(g)!.push(a);
  }
  return [...filas.keys()].sort(orden).map((f) => ({
    titulo: `Fila ${f}`,
    grupos: [...filas.get(f)!.keys()].sort(orden).map((g) => ({ titulo: g ? `Mesa ${mostrarMesa(g)}` : '', asientos: filas.get(f)!.get(g)!.sort(porNumero) })),
  }));
}
