import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonInput, IonPage, IonSearchbar, IonSpinner, IonTitle, IonToast, IonToolbar,
  useIonAlert,
} from '@ionic/react';
import { chevronBackOutline } from 'ionicons/icons';
import { useNavigate, useParams } from 'react-router-dom';
import { asignarAsientosCompra, localidadesDelEvento, renumerarMesas, ventasDeLocalidad, type Resp } from '../utils/panelesAdmin';
import { agruparAsientos, mostrarMesa, numeroDe, type AsientoVenta, type CompraVenta, type DatosVentas } from '../utils/ventasLocalidad';
import './Paneles.css';

/* Ventas y asientos de una localidad (igual que la web: Evento > Localidades y asientos > Ventas y asientos):
   - Compras con sus boletos y asientos; "Cambiar asientos" para elegir otras sillas.
   - Localidades de mesas: numerar las mesas seguidas (A1..A10 en la fila A, A11..A20 en la fila B...).
   El boleto conserva su QR (es del asiento vendido, que solo cambia de lugar) y, al guardar, el correo de las compras
   pagadas se reenvía solo con los asientos nuevos. Lo usan el admin (pestaña del evento) y los vendedores (desde Vender). */

const colorSilla = (estado: 'elegido' | 'ocupado' | 'libre') =>
  estado === 'elegido' ? { background: '#2d358c', color: '#fff' }
    : estado === 'ocupado' ? { background: '#c0392b', color: '#fff', opacity: 0.5 }
      : { background: '#2e9d5b', color: '#fff' };

const SelectorAsientos: React.FC<{
  datos: DatosVentas; compra: CompraVenta; guardando: boolean; onGuardar: (ids: number[]) => void; onCancelar: () => void;
}> = ({ datos, compra, guardando, onGuardar, onCancelar }) => {
  const [elegidos, setElegidos] = useState<Set<number>>(() => new Set(compra.asientos));
  const necesarios = compra.asientos.length;
  const grupos = useMemo(() => agruparAsientos(datos.asientos, datos.tipo), [datos]);
  const deLaCompra = useMemo(() => new Set(compra.asientos), [compra]);
  const alternar = (a: AsientoVenta) => setElegidos((prev) => {
    const n = new Set(prev);
    if (n.has(a.id)) n.delete(a.id);
    else if (n.size < necesarios) n.add(a.id);
    return n;
  });
  const factor = Number(datos.factor) || 1;
  return (
    <div className="pn-card">
      <div className="pn-titulo">Compra {compra.id} · {compra.nombre || compra.cedula}</div>
      <p className="pn-sub">
        Elegidos {elegidos.size} de {necesarios}. Toca los asientos para esta compra (azul = elegido, verde = libre, rojo = de otra compra).
        {factor > 1 ? ` Es x${factor}: elige de ${factor} en ${factor} en la misma ${datos.tipo === 'mesa' ? 'mesa' : 'fila'}.` : ''}
      </p>
      <div style={{ maxHeight: 380, overflow: 'auto', marginTop: 8 }}>
        {grupos.map((f, i) => (
          <div key={i} style={{ marginBottom: 8 }}>
            {f.titulo && <div className="pn-sub-titulo">{f.titulo}</div>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {f.grupos.map((g, j) => (
                <div key={j}>
                  {g.titulo && <div className="pn-lbl">{g.titulo}</div>}
                  <div style={{ display: 'flex', flexWrap: 'wrap', maxWidth: datos.tipo === 'mesa' ? 200 : undefined }}>
                    {g.asientos.map((a) => {
                      const estado = elegidos.has(a.id) ? 'elegido' : (a.ocupado && !deLaCompra.has(a.id)) ? 'ocupado' : 'libre';
                      return (
                        <button key={a.id} type="button" title={a.etiqueta} aria-label={a.etiqueta} disabled={estado === 'ocupado'}
                          onClick={() => alternar(a)}
                          style={{ minWidth: 34, minHeight: 34, margin: 2, borderRadius: 8, border: 'none', fontSize: 12, fontWeight: 600, ...colorSilla(estado) }}>
                          {numeroDe(a)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="pn-botones">
        <IonButton size="small" fill="outline" onClick={() => setElegidos(new Set())}>Quitar todos</IonButton>
        <IonButton size="small" fill="outline" color="medium" disabled={guardando} onClick={onCancelar}>Cancelar</IonButton>
        <IonButton size="small" className="pn-boton-p" disabled={guardando || elegidos.size !== necesarios} onClick={() => onGuardar([...elegidos])}>
          {guardando ? 'Guardando…' : 'Guardar y reenviar boletos'}
        </IonButton>
      </div>
    </div>
  );
};

export const VentasLocalidadPanel: React.FC<{
  codigoEvento: string; loc: { id_localidades: number; localidad: string }; toast: (texto: string, ok?: boolean) => void; onCerrar: () => void;
}> = ({ codigoEvento, loc, toast, onCerrar }) => {
  const [presentar] = useIonAlert();
  const [datos, setDatos] = useState<DatosVentas | null>(null);
  const [error, setError] = useState('');
  const [buscar, setBuscar] = useState('');
  const [cambiando, setCambiando] = useState<CompraVenta | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [letra, setLetra] = useState('A');
  const [inicio, setInicio] = useState('1');
  const [revision, setRevision] = useState<Resp | null>(null);

  const cargar = useCallback(async () => {
    setError('');
    const r = await ventasDeLocalidad(codigoEvento, loc.id_localidades);
    if (r.success) setDatos(r as unknown as DatosVentas); else setError(r.message || 'No se pudieron cargar las ventas');
  }, [codigoEvento, loc.id_localidades]);
  useEffect(() => { cargar(); }, [cargar]);

  const etiquetas = useMemo(() => new Map((datos?.asientos || []).map((a) => [a.id, a.etiqueta])), [datos]);
  const compras = useMemo(() => {
    const t = buscar.trim().toLowerCase();
    return (datos?.compras || []).filter((c) => !t || String(c.id).includes(t) || String(c.cedula).includes(t) || String(c.nombre).toLowerCase().includes(t));
  }, [datos, buscar]);

  const guardarAsientos = async (ids: number[]) => {
    if (!cambiando) return;
    setGuardando(true);
    const r = await asignarAsientosCompra(codigoEvento, loc.id_localidades, cambiando.id, ids);
    setGuardando(false);
    if (r.success) {
      toast(r.movidos ? `Asientos cambiados${r.reenviado ? ': los boletos se reenvían al correo con el mismo QR' : ' (la compra no está pagada: no se reenvía)'}` : 'No había cambios');
      setCambiando(null);
      cargar();
    } else toast(r.message || 'No se pudieron cambiar los asientos', false);
  };
  const revisar = async () => {
    setGuardando(true);
    const r = await renumerarMesas(codigoEvento, loc.id_localidades, letra, Number(inicio) || 1, false);
    setGuardando(false);
    if (r.success) setRevision(r); else toast(r.message || 'No se pudo revisar', false);
  };
  const aplicar = () => {
    if (!revision) return;
    const otros = (revision.otrosEventos || []).length ? ` También la usan los eventos ${revision.otrosEventos.join(', ')}: cambia en todos.` : '';
    presentar({
      header: 'Renumerar mesas',
      message: `${revision.compras} compra(s) cambian de mesa y se les reenvían los boletos al correo con el mismo QR.${otros}`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Aplicar',
          handler: () => {
            (async () => {
              setGuardando(true);
              const r = await renumerarMesas(codigoEvento, loc.id_localidades, letra, Number(inicio) || 1, true);
              setGuardando(false);
              if (r.success) {
                toast(`Mesas renumeradas: ${r.renombradas} mesas${r.reenviados ? `, ${r.reenviados} compra(s) reenviadas al correo` : ''}`);
                setRevision(null);
                cargar();
              } else toast(r.message || 'No se pudo renumerar', false);
            })();
          },
        },
      ],
    });
  };

  return (
    <>
      <div className="pn-card">
        <div className="pn-lista-top">
          <span className="pn-lista-nombre">Ventas y asientos · {loc.localidad}</span>
          <IonButton size="small" fill="clear" onClick={onCerrar}>Volver</IonButton>
        </div>
        <p className="pn-sub">Cada boleto conserva su mismo código QR y, al guardar, se reenvía solo al correo del comprador (compras pagadas) con los asientos nuevos.</p>
        {(datos?.otrosEventos || []).length > 0 && <div className="pn-aviso" style={{ marginTop: 8 }}>Esta localidad también la usan los eventos {datos!.otrosEventos!.join(', ')}: comparten los mismos asientos.</div>}
      </div>
      {error && <div className="pn-error">{error}</div>}
      {!datos && !error && <div className="pn-cargando"><IonSpinner name="crescent" /></div>}

      {datos && datos.tipo === 'mesa' && !cambiando && (
        <div className="pn-card">
          <div className="pn-titulo">Numerar las mesas seguidas</div>
          <p className="pn-sub">Una sola letra y el número sigue de una fila a la otra (fila A: A1…A10, fila B: A11…A20). La fila de cada mesa no cambia.</p>
          <div className="pn-fila pn-campo">
            <span className="pn-lbl">Letra</span>
            <IonInput aria-label="Letra" maxlength={5} value={letra} style={{ maxWidth: 90 }}
              onIonInput={(e) => { setRevision(null); setLetra(String(e.detail.value ?? '').toUpperCase()); }} />
            <span className="pn-lbl">Primera mesa</span>
            <IonInput aria-label="Primera mesa" type="number" min={1} value={inicio} style={{ maxWidth: 90 }}
              onIonInput={(e) => { setRevision(null); setInicio(String(e.detail.value ?? '')); }} />
          </div>
          <div className="pn-botones">
            <IonButton size="small" fill="outline" disabled={guardando} onClick={revisar}>Revisar</IonButton>
            {revision && <IonButton size="small" className="pn-boton-p" disabled={guardando || !(revision.renombradas || revision.desactualizados)} onClick={aplicar}>Aplicar y reenviar boletos</IonButton>}
          </div>
          {revision && (
            <p className="pn-sub" style={{ marginTop: 8 }}>
              {revision.renombradas ? `Cambian ${revision.renombradas} de ${revision.mesas} mesas (${revision.asientos} asientos). ` : 'Las mesas ya tienen esos nombres. '}
              {revision.desactualizados ? `${revision.desactualizados} boleto(s) vendidos dicen otro asiento que el suyo: se corrigen. ` : ''}
              {revision.compras ? `${revision.compras} compra(s) reciben otra vez sus boletos.` : (!revision.renombradas ? 'No hay nada que cambiar.' : '')}
              <br />
              {(revision.nombres || []).filter((x: { de: string; a: string }) => x.de !== x.a).slice(0, 30)
                .map((x: { de: string; a: string }) => `${mostrarMesa(x.de)} → ${mostrarMesa(x.a)}`).join(' · ')}
              {revision.renombradas > 30 ? ' …' : ''}
            </p>
          )}
        </div>
      )}

      {datos && cambiando && (
        <SelectorAsientos datos={datos} compra={cambiando} guardando={guardando} onGuardar={guardarAsientos} onCancelar={() => setCambiando(null)} />
      )}

      {datos && (
        <div className="pn-card">
          <div className="pn-titulo">Compras ({datos.compras.length})</div>
          <IonSearchbar value={buscar} placeholder="Nombre, cédula o compra" onIonInput={(e) => setBuscar(String(e.detail.value ?? ''))} />
          {compras.length === 0 && <div className="pn-vacio">No hay compras en esta localidad.</div>}
          {compras.map((c) => (
            <div key={c.id} className="pn-sol">
              <div className="pn-lista-top">
                <span className="pn-lista-nombre">{c.nombre || c.cedula}</span>
                <span className="pn-badge pn-b-info">{c.asientos.length} boleto(s)</span>
              </div>
              <div className="pn-lista-pie">Compra {c.id} · {c.cedula} · {c.estado_pago}</div>
              <div className="pn-lista-texto">{c.asientos.map((id) => etiquetas.get(id)).filter(Boolean).join(', ')}</div>
              {datos.tipo !== 'correlativo' && (
                <IonButton size="small" fill="outline" disabled={!!cambiando} onClick={() => setCambiando(c)}>Cambiar asientos</IonButton>
              )}
            </div>
          ))}
          {datos.tipo === 'correlativo' && (
            <p className="pn-sub" style={{ marginTop: 8 }}>
              Es correlativa (sin asientos numerados). Para pasarla a filas o mesas usa «Editar asientos» en el panel del evento: los boletos
              de cada compra quedan juntos en la misma mesa o fila, se reenvían al correo y luego puedes ajustarlos aquí.
            </p>
          )}
        </div>
      )}
    </>
  );
};

/* Pantalla para vendedores y organizadores: /venta/:codigoEvento/ventas-asientos (elige la localidad y abre el panel) */
const VentasAsientosEvento: React.FC = () => {
  const { codigoEvento = '' } = useParams<{ codigoEvento: string }>();
  const navigate = useNavigate();
  const [locs, setLocs] = useState<{ id_localidades: number; localidad: string; tipo: string; asientos: number; ocupados: number }[] | null>(null);
  const [error, setError] = useState('');
  const [abierta, setAbierta] = useState<{ id_localidades: number; localidad: string } | null>(null);
  const [toast, setToast] = useState<{ texto: string; ok: boolean } | null>(null);

  useEffect(() => {
    (async () => {
      const r = await localidadesDelEvento(codigoEvento);
      if (r.success) setLocs(r.data || []); else setError(r.message || 'No se pudieron cargar las localidades');
    })();
  }, [codigoEvento]);

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar className="venta-toolbar">
          <IonButtons slot="start">
            <IonButton onClick={() => (abierta ? setAbierta(null) : navigate(-1))}><IonIcon icon={chevronBackOutline} slot="icon-only" /></IonButton>
          </IonButtons>
          <IonTitle size="small">Ventas y asientos</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <div className="pn-contenedor">
          {error && <div className="pn-error">{error}</div>}
          {!locs && !error && <div className="pn-cargando"><IonSpinner name="crescent" /></div>}
          {abierta ? (
            <VentasLocalidadPanel codigoEvento={codigoEvento} loc={abierta} toast={(texto, ok = true) => setToast({ texto, ok })} onCerrar={() => setAbierta(null)} />
          ) : (locs || []).map((l) => (
            <div key={l.id_localidades} className="pn-card pn-card-click" onClick={() => setAbierta(l)}>
              <div className="pn-lista-top"><span className="pn-lista-nombre">{l.localidad}</span><span className="pn-badge pn-b-info">{l.tipo}</span></div>
              <div className="pn-lista-pie">{l.asientos} asientos · {l.ocupados} vendidos o reservados</div>
            </div>
          ))}
          {locs && !locs.length && <div className="pn-vacio">Este evento no tiene localidades.</div>}
        </div>
        <IonToast isOpen={!!toast} message={toast?.texto} duration={3500} color={toast && !toast.ok ? 'danger' : undefined} onDidDismiss={() => setToast(null)} />
      </IonContent>
    </IonPage>
  );
};

export default VentasAsientosEvento;
