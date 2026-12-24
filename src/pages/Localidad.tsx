import { useState, useEffect, useRef } from 'react';
import {
  IonContent, IonHeader, IonPage, IonTitle, IonToolbar,
  IonButtons, IonIcon, IonButton, IonSpinner, IonAlert,
  IonText, IonToast, IonModal, useIonViewWillLeave, useIonViewWillEnter,
} from '@ionic/react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { addOutline, removeOutline, cartOutline, chevronBackOutline, gridOutline, closeOutline, timeOutline } from 'ionicons/icons';
import axios from 'axios';
import { obtenerConfiguracionLocalidad, obtenerMapaLocalidad, claseAlineacion, enOrdenVisual } from '../utils/localidadConfig';
import { MS_LOGIN_AUTH_HEADERS } from '../utils/msLoginAuth';
import { obtenerStaffData } from '../utils/staffAuth';
import type { Cliente } from './VentaEvento';
import ZoomableImage from '../components/ZoomableImage';
import { usePinchZoom, ZOOM_MAX, ZOOM_MIN } from '../utils/usePinchZoom';
import './Localidad.css';

/* Adaptado de app_tickets/src/pages/Localidad.tsx: mismo mapa de asientos,
   mismo temporizador de 3 min + refresco en vivo. Diferencia: acá quien
   "sostiene" la reserva es el CLIENTE que se buscó/creó en VentaEvento
   (st.cliente), no un usuario logueado en esta app — el logueado es el
   vendedor (staffAuth), que se manda como id_operador. */

const MAX_SEL = 10;
// Registro masivo: sin el tope de 10 por venta (el backend no lo exige)
const MAX_MASIVO = 100;
const TIEMPO_SELECCION_SEG = 180;
const POLL_MS = 15000;

const formatMMSS = (seg: number) => {
  const s = Math.max(0, seg);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const API_HDR = {
  ...MS_LOGIN_AUTH_HEADERS,
  'Content-Type': 'application/json',
};

const URL_BASE = 'https://api.t-ickets.com/ms_login/api/v1';

interface SillaItem {
  numero?: string;
  fila?: string;
  mesa?: string;
  silla?: string;
  estado: string;
  idsilla: number;
  cedula?: string;
  id_registra_compra: string;
  detalle?: null;
}
interface Resumen { total: number; disponibles: number; ocupadas: number; }
interface LocalidadData {
  id: number;
  nombre: string;
  tipo: string;
  resumen: Resumen;
  items: SillaItem[];
}
interface NavState {
  nombre: string;
  precio: string;
  // Precio Dis./Ter. edad (descuento 50%) de la localidad; 0 = no tiene
  precioDiscapacidad?: number;
  tipo: string;
  nombreEvento?: string;
  mapaConcierto?: string;
  codigoEvento?: string;
  idPrecio?: number;
  comisionBoleto?: string;
  iva?: string;
  comisionExtraNombre?: string | null;
  comisionExtraTipo?: string | null;
  comisionExtraValor?: string | number | null;
  // x2 (o x3...): boletos por precio. Correlativo: cada "+" suma un paquete; filas/mesas: sillas de a
  // "factor" en la misma mesa o fila. El backend lo vuelve a validar al comprar.
  factorBoletos?: number;
  modalidadCodigo?: string;
  // Localidad gratis: hasta maxGratis entradas por persona (sin registro masivo)
  gratis?: boolean;
  maxGratis?: number;
  cliente: Cliente | null;
}

const sillaNum = (item: SillaItem, idx: number) =>
  item.silla?.split('-s-')[1] ?? item.numero ?? String(idx + 1);

const agruparMesas = (items: SillaItem[]) => {
  const r: Record<string, Record<string, SillaItem[]>> = {};
  items.forEach(item => {
    const f = item.fila ?? 'A';
    const m = item.mesa ?? 'M1';
    if (!r[f]) r[f] = {};
    if (!r[f][m]) r[f][m] = [];
    r[f][m].push(item);
  });
  return r;
};

const agruparFilas = (items: SillaItem[]) => {
  const r: Record<string, SillaItem[]> = {};
  items.forEach((item, i) => {
    const k = item.fila ?? String.fromCharCode(65 + Math.floor(i / 20));
    if (!r[k]) r[k] = [];
    r[k].push(item);
  });
  return r;
};

const colsMesa = (n: number) => (n <= 6 ? n : n <= 10 ? 5 : 6);

const Localidad: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate  = useNavigate();
  const st = (location.state as NavState) ?? ({ cliente: null } as NavState);
  const cliente = st.cliente;
  const staff = obtenerStaffData();

  const [localidad, setLocalidad] = useState<LocalidadData | null>(null);
  const [cargando, setCargando]   = useState(true);
  const [sel, setSel]             = useState<SillaItem[]>([]);
  const [cantidad, setCantidad]   = useState(1);
  const [zoom, setZoom]           = useState(0.7);
  /* Pellizco con dos dedos: ver usePinchZoom (touch events). */
  const mapScrollRef = useRef<HTMLDivElement>(null);
  /* Correlativo: hay un +/− esperando respuesta del servidor. */
  const [actualizandoCant, setActualizandoCant] = useState(false);
  const [procesando, setProcesando] = useState<Set<number>>(new Set());
  const [toast, setToast]         = useState('');
  const [confirmarSalir, setConfirmarSalir] = useState(false);
  const [alineacionFilas, setAlineacionFilas] = useState<Record<string, string>>({});
  const [ordenSillasFilas, setOrdenSillasFilas] = useState<Record<string, boolean>>({});
  const [idEspacio, setIdEspacio] = useState<number | null>(null);
  const [imagenBloques, setImagenBloques] = useState<string | null>(null);
  const [showBloques, setShowBloques] = useState(false);
  const [segundosRestantes, setSegundosRestantes] = useState(TIEMPO_SELECCION_SEG);
  // Registro masivo: permite vender mas de 10 entradas en una sola venta
  const [masivo, setMasivo] = useState(false);
  const esGratis = !!st.gratis;
  const limite = esGratis
    ? Math.max(1, Math.min(MAX_SEL, Math.floor(Number(st.maxGratis) || 2)))
    : (masivo ? MAX_MASIVO : MAX_SEL);

  const selRef        = useRef<SillaItem[]>([]);
  const corrActivoRef = useRef(false);
  const pagandoRef    = useRef(false);
  const idEspacioRef  = useRef<number | null>(null);
  const cargandoRef   = useRef(true);
  /* Si esta pagina NO es la vista activa en este momento (Ionic mantiene
     instancias fuera de pantalla en su stack sin desmontarlas), el
     listener global de ionBackButton de mas abajo no debe interceptar el
     botón atrás -- si no, un back en OTRA pantalla dispara por error
     "¿Salir sin terminar?" de esta. */
  const activoRef      = useRef(false);

  const timerRef  = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollRef   = useRef<ReturnType<typeof setInterval> | null>(null);
  const salioPorTiempoRef = useRef(false);

  useEffect(() => { selRef.current   = sel;      }, [sel]);
  useEffect(() => { idEspacioRef.current = idEspacio; }, [idEspacio]);
  useEffect(() => { cargandoRef.current = cargando; }, [cargando]);

  const precio = parseFloat(st.precio || '0');
  const tipo   = (st.tipo || 'correlativo').toLowerCase();
  const nombre = (st.nombre || '').replace(/__+/g, '').trim();
  const factor = Math.max(1, Math.min(10, Math.floor(Number(st.factorBoletos) || 1)));

  const haySeleccionActiva = () =>
    tipo === 'correlativo' ? corrActivoRef.current : selRef.current.length > 0;

  const intentarSalir = () => {
    if (haySeleccionActiva()) setConfirmarSalir(true);
    else navigate(-1);
  };

  useEffect(() => {
    const handler = (ev: Event) => {
      if (!activoRef.current) return; // esta vista no esta activa -- no interceptar
      (ev as CustomEvent<{ register: (priority: number, cb: () => void) => void }>)
        .detail.register(10, intentarSalir);
    };
    document.addEventListener('ionBackButton', handler);
    return () => document.removeEventListener('ionBackButton', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cargarLocalidad = (reconcile = false, silencioso = false) => {
    const esCorrelativo = tipo === 'correlativo';
    if (!esCorrelativo && idEspacioRef.current == null) return;
    if (silencioso && cargandoRef.current) return;

    if (!silencioso) setCargando(true);

    const promesa: Promise<LocalidadData | null> = esCorrelativo
      ? axios
          .get(`https://api.t-ickets.com/mikroti/Boleteria/localidades/${id}/todo`, {
            headers: { Authorization: 'Basic Ym9sZXRlcmlhOmJvbGV0ZXJpYQ==' },
          })
          .then(({ data }) => (data.estado ? (data.data as LocalidadData) : null))
      : obtenerMapaLocalidad(idEspacioRef.current!, id!).then((r) => ({
          id: Number(id),
          nombre: '',
          tipo,
          resumen: r.resumen,
          items: r.items,
        }));

    promesa
      .then((data) => {
        if (!data) return;
        setLocalidad(data);
        // Reconstruye `sel` SIEMPRE desde la verdad del servidor (nunca a
        // partir del `sel` local anterior): son exactamente los asientos
        // que sigan en 'reservado' (una espera activa, no una venta ya
        // cerrada) Y bajo la cédula de este cliente. Esto es lo que evita
        // que un asiento YA VENDIDO en una compra anterior (estado
        // "ocupado", pero de la misma cédula) reaparezca marcado como
        // seleccionado si se vuelve a entrar a esta misma localidad.
        // "Correlativo" no tiene items por cédula (el backend no la manda
        // para ese tipo) -- ver limpieza dedicada en useIonViewWillEnter.
        if (reconcile && esCorrelativo === false) {
          const freshItems: SillaItem[] = data.items ?? [];
          const cedulaActual = cliente?.cedula ?? '';
          setSel(cedulaActual
            ? freshItems.filter(fi => fi.estado === 'reservado' && fi.cedula === cedulaActual)
            : []);
        }
      })
      .catch(() => {})
      .finally(() => { if (!silencioso) setCargando(false); });
  };

  const detenerTemporizadores = () => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    if (pollRef.current)  { clearInterval(pollRef.current);  pollRef.current  = null; }
  };

  const iniciarTemporizadores = () => {
    detenerTemporizadores();
    salioPorTiempoRef.current = false;
    setSegundosRestantes(TIEMPO_SELECCION_SEG);
    timerRef.current = setInterval(() => {
      setSegundosRestantes(s => Math.max(0, s - 1));
    }, 1000);
    pollRef.current = setInterval(() => {
      cargarLocalidad(true, true);
    }, POLL_MS);
  };

  useEffect(() => {
    if (segundosRestantes > 0 || salioPorTiempoRef.current) return;
    salioPorTiempoRef.current = true;
    detenerTemporizadores();
    setToast('Se acabó el tiempo para completar la selección. Vuelve a intentarlo.');
    navigate(-1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segundosRestantes]);

  useEffect(() => detenerTemporizadores, []);

  useEffect(() => {
    if (tipo === 'correlativo') cargarLocalidad(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tipo]);

  useEffect(() => {
    if (!st.codigoEvento) return;
    axios.get(`${URL_BASE}/imagenBloques/${st.codigoEvento}`, { headers: API_HDR })
      .then(({ data }) => {
        if (data?.success && data?.imagen_bloques) setImagenBloques(data.imagen_bloques);
      })
      .catch(() => {});
  }, [st.codigoEvento]);

  useEffect(() => {
    if (tipo === 'correlativo') return;
    obtenerConfiguracionLocalidad(id!).then(cfg => {
      setAlineacionFilas(cfg.alineacion);
      setOrdenSillasFilas(cfg.ordenSillas);
      setIdEspacio(cfg.idEspacio);
    });
  }, [id, tipo]);

  useEffect(() => {
    if (tipo === 'correlativo' || idEspacio == null) return;
    cargarLocalidad(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idEspacio, tipo]);

  useIonViewWillEnter(() => {
    activoRef.current = true;
    pagandoRef.current = false;
    // Arranque limpio en CADA entrada a esta vista (Ionic puede reactivar
    // una instancia ya existente en vez de montar una nueva, así que no
    // basta con los valores iniciales de useState): sin esto, un asiento
    // o cantidad de una venta anterior se queda "pegado" y puede mezclarse
    // con la próxima venta a la misma cédula/localidad.
    setProcesando(new Set());
    setToast('');
    setConfirmarSalir(false);
    if (tipo === 'correlativo') {
      // El endpoint de este tipo no distingue "reservado por mí" de
      // "vendido" ni manda la cédula por asiento, así que no hay forma de
      // reconciliar cuántos tiene esta cédula ya apartados -- se limpia
      // cualquier reserva vieja (best-effort) y se arranca siempre desde 0.
      axios.post(
        `${URL_BASE}/selecionar_localidad_correlativa`,
        {
          id, cedula: cliente?.cedula || '', estado: 'reservado', cantidad: 0, mas: 'eliminar',
          id_usuario: cliente?.id || 0, id_operador: staff?.id || 0,
        },
        { headers: API_HDR }
      ).catch(() => {});
      setCantidad(1);
      corrActivoRef.current = false;
    }
    cargarLocalidad(true);
    iniciarTemporizadores();
  });

  useIonViewWillLeave(() => {
    activoRef.current = false;
    detenerTemporizadores();
    if (pagandoRef.current) return;

    const cedulaPayload = cliente?.cedula || '';
    const cur = selRef.current;

    cur.forEach(item => {
      axios.post(
        `${URL_BASE}/selecionar_localidad_correlativa`,
        {
          cedula:   cedulaPayload,
          estado:   'disponible',
          id,
          cantidad: 1,
          mas:      'mas',
          mesa: [{
            id_silla: item.idsilla,
            id,
            cedula:   cedulaPayload,
            ...item,
            estado:   '',
          }],
        },
        { headers: API_HDR }
      ).catch(() => {});
    });

    if (corrActivoRef.current) {
      axios.post(
        `${URL_BASE}/selecionar_localidad_correlativa`,
        {
          id,
          cedula:      cedulaPayload,
          estado:      'reservado',
          cantidad:    0,
          mas:         'eliminar',
          id_usuario:  cliente?.id || 0,
          id_operador: staff?.id || 0,
        },
        { headers: API_HDR }
      ).catch(() => {});
      corrActivoRef.current = false;
    }
  });

  const toggleSilla = async (item: SillaItem) => {
    const cedulaPayload = cliente?.cedula || '';

    const { data } = await axios.post(
      `${URL_BASE}/selecionar_localidad_correlativa`,
      {
        cedula:   cedulaPayload,
        estado:   'disponible',
        id,
        cantidad: 1,
        mas:      'mas',
        mesa: [
          {
            id_silla: item.idsilla,
            id,
            cedula:   cedulaPayload,
            ...item,
            estado:   '',
          }
        ],
      },
      { headers: API_HDR }
    );

    if (data.success) {
      const reserved = Array.isArray(data.insert) && (data.insert as number[]).includes(item.idsilla);
      const released = Array.isArray(data.update) && (data.update as number[]).includes(item.idsilla);
      if (reserved) setSel(p => [...p, item]);
      if (released) setSel(p => p.filter(s => s.idsilla !== item.idsilla));
    } else {
      throw new Error(data.message ?? 'Error al reservar');
    }
  };

  const toggle = async (item: SillaItem) => {
    const isSel = sel.some(s => s.idsilla === item.idsilla);
    if (!isSel && item.estado !== 'disponible') return;
    if (procesando.has(item.idsilla)) return;
    if (!isSel && sel.length >= limite) return;

    setProcesando(p => new Set([...p, item.idsilla]));
    try {
      await toggleSilla(item);
    } catch {
      setToast('Este asiento ya no está disponible. El mapa se ha actualizado.');
      cargarLocalidad(true);
    } finally {
      setProcesando(p => { const n = new Set(p); n.delete(item.idsilla); return n; });
    }
  };

  const cambiarCantidad = async (delta: 1 | -1) => {
    if (!localidad) return;
    // Con x2 cada paso es un paquete de "factor" entradas
    const max  = Math.floor(Math.min(localidad.resumen.disponibles, limite) / factor);
    const next = cantidad + delta;
    if (next < 1 || next > max) return;

    if (actualizandoCant) return;
    const mas: 'mas' | 'menos' = delta === 1 ? 'mas' : 'menos';
    setCantidad(next);
    setActualizandoCant(true);

    try {
      await axios.post(
        `${URL_BASE}/selecionar_localidad_correlativa`,
        {
          id,
          cedula:      cliente?.cedula || '',
          estado:      'reservado',
          cantidad:    factor,
          mas,
          id_usuario:  cliente?.id || 0,
          id_operador: staff?.id || 0,
        },
        { headers: API_HDR }
      );
      corrActivoRef.current = true;
    } catch {
      setCantidad(cantidad);
      setToast('Error al actualizar la reserva. Intenta de nuevo.');
    } finally {
      setActualizandoCant(false);
    }
  };

  const seatClass = (item: SillaItem) => {
    if (sel.some(s => s.idsilla === item.idsilla)) return 'sc-sel';
    if (item.estado === 'disponible') return 'sc-disp';
    if (item.estado === 'reservado') return 'sc-res';
    return 'sc-ocp';
  };

  const bloqueada = (item: SillaItem) => {
    if (sel.some(s => s.idsilla === item.idsilla)) return false;
    return item.estado !== 'disponible' || sel.length >= limite;
  };

  // Entradas (asientos) y precios a cobrar: con x2 se cobra un precio por cada "factor" entradas
  const cantCarrito  = tipo === 'correlativo' ? cantidad * factor : sel.length;
  const paquetesCarrito = factor > 1 ? Math.ceil(cantCarrito / factor) : cantCarrito;
  const totalCarrito = paquetesCarrito * precio;
  // Mesas / filas con sillas sueltas (x2 exige pares completos en la misma mesa o fila)
  const gruposIncompletos = (() => {
    if (factor <= 1 || tipo === 'correlativo') return [] as string[];
    const conteo = new Map<string, number>();
    sel.forEach(s => {
      const g = String(s.silla ?? '').replace(/-s-\d+\s*$/i, '').split('__')[0];
      conteo.set(g, (conteo.get(g) || 0) + 1);
    });
    return [...conteo].filter(([, n]) => n % factor !== 0).map(([g, n]) => `${g} (${n})`);
  })();

  const esMapa = tipo === 'fila' || tipo === 'mesa';
  usePinchZoom(mapScrollRef, zoom, setZoom, esMapa && !cargando && !!localidad);

  /* "Pagar" solo cuando la asignación terminó de cargar (mapa de mesa/fila
     o selector de cantidad correlativo) y no queda ninguna reserva/cambio
     de cantidad esperando respuesta. */
  const listoParaPagar = !cargando && !!localidad && procesando.size === 0 && !actualizandoCant
    && gruposIncompletos.length === 0 && cantCarrito > 0;

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar className="loc-toolbar">
          <IonButtons slot="start">
            <IonButton onClick={intentarSalir}>
              <IonIcon icon={chevronBackOutline} slot="icon-only" />
            </IonButton>
          </IonButtons>
          <IonTitle size="small">{nombre || 'Seleccionar asientos'}</IonTitle>
        </IonToolbar>
      </IonHeader>

      <IonContent className="loc-content">

        <div className="cliente-chip">
          <span>Vendiendo a:</span> <strong>{cliente?.nombreCompleto || cliente?.cedula || '—'}</strong>
        </div>

        {esGratis ? (
          <p className="corr-desc">Localidad gratis: máximo {limite} por persona. Se entrega con el método Gratis ($0.00).</p>
        ) : (
        <label className="masivo-chip">
          <input
            type="checkbox"
            checked={masivo}
            onChange={(e) => {
              // No se puede quitar el modo masivo con mas entradas de las que permite una venta normal
              if (!e.target.checked && cantCarrito > MAX_SEL) {
                setToast(`Quita entradas hasta dejar ${MAX_SEL} o menos para salir del registro masivo.`);
                return;
              }
              setMasivo(e.target.checked);
            }}
          />
          <span>Registro masivo <small>(hasta {MAX_MASIVO} entradas en una venta)</small></span>
        </label>
        )}

        <div className={`temporizador-chip ${segundosRestantes <= 30 ? 'temporizador-critico' : ''}`}>
          <IonIcon icon={timeOutline} />
          <span>Tienes {formatMMSS(segundosRestantes)} para completar la selección</span>
        </div>

        {st.mapaConcierto && (
          <div className="venue-map">
            <p className="venue-label">Mapa del lugar</p>
            <img src={st.mapaConcierto} alt="Mapa" className="venue-img" />
          </div>
        )}

        {(imagenBloques || st.mapaConcierto) && (
          <div className="venue-bloques">
            <IonButton fill="outline" size="small" onClick={() => setShowBloques(true)}>
              <IonIcon icon={gridOutline} slot="start" />
              Ver bloques en el mapa
            </IonButton>
          </div>
        )}

        {cargando && (
          <div className="loc-loading">
            <IonSpinner name="crescent" /><IonText><p>Cargando...</p></IonText>
          </div>
        )}

        {!cargando && localidad && (
          <>
            {tipo === 'correlativo' && (
              <div className="corr-view">
                <p className="corr-desc">Boletos asignados automáticamente. Máx. {limite}.</p>
                <div className="qty-row">
                  <button className="qty-btn" onClick={() => cambiarCantidad(-1)} disabled={actualizandoCant}>
                    <IonIcon icon={removeOutline} />
                  </button>
                  <span className="qty-num">{actualizandoCant ? <IonSpinner name="dots" /> : cantidad}</span>
                  <button className="qty-btn" onClick={() => cambiarCantidad(1)} disabled={actualizandoCant}>
                    <IonIcon icon={addOutline} />
                  </button>
                </div>
                <p className="price-line">
                  ${precio.toFixed(2)} × {cantidad}{factor > 1 ? ` (x${factor}: ${cantCarrito} entradas)` : ''} = <strong>${totalCarrito.toFixed(2)}</strong>
                </p>
              </div>
            )}

            {(tipo === 'fila' || tipo === 'mesa') && (
              <div className="map-section">
                <div className="map-topbar">
                  <p className="corr-desc">Seleccione boletos. Máx. {limite}.</p>
                  {factor > 1 && (
                    <p className="corr-desc">
                      <strong>x{factor}</strong>: elija de {factor} en {factor} sillas en la misma {tipo === 'mesa' ? 'mesa' : 'fila'} · ${precio.toFixed(2)} cada {factor}.
                      {gruposIncompletos.length > 0 && <span style={{ color: '#c0392b' }}> Falta completar: {gruposIncompletos.join(', ')}.</span>}
                    </p>
                  )}
                  <div className="legend">
                    <span className="leg l-disp">Disponible</span>
                    <span className="leg l-res">Reservada</span>
                    <span className="leg l-ocp">Ocupada</span>
                    <span className="leg l-sel">Seleccionada</span>
                  </div>
                  <div className="zoom-bar">
                    <button className="z-btn" onClick={() => setZoom(z => Math.max(ZOOM_MIN, +(z-0.15).toFixed(2)))}>−</button>
                    <span className="z-pct">{Math.round(zoom * 100)}%</span>
                    <button className="z-btn" onClick={() => setZoom(z => Math.min(ZOOM_MAX, +(z+0.15).toFixed(2)))}>+</button>
                  </div>
                </div>

                {sel.length >= limite && (
                  <p className="max-warn">Máximo {limite} asientos por venta</p>
                )}

                <div className="map-scroll" ref={mapScrollRef}>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  <div className="map-canvas" style={{ zoom } as any}>

                    {tipo === 'fila' && (
                      <div className="fila-map">
                        <div className="escenario">▲ ESCENARIO ▲</div>
                        {Object.entries(agruparFilas(localidad.items)).map(([f, items]) => {
                          const disp = items.filter(i => i.estado === 'disponible').length;
                          return (
                            <div key={f} className="fila-strip">
                              <div className="fila-tag">
                                <span>Fila {f}</span>
                                <small>{disp} disp.</small>
                              </div>
                              <div className="seats-inline" style={{ justifyContent: claseAlineacion(alineacionFilas, f) }}>
                                {enOrdenVisual(ordenSillasFilas, f, items).map((item, idx) => (
                                  <button key={item.idsilla}
                                    className={`seat ${seatClass(item)} ${bloqueada(item) && item.estado === 'disponible' ? 'seat-blocked' : ''} ${procesando.has(item.idsilla) ? 'seat-loading' : ''}`}
                                    onClick={() => toggle(item)}
                                    disabled={bloqueada(item) || procesando.has(item.idsilla)}>
                                    {procesando.has(item.idsilla) ? '…' : sillaNum(item, idx)}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {tipo === 'mesa' && (
                      <div className="mesa-map">
                        {Object.entries(agruparMesas(localidad.items)).map(([fila, mesas]) => (
                          <div key={fila} className="fila-section">
                            <div className="fila-title">Fila {fila}</div>
                            <div className="mesas-row">
                              {Object.entries(mesas).map(([mk, items]) => {
                                const disp   = items.filter(i => i.estado === 'disponible').length;
                                const selCnt = items.filter(i => sel.some(s => s.idsilla === i.idsilla)).length;
                                const cols   = colsMesa(items.length);
                                const llena  = disp === 0;
                                return (
                                  <div key={mk} className={`mesa-box ${llena ? 'mesa-box-llena' : selCnt > 0 ? 'mesa-box-sel' : ''}`}>
                                    <div className="mesa-box-head">
                                      <span className="mesa-lbl">{mk}</span>
                                      {selCnt > 0
                                        ? <span className="mesa-sel-cnt">{selCnt}★</span>
                                        : <span className={`mesa-disp-cnt ${llena ? 'cnt-llena' : ''}`}>
                                            {llena ? 'Llena' : `${disp}`}
                                          </span>
                                      }
                                    </div>
                                    <div className="mesa-seats"
                                      style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
                                      {items.map((item, idx) => (
                                        <button key={item.idsilla}
                                          className={`seat seat-sm ${seatClass(item)} ${bloqueada(item) && item.estado === 'disponible' ? 'seat-blocked' : ''} ${procesando.has(item.idsilla) ? 'seat-loading' : ''}`}
                                          onClick={() => toggle(item)}
                                          disabled={bloqueada(item) || procesando.has(item.idsilla)}
                                          title={item.silla ?? mk}>
                                          {procesando.has(item.idsilla) ? '…' : sillaNum(item, idx)}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                  </div>
                </div>
              </div>
            )}
          </>
        )}

        <div style={{ height: cantCarrito > 0 ? '88px' : '20px' }} />
      </IonContent>

      {cantCarrito > 0 && (
        <div className="cart-footer">
          <div className="cart-left">
            <IonIcon icon={cartOutline} className="cart-ico" />
            <div>
              <span className="cart-q">{cantCarrito}/{limite} asientos</span>
              <span className="cart-t">{esGratis ? 'GRATIS' : `$${totalCarrito.toFixed(2)}`}</span>
            </div>
          </div>
          <IonButton className="btn-pay" disabled={!listoParaPagar} onClick={() => {
            if (!listoParaPagar) return;
            pagandoRef.current = true;
            navigate('/pago', {
              state: {
                idLocalidad:     id,
                codigoEvento:    st.codigoEvento   || '',
                idPrecio:        st.idPrecio        ?? 0,
                nombreEvento:    st.nombreEvento    || '',
                localidadNombre: nombre,
                precio,
                precioDiscapacidad: st.precioDiscapacidad ?? 0,
                cantidad:        cantCarrito,
                factorBoletos:   factor,
                modalidadCodigo: st.modalidadCodigo || '',
                gratis:          esGratis,
                maxGratis:       limite,
                idSillas:        tipo === 'correlativo' ? [] : sel.map(s => s.idsilla),
                // Etiqueta cruda de cada asiento elegido (mismo orden que
                // idSillas) -- solo para que Pago.tsx pueda mostrarle al
                // vendedor a qué silla/mesa se le va a asignar cada boleto
                // físico que escanee, antes de confirmar la venta.
                sillasSeleccionadas: tipo === 'correlativo' ? [] : sel.map(s => s.silla ?? s.numero ?? null),
                comisionBoleto:  parseFloat(st.comisionBoleto || '0'),
                iva:             st.iva || '1.00',
                comisionExtraNombre: st.comisionExtraNombre ?? null,
                comisionExtraTipo:   st.comisionExtraTipo ?? null,
                comisionExtraValor:  st.comisionExtraValor ?? null,
                cliente,
              },
            });
          }}>
            Pagar
          </IonButton>
        </div>
      )}

      <IonToast
        isOpen={!!toast}
        message={toast}
        duration={3000}
        position="top"
        color="danger"
        onDidDismiss={() => setToast('')}
      />

      <IonModal isOpen={showBloques} onDidDismiss={() => setShowBloques(false)}
        breakpoints={[0, 1]} initialBreakpoint={1}>
        <IonHeader>
          <IonToolbar className="loc-toolbar">
            <IonTitle>División por bloques</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setShowBloques(false)}>
                <IonIcon icon={closeOutline} slot="icon-only" />
              </IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="loc-content" scrollY={false}>
          {(imagenBloques || st.mapaConcierto) && (
            <ZoomableImage src={imagenBloques || st.mapaConcierto || ''} alt="División por bloques" />
          )}
        </IonContent>
      </IonModal>

      <IonAlert
        isOpen={confirmarSalir}
        header="¿Salir sin terminar?"
        message="Vas a perder los asientos que seleccionaste."
        buttons={[
          { text: 'Seguir eligiendo', role: 'cancel' },
          { text: 'Salir', role: 'destructive', handler: () => navigate(-1) },
        ]}
        onDidDismiss={() => setConfirmarSalir(false)}
      />
    </IonPage>
  );
};

export default Localidad;
