import { calcularComisionExtra } from '../utils/comisionExtra';
import { useState, useEffect, useRef } from 'react';
import {
  IonContent, IonHeader, IonPage, IonTitle, IonToolbar,
  IonButtons, IonBackButton, IonButton, IonSpinner, IonIcon, IonCheckbox, IonToast, IonAlert,
  IonModal, useIonViewWillEnter, useIonViewWillLeave,
} from '@ionic/react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  checkmarkCircleOutline, openOutline, copyOutline, logoWhatsapp, qrCodeOutline, linkOutline,
  cameraOutline, cloudUploadOutline, receiptOutline, sparklesOutline, warningOutline,
  shareSocialOutline, barcodeOutline, closeCircleOutline, closeOutline,
} from 'ionicons/icons';
import { Share } from '@capacitor/share';
import { sinBloqueo } from '../utils/bloqueoSesion';
import { escanearBoletoFisico } from '../utils/barcodeScanner';
import axios from 'axios';
import { MS_LOGIN_AUTH_HEADERS } from '../utils/msLoginAuth';
import {
  obtenerMetodosPagoVendedor, METODOS_CONFIGURABLES, calcularTotalConComision,
  type CategoriaMetodo,
} from '../utils/metodosPago';
import { obtenerStaffData, logoutStaff, staffAuthHeaders } from '../utils/staffAuth';
import {
  obtenerDescuentosVendedor, aplicarDescuento, validarCodigoDescuento,
  type DescuentoVendedor, type CodigoDescuento,
} from '../utils/descuentos';
import { esCelularGenerico } from '../utils/clienteGenerico';
import { puedeRegistrarCortesia } from '../utils/cortesias';
import { FORMA_PAGO_GRATIS } from '../utils/localidadGratis';
import type { Cliente } from './VentaEvento';
import './Pago.css';

const API_HDR = { ...MS_LOGIN_AUTH_HEADERS, 'Content-Type': 'application/json' };
/* Ventas y pagos llevan la sesion del vendedor (su JWT): el backend ya no acepta el id_operador del cuerpo como prueba
   de quien vende (efectivo, tarjeta local, canje, cortesia) ni de quien aprueba un pago. Si la sesion vencio responde
   401 con sesion_expirada y se pide iniciar sesion otra vez. */
const hdrVendedor = () => ({ ...staffAuthHeaders(), 'Content-Type': 'application/json' });
const esSesionVencida = (err: unknown) => axios.isAxiosError(err) && err.response?.status === 401;
const URL_BASE = 'https://api.t-ickets.com/ms_login/api/v1';

interface PagoState {
  idLocalidad: string;
  codigoEvento: string;
  idPrecio: number;
  nombreEvento: string;
  localidadNombre: string;
  precio: number;
  // Precio Dis./Ter. edad (descuento 50%) de la localidad; 0 = no tiene
  precioDiscapacidad?: number;
  cantidad: number;
  idSillas: number[];
  // Etiqueta cruda de cada asiento en idSillas (mismo orden) -- viene de
  // Localidad.tsx (sel.map(s => s.silla)). Vacío para correlativo, donde
  // los asientos recién se conocen después de crear la compra.
  sillasSeleccionadas?: (string | null)[];
  comisionBoleto: number;
  iva: string;
  // x2: boletos por precio (1 = normal). cantidad = entradas; se cobra un precio por cada "factor" entradas
  factorBoletos?: number;
  // Opcion de compra elegida (promocion de la localidad); vacio = Individual
  modalidadCodigo?: string;
  // Localidad gratis: se entrega con el metodo "Gratis" ($0.00, hasta maxGratis por cedula; el backend lo revisa)
  gratis?: boolean;
  maxGratis?: number;
  // Comision adicional del evento (utils/comisionExtra.ts)
  comisionExtraNombre?: string | null;
  comisionExtraTipo?: string | null;
  comisionExtraValor?: string | number | null;
  cliente: Cliente | null;
}

interface MetodoItem { key: string; label: string; pct: number; desc: string; categoria: CategoriaMetodo; aplicaComisionBoleto: boolean; }

/* Cortesia ($0.00): se ofrece como un metodo mas, solo a quien esta autorizado. Todo vale $0.00 y la venta queda marcada
   como cortesia (sale en la Factura Final del evento). El backend revalida el permiso. */
const METODO_CORTESIA: MetodoItem = {
  key: 'Cortesia', label: 'Cortesía', pct: 0, desc: 'Entrada sin cobro · $0.00', categoria: 'local', aplicaComisionBoleto: false,
};

/* Gratis ($0.00): unico metodo de una localidad marcada como gratis en el panel (Evento > Precios > Editar). Igual que en
   la pagina: no se cobra nada, la venta queda pagada al momento y el backend manda los boletos al correo del cliente.
   El backend revisa que la localidad sea gratis y el maximo por persona (cedula del cliente); con otro metodo la rechaza. */
const metodoGratis = (max: number): MetodoItem => ({
  key: FORMA_PAGO_GRATIS, label: 'Gratis', pct: 0, desc: `Sin costo · máximo ${max} por persona`, categoria: 'local', aplicaComisionBoleto: false,
});

/* "A-s-1" -> "A · Silla 1" (mismo formato que ya usa localidades_items.silla
   / ticket_usuarios.sillas en toda la app -- ver numeroDeSilla en
   DetalleCompra.tsx). Si no trae "-s-" (correlativo suelto, o formato
   raro) se muestra tal cual. */
const formatearEtiquetaAsiento = (raw?: string | null): string | null => {
  if (!raw) return null;
  if (raw.includes('-s-')) {
    const [grupo, numero] = raw.split('-s-');
    return numero ? `${grupo} · Silla ${numero}` : grupo;
  }
  return raw;
};

interface ResultadoAsignacionFisica {
  codigo: string;
  ok: boolean;
  mensaje: string;
  etiqueta?: string | null;
}

interface OcrExtracto {
  numero_comprobante?: string;
  referencia?: string;
  monto?: number;
  banco_emisor?: string;
  banco_receptor?: string;
  nombre_receptor?: string;
  fecha?: string;
  estado?: string;
  validacion?: { nivel_sospecha?: string; posible_adulteracion?: boolean; razones?: string[] };
}

const CUENTAS = [
  { banco: 'Banco Pichincha', valor: 'Pichincha', cuenta: '2100298093', ruc: '0993377293001', tipo: 'Corriente' },
  { banco: 'Banco Guayaquil',  valor: 'Guayaquil', cuenta: '18057352',   ruc: '0993377293001', tipo: 'Corriente' },
];

/* Host de imágenes que usa la web para el comprobante de depósito
   (Modalconfirmacion.js -> Obtenerlinkimagen) -- no es parte de
   MS-LOGIN-BOLETERIA, es un microservicio aparte. */
const URL_UPLOAD_IMG = 'https://codigomarret.online/upload/api/img';

/* Mismo endpoint de OCR que usa app_tickets (Pago.tsx del cliente) para
   leer automáticamente el número de comprobante de la foto -- vía Google
   Vision en flasapi_speed_comnet. Se manda la URL ya subida, no el
   archivo. guardar_bd:false para no duplicar el registro que ya guarda
   el propio comprobante en registraCompra/comprobantes_adicionales. */
const URL_OCR_COMPROBANTE = 'https://api.t-ickets.com/mikroti/Boleteria/imagenocr/analizar';

type Fase = 'seleccion' | 'procesando' | 'comprobante' | 'exito';

const Pago: React.FC = () => {
  const location = useLocation();
  const navigate  = useNavigate();
  const st = (location.state as PagoState) ?? ({} as PagoState);
  const cliente = st.cliente;
  const staff = obtenerStaffData();

  const [metodo, setMetodo]     = useState('');
  const [metodosDisponibles, setMetodosDisponibles] = useState<MetodoItem[] | null>(null);
  // Aviso cuando no se pudieron cargar los métodos o el vendedor no tiene ninguno asignado
  const [avisoMetodos, setAvisoMetodos] = useState('');
  const [intentoMetodos, setIntentoMetodos] = useState(0);
  const [cargando, setCargando] = useState(false);
  const [error, setError]       = useState('');
  const [urlPago, setUrlPago]   = useState('');
  const [fase, setFase]         = useState<Fase>('seleccion');
  const faseRef = useRef<Fase>('seleccion');
  useEffect(() => { faseRef.current = fase; }, [fase]);

  /* Resumen de confirmación antes de disparar el cobro real -- "Registrar
     venta" abre este modal en vez de llamar a confirmar() directamente. */
  const [mostrarConfirmacion, setMostrarConfirmacion] = useState(false);

  /* Si esta pagina NO es la vista activa (Ionic puede dejarla montada
     fuera de pantalla en su stack), el listener global de ionBackButton
     de mas abajo no debe actuar -- evita que el botón atrás de OTRA
     pantalla quede secuestrado por esta. */
  const activoRef = useRef(false);
  useIonViewWillLeave(() => { activoRef.current = false; });

  /* Solo aplica a métodos locales (Efectivo-Local/Tarjeta-Local/etc.) —
     mismo checkbox que ModalEfectivo.js en la web, pero "canjear" queda
     fijo en false por ahora: por indicación del negocio, ningún método
     de pago debe dejar el boleto canjeado desde la venta misma — el
     canje real se hace después, al ingresar al evento. */
  const [enviarCorreo, setEnviarCorreo] = useState(true);

  /* Duna (Deuna / Banco Pichincha): la web deja elegir si el link generado
     se devuelve como código QR (para que el cliente lo escanee con su
     propio teléfono) o como link para copiar/enviar por WhatsApp — mismo
     switch "canal" que ModalPago.js (Web = QR, cualquier otro valor =
     deeplink). Por defecto QR: el operador suele vender con su propio
     dispositivo, así que lo natural es mostrarle el QR al cliente. */
  const [dunaModo, setDunaModo] = useState<'qr' | 'link'>('qr');
  const [toast, setToast] = useState('');

  /* Tarjeta física (POS en mano): número de lote y referencia del
     voucher -- obligatorios, máximo 6 dígitos cada uno. El backend
     también los valida (por si se llega a saltar esto). */
  const [tarjetaLote, setTarjetaLote] = useState('');
  const [tarjetaReferencia, setTarjetaReferencia] = useState('');

  /* Descuentos (%) que este vendedor puede aplicar a esta venta (uno solo
     por venta). El backend revalida y recalcula el total al registrar la
     compra -- aquí solo se muestra el neto y se manda `descuento:{id}`. */
  const [descuentos, setDescuentos] = useState<DescuentoVendedor[]>([]);
  const [descuentoSel, setDescuentoSel] = useState<number | null>(null);

  /* Código de descuento (el de la página de usuarios). Va en lugar del descuento de la lista: uno solo por venta. */
  const [codigoInput, setCodigoInput] = useState('');
  const [codigoAplicado, setCodigoAplicado] = useState<CodigoDescuento | null>(null);
  const [validandoCodigo, setValidandoCodigo] = useState(false);
  const [errorCodigo, setErrorCodigo] = useState('');

  /* Boleto físico (impreso de antemano) para métodos locales: 'digital' =
     flujo de siempre. 'fisico' = se escanea/teclea el código de barras de
     cada boleto impreso, se busca contra el inventario subido desde
     Admin > Evento (mismo /api/v1/boletos_fisicos que en la web) solo
     para MOSTRAR qué sección/fila-asiento trae -- no se exige que
     coincida con la localidad elegida. Los códigos viajan igual que en
     la web dentro de "codigo_boletos" del propio registraCompra. */
  const [tipoBoleto, setTipoBoleto] = useState<'digital' | 'fisico'>('fisico');
  const [codigoFisicoInput, setCodigoFisicoInput] = useState('');
  const [codigosFisicos, setCodigosFisicos] = useState<string[]>([]);
  const [seccionPorCodigo, setSeccionPorCodigo] = useState<Record<string, string>>({});
  // Fila/asiento (texto libre del inventario) de cada código escaneado --
  // solo para MOSTRAR qué número de boleto es, no se compara contra nada.
  const [filaAsientoPorCodigo, setFilaAsientoPorCodigo] = useState<Record<string, string>>({});
  const [buscandoCodigo, setBuscandoCodigo] = useState(false);
  const inputFisicoRef = useRef<HTMLInputElement>(null);

  // Resultado real (no "best-effort" silencioso) de vincular cada código
  // físico escaneado a su asiento/compra, para mostrarlo en la pantalla de
  // éxito -- ver asignarBoletosFisicosYCanjear.
  const [resumenFisico, setResumenFisico] = useState<ResultadoAsignacionFisica[]>([]);

  /* Transferencia/Depósito: igual que Modalconfirmacion.js en la web, tras
     crear la orden (queda "Pendiente") se pide el comprobante -- banco,
     número de transacción y foto -- y se adjunta con un registraPagos
     aparte (estado "Comprobar", pendiente de aprobación manual, nunca se
     autoaprueba desde la venta). */
  const [idRegistro, setIdRegistro]           = useState<number | null>(null);
  const [bancoComprobante, setBancoComprobante] = useState('');
  const [numeroTransaccion, setNumeroTransaccion] = useState('');
  const [comprobanteFile, setComprobanteFile] = useState<File | null>(null);
  const [comprobantePreview, setComprobantePreview] = useState('');
  const [comprobanteUrl, setComprobanteUrl] = useState('');
  const [subiendoComprobante, setSubiendoComprobante] = useState(false);
  const [errorComprobante, setErrorComprobante] = useState('');
  const [comprobanteAdjuntado, setComprobanteAdjuntado] = useState(false);

  /* Análisis automático del comprobante (igual que app_tickets): al elegir
     la foto se sube y se analiza con OCR para autocompletar banco/número,
     dejando los campos editables por si el operador necesita corregirlos. */
  const [analizandoOcr, setAnalizandoOcr] = useState(false);
  const [ocrResultado, setOcrResultado] = useState<OcrExtracto | null>(null);
  const [ocrError, setOcrError] = useState('');

  useEffect(() => {
    let cancelado = false;
    (async () => {
      // Se relee la sesion aca (no se usa el `staff` de arriba, calculado
      // una sola vez al montar el componente) porque el JWT dura 1h y el
      // vendedor puede llevar mas tiempo que eso en esta pantalla: sin este
      // chequeo, staffAuthHeaders() mandaba el token vencido, el backend no
      // podia decodificarlo (req.userData quedaba null) y MetodosPagoActivos
      // trataba la llamada como ANONIMA -- sin restriccion, mostrando TODOS
      // los metodos aunque el admin le hubiera asignado solo algunos. Ahora
      // obtenerStaffData() detecta el vencimiento y limpia la sesion sola.
      const staffVigente = obtenerStaffData();
      // DEBUG temporal: para ver con que usuario/perfil se esta pidiendo la
      // lista y si la sesion sigue viva en el momento exacto del fetch.
      // Quitar cuando se confirme que el filtro por usuario funciona bien.
      console.log('[Pago] cargando metodos de pago -- staff:', staffVigente, 'codigoEvento:', st.codigoEvento);
      if (!staffVigente) {
        if (!cancelado) {
          console.log('[Pago] sesion vencida o inexistente -- se redirige a /home sin cargar metodos');
          logoutStaff();
          setError('Tu sesión expiró. Vuelve a iniciar sesión.');
          navigate('/home', { replace: true });
        }
        return;
      }

      // Localidad gratis: solo el metodo Gratis (no depende de los metodos asignados al vendedor)
      if (st.gratis) {
        if (cancelado) return;
        const listaGratis = [metodoGratis(Math.max(1, Number(st.maxGratis) || 2))];
        setMetodosDisponibles(listaGratis);
        setAvisoMetodos('');
        setMetodo(FORMA_PAGO_GRATIS);
        return;
      }

      const resp = await obtenerMetodosPagoVendedor(st.codigoEvento);
      const activos = resp.data;
      console.log('[Pago] metodos que devolvio el backend (ya filtrados por usuario_metodos_pago si aplica):', activos, 'restringido:', resp.restringido);
      // No se pudieron cargar: antes se mostraban TODOS los métodos; ahora ninguno, con aviso y botón de
      // reintentar (el backend igual rechaza una venta con un método no autorizado).
      if (!resp.ok) {
        if (cancelado) return;
        setMetodosDisponibles([]);
        setMetodo('');
        setAvisoMetodos('No se pudieron cargar tus métodos de pago. Revisa tu conexión y reintenta.');
        return;
      }
      const porMetodo = new Map(activos.map(a => [a.metodo, a]));
      // Se filtra por PRESENCIA en la respuesta de metodos_pago_activos, no
      // por su flag `activo`: si el vendedor tiene métodos restringidos
      // (usuario_metodos_pago, configurado desde Editar usuario en la web)
      // el backend devuelve SOLO esos; si no tiene restricción devuelve el
      // catálogo completo (con cualquier valor de `activo` -- ese
      // interruptor global no se usa acá por ahora, para no ocultar nada
      // por una fila mal configurada). Lista vacía (falla de red/token)
      // también muestra todos, para no dejar al vendedor sin ninguna opción.
      // Con métodos asignados (restringido): SOLO esos, aunque la lista quede vacía.
      // Sin restricción: como siempre (lo que devuelve el backend; lista vacía = todos).
      const lista: MetodoItem[] = METODOS_CONFIGURABLES
        .filter(m => resp.restringido ? porMetodo.has(m.key) : (activos.length === 0 || porMetodo.has(m.key)))
        .map(m => {
          const cfg = porMetodo.get(m.key);
          const pct = cfg?.comision_porcentaje ?? m.pctDefault;
          return {
            key: m.key, label: m.label, pct, categoria: m.categoria,
            desc: pct > 0 ? `+${Math.round(pct * 100)}% comisión` : 'Sin comisión',
            // Sin dato del backend (fallo de red, o catálogo completo sin
            // codigoEvento) se asume true -- mismo default que ya usa el
            // backend cuando el evento no tiene restricción configurada.
            aplicaComisionBoleto: cfg?.aplica_comision_boleto ?? true,
          };
        });
      // DEBUG temporal: la lista final que realmente se pinta en pantalla,
      // ya cruzada con METODOS_CONFIGURABLES. Si "activos" arriba ya viene
      // restringido a 5 pero esta lista sigue mostrando mas, el problema
      // esta en este filtro (o en METODOS_CONFIGURABLES); si "activos" ya
      // viene con todos, el problema es del backend/guardado, no de la app.
      // Cortesia: solo si este usuario esta autorizado a registrarlas
      if (await puedeRegistrarCortesia(staffVigente.id as number | undefined) && !cancelado) lista.push(METODO_CORTESIA);
      console.log('[Pago] lista final mostrada al vendedor:', lista.map(m => m.key));
      if (cancelado) return;
      setMetodosDisponibles(lista);
      setAvisoMetodos(resp.restringido && lista.length === 0 ? 'No tienes métodos de pago asignados. Pídeselo al administrador.' : '');
      // Si el método que estaba elegido no está permitido, se cambia al primero permitido
      setMetodo(prev => (lista.some(x => x.key === prev) ? prev : (lista[0]?.key || '')));
    })();
    return () => { cancelado = true; };
  }, [st.codigoEvento, intentoMetodos, st.gratis, st.maxGratis]);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      const lista = await obtenerDescuentosVendedor(st.codigoEvento, staff?.id as number | undefined);
      if (cancelado) return;
      setDescuentos(lista);
      // Si el descuento elegido ya no está disponible, se cae al primero de
      // la lista (preseleccionado por defecto cuando el vendedor tiene
      // alguno disponible) -- antes quedaba en "sin descuento" y había que
      // elegirlo a mano cada vez, aunque solo hubiera una opción.
      setDescuentoSel(prev => (prev && lista.some(d => d.id === prev) ? prev : (lista[0]?.id ?? null)));
    })();
    return () => { cancelado = true; };
  }, [st.codigoEvento, staff?.id]);

  const met = metodosDisponibles?.find(x => x.key === metodo)
    ?? { key: '', label: '', pct: 0, desc: '', categoria: 'local' as CategoriaMetodo, aplicaComisionBoleto: true };
  const esLocal = met.categoria === 'local';
  const esTransferencia = met.categoria === 'transferencia';
  const esDuna = met.key === 'Duna';
  // Gratis se trata como la cortesia en los montos: todo $0.00, sin descuentos ni tarifas especiales
  const esCortesia = met.key === 'Cortesia' || met.key === FORMA_PAGO_GRATIS;
  const esGratis = met.key === FORMA_PAGO_GRATIS;
  const esQrDuna = esDuna && dunaModo === 'qr';

  /* Métodos que el backend deja "Pagado" en el mismo POST de
     /registraCompra (dinero ya en mano del vendedor) -- ahí no hay nada
     que anular al retroceder. "Efectivo" (Speed/Comnet) queda AFUERA a
     propósito: aunque su categoría es "local", el backend lo deja
     "Pendiente" (genera una factura Comnet aparte, no confirma el pago
     al momento -- ver PagoEfectivo en functionPagos.js). */
  const quedaPagadoAlInstante = ['Efectivo-Local', 'Tarjeta-Local', 'Efectivo-QR', 'Cortesia', FORMA_PAGO_GRATIS].includes(met.key);

  /* Descuento 50% (discapacidad / tercera edad): usa el precio_discapacidad de la localidad, igual que el panel web.
     Solo rebaja si ese precio es menor al normal (si la localidad lo tiene igual, no hay nada que restar y se avisa).
     Naipes: oculto por ahora (la casilla se quitó de esta pantalla).
     Cortesia: todo $0.00 y no admite descuentos ni tarifas especiales. */
  const [descDiscapacidad, setDescDiscapacidad] = useState(false);
  const precioDiscapNum = Number(st.precioDiscapacidad || 0);
  const precioNormalNum = Number(st.precio || 0);
  const discapTieneRebaja = precioDiscapNum > 0 && precioDiscapNum < precioNormalNum;
  const aplicaDiscap = descDiscapacidad && discapTieneRebaja && !esCortesia;
  const precioNum   = esCortesia ? 0 : (aplicaDiscap ? precioDiscapNum : precioNormalNum);
  const cantidadNum = Number(st.cantidad      || 1);
  const factorNum   = Math.max(1, Math.min(10, Math.floor(Number(st.factorBoletos) || 1)));
  // Precios a cobrar (paquetes): con x2, 2 entradas = 1 precio. La comision por boleto sigue siendo por entrada
  const cantidadCobro = factorNum > 1 ? Math.ceil(cantidadNum / factorNum) : cantidadNum;
  const comBoleto   = Number(st.comisionBoleto || 0);
  const ivaRate      = parseFloat((st.iva || '1.00').replace('1.', '0.'));

  /* Mismo criterio que GetValores() en TicketsWeb (CarritoLocalStorang.js):
     un descuento puede ir "sobre precio base" (el % se resta del precio
     del boleto ANTES de IVA/comisión bancaria, que se recalculan sobre ese
     precio ya reducido -- la comisión de boletería, monto fijo por boleto,
     no cambia) o "sobre precio final" (default: el % se resta recién del
     total ya armado, más abajo). Antes esta app SIEMPRE asumía "final" sin
     mirar aplica_sobre -- un descuento configurado "sobre base" mostraba un
     total con descuento en pantalla, pero el backend (que en ese modo
     confía en que el frontend ya redujo el precio) no descontaba nada: el
     cliente terminaba pagando el total bruto completo. */
  const descuentoLista = esCortesia ? null : (descuentos.find(d => d.id === descuentoSel) ?? null);
  const codigoActivo = esCortesia ? null : codigoAplicado;
  /* Descuento en uso: el código (si hay) o el de la lista. Un monto fijo (solo por código) se resta del total final. */
  const descuentoActivo: { nombre: string; porcentaje: number; esMonto: boolean; monto: number; montoPor: 'entrada' | 'compra'; aplica_sobre: 'base' | 'final' } | null =
    codigoActivo
      ? { nombre: codigoActivo.nombre, porcentaje: codigoActivo.porcentaje, esMonto: codigoActivo.tipo === 'monto', monto: codigoActivo.monto, montoPor: codigoActivo.montoPor, aplica_sobre: codigoActivo.aplica_sobre }
      : descuentoLista
        ? { nombre: descuentoLista.nombre, porcentaje: descuentoLista.porcentaje, esMonto: false, monto: 0, montoPor: 'entrada', aplica_sobre: descuentoLista.aplica_sobre }
        : null;
  const textoDescuento = descuentoActivo
    ? (descuentoActivo.esMonto
        ? `−$${descuentoActivo.monto.toFixed(2)} ${descuentoActivo.montoPor === 'compra' ? 'por compra' : 'por entrada'}`
        : `−${descuentoActivo.porcentaje}%`)
    : '';
  const aplicaSobreBase = !!descuentoActivo && !descuentoActivo.esMonto && descuentoActivo.aplica_sobre === 'base';
  const precioParaCalculo = (aplicaSobreBase && descuentoActivo)
    ? precioNum * (1 - descuentoActivo.porcentaje / 100)
    : precioNum;

  const { subtotal, comisionServicio, ivaImporte, comisionBancaria, total: totalSinExtra } =
    calcularTotalConComision(precioParaCalculo, cantidadCobro, comBoleto * factorNum, ivaRate, met.pct, met.aplicaComisionBoleto);
  // Comision adicional del evento: $ por boleto (entradas) o % del subtotal; sin IVA ni comision bancaria encima. Cortesia: $0
  const comisionExtra = esCortesia ? { monto: 0, nombre: '' } : calcularComisionExtra(st, subtotal, cantidadNum);
  const total = totalSinExtra + comisionExtra.monto;

  /* `total`: en modo "base" ya sale NETO -- va tal cual en valores.total y
     el backend no lo vuelve a tocar (RegistraCompra.controller.js confía en
     que el frontend ya lo redujo). En modo "final" (o sin descuento) sigue
     siendo el BRUTO -- el backend aplica el % él mismo sobre ese valor.
     `totalACobrar` es lo que realmente paga el cliente -- se usa para
     mostrar y para el chequeo del OCR. `montoDescuento` siempre compara
     contra el total SIN descuento, para mostrar el ahorro real en
     cualquiera de los dos modos. */
  // Monto fijo: por entrada cobrada (o una vez por compra), sin bajar de $0 -- igual que calcularDescuentoMonto del backend
  const montoFijo = descuentoActivo?.esMonto
    ? Math.max(0, Math.min(
        Math.round((descuentoActivo.monto * (descuentoActivo.montoPor === 'compra' ? 1 : cantidadCobro) + Number.EPSILON) * 100) / 100,
        Math.round((total + Number.EPSILON) * 100) / 100))
    : 0;
  const totalACobrar = aplicaSobreBase
    ? total
    : descuentoActivo?.esMonto
      ? Math.round((total - montoFijo + Number.EPSILON) * 100) / 100
      : (descuentoActivo ? aplicarDescuento(total, descuentoActivo.porcentaje).neto : total);
  const montoDescuento = (aplicaSobreBase && descuentoActivo)
    ? Math.round(((precioNum - precioParaCalculo) * cantidadCobro + Number.EPSILON) * 100) / 100
    : descuentoActivo?.esMonto
      ? montoFijo
      : (descuentoActivo ? aplicarDescuento(total, descuentoActivo.porcentaje).monto : 0);
  // Ahorro de la tarifa Dis./Ter. edad (ya viene dentro del subtotal): precio normal menos el precio rebajado, por entrada cobrada
  const ahorroDiscap = aplicaDiscap
    ? Math.round(((precioNormalNum - precioDiscapNum) * cantidadCobro + Number.EPSILON) * 100) / 100
    : 0;

  const aplicarCodigo = async () => {
    if (validandoCodigo) return;
    setValidandoCodigo(true);
    setErrorCodigo('');
    const r = await validarCodigoDescuento(codigoInput, st.codigoEvento || '', cliente?.cedula);
    setValidandoCodigo(false);
    if (!r.ok) { setErrorCodigo(r.motivo); return; }
    setCodigoAplicado(r.descuento);
    setDescuentoSel(null); // uno solo por venta: el código reemplaza al de la lista
    setCodigoInput('');
  };
  const quitarCodigo = () => { setCodigoAplicado(null); setErrorCodigo(''); };

  /* Verificación local del comprobante leído por OCR contra lo que
     debería depositarse: el backend solo avisa de posible adulteración
     de la imagen, no si el monto/banco coinciden con ESTA venta -- eso
     solo lo sabe el frontend. Tolerancia de 1 centavo por redondeo. */
  const ocrAvisos: string[] = [];
  if (ocrResultado) {
    if (typeof ocrResultado.monto === 'number' && Math.abs(ocrResultado.monto - totalACobrar) > 0.01) {
      ocrAvisos.push(
        `El monto leído en el comprobante ($${ocrResultado.monto.toFixed(2)}) no coincide con el total a cobrar ($${totalACobrar.toFixed(2)}).`
      );
    }
    const bancoDetectado = String(ocrResultado.banco_receptor || ocrResultado.banco_emisor || '').toUpperCase();
    if (bancoDetectado && !CUENTAS.some(c => bancoDetectado.includes(c.valor.toUpperCase()))) {
      ocrAvisos.push(
        `El banco detectado (${ocrResultado.banco_receptor || ocrResultado.banco_emisor}) no coincide con ninguna de nuestras cuentas registradas.`
      );
    }
  }

  /* Comprobante que se subió pero no se pudo validar automáticamente --
     el backend igual lo deja en estado "Comprobar" (aprobación manual) sin
     importar esto, pero la pantalla de éxito NO debe dar a entender que ya
     quedó aprobado: ni el ícono/título ni el texto pueden decir "venta
     exitosa"/"pago aprobado" en este caso, tiene que quedar claro que lo
     revisa contabilidad. */
  const comprobanteSospechoso = esTransferencia && comprobanteAdjuntado && (
    !!ocrError || !ocrResultado || ocrAvisos.length > 0 ||
    !!ocrResultado?.validacion?.posible_adulteracion ||
    ocrResultado?.validacion?.nivel_sospecha === 'alto'
  );

  // Disponible para cualquier método, no solo los locales.
  const esFisico = tipoBoleto === 'fisico';

  // Cuántos boletos físicos caben en esta venta -- uno por asiento elegido
  // en el mapa, o la cantidad comprada si es una localidad sin asientos
  // numerados (correlativo, sin mapa). No se pueden escanear más que esto.
  const cantidadFisicaMax = st.idSillas?.length || cantidadNum;

  // Con boleto físico (que ahora es la opción por defecto) no se puede
  // avanzar la venta sin escanear/teclear el código de cada boleto.
  const faltanCodigosFisicos = esFisico && codigosFisicos.length < cantidadFisicaMax;

  // Tarjeta física (POS en mano): número de lote y referencia
  // obligatorios, máximo 6 dígitos cada uno.
  const esTarjetaFisica = metodo === 'Tarjeta-Local';
  const DIGITOS_TARJETA = /^\d{1,6}$/;
  const faltanDatosTarjetaFisica = esTarjetaFisica
    && (!DIGITOS_TARJETA.test(tarjetaLote) || !DIGITOS_TARJETA.test(tarjetaReferencia));

  /* Arranque limpio en CADA entrada a esta pantalla -- Ionic puede
     reactivar una instancia que ya estaba en su stack en vez de montar
     una nueva, así que sin esto el "fase" (venta ya registrada), los
     códigos de boleto físico escaneados, el comprobante adjuntado, etc.
     de la venta ANTERIOR seguían apareciendo en la siguiente. No se
     toca `metodo`/`metodosDisponibles` (mismo evento, mismos métodos
     disponibles -- conservar la elección no es un bug) ni la carga de
     descuentos (la maneja su propio efecto). */
  useIonViewWillEnter(() => {
    activoRef.current = true;
    setCargando(false);
    setError('');
    setUrlPago('');
    setFase('seleccion');
    setEnviarCorreo(true);
    setDunaModo('qr');
    setToast('');
    setTarjetaLote('');
    setTarjetaReferencia('');
    setDescuentoSel(null);
    setDescDiscapacidad(false);
    setCodigoInput('');
    setCodigoAplicado(null);
    setErrorCodigo('');
    setValidandoCodigo(false);
    setTipoBoleto('fisico');
    setCodigoFisicoInput('');
    setCodigosFisicos([]);
    setSeccionPorCodigo({});
    setFilaAsientoPorCodigo({});
    setBuscandoCodigo(false);
    setIdRegistro(null);
    setBancoComprobante('');
    setNumeroTransaccion('');
    setComprobanteFile(null);
    setComprobantePreview('');
    setComprobanteUrl('');
    setSubiendoComprobante(false);
    setErrorComprobante('');
    setComprobanteAdjuntado(false);
    setAnalizandoOcr(false);
    setOcrResultado(null);
    setOcrError('');
    setMostrarConfirmacion(false);
    setAlertaAnular(null);
    setErrorAnular('');
  });

  const idRegistroRef = useRef<number | null>(null);
  useEffect(() => { idRegistroRef.current = idRegistro; }, [idRegistro]);

  /* Retroceder con una orden ya creada pero SIN pagar (pasarela/Duna/
     Payphone con el link todavía sin cobrar, o Transferencia/Depósito
     esperando el comprobante) pide confirmar que se anule -- así los
     asientos quedan libres para volver a elegirlos en la misma visita.
     Métodos locales (efectivo/tarjeta en mano) ya quedan "Pagado" desde
     que se registran, así que ahí no hay nada que anular. */
  const [alertaAnular, setAlertaAnular] = useState<{ id: number } | null>(null);
  const [errorAnular, setErrorAnular]   = useState('');
  const [anulando, setAnulando]         = useState(false);

  const anularYVolver = async (id: number) => {
    setAnulando(true);
    try {
      const { data } = await axios.post(`${URL_BASE}/anularCompraPendiente`, {
        id, id_usuario: cliente?.id || 0, id_operador: staff?.id || 0,
      }, { headers: API_HDR });
      if (data?.success) {
        setToast('Compra anulada. Los asientos quedaron libres para elegir de nuevo.');
        navigate(-1);
      } else {
        // El backend solo anula si sigue en "Pendiente" -- si ya está
        // Pagada/Comprobar, rechaza y este es el aviso de "no se puede".
        setErrorAnular(
          data?.message || 'Esta compra ya no se puede anular -- puede que ya haya sido pagada o confirmada.'
        );
      }
    } catch {
      setErrorAnular('Error de conexión al anular la compra. Intenta de nuevo o revisa el detalle desde Buscar.');
    } finally {
      setAnulando(false);
    }
  };

  /* Con la venta ya registrada (fase !== 'seleccion') el botón atrás
     visible se oculta (ver IonBackButton más abajo), pero el botón atrás
     FÍSICO/hardware de Android no pasa por ahí. Sin interceptarlo, volvía
     a Localidad con su selección de asientos ya vendida/reservada, dejando
     "agregar más asientos" a la MISMA orden ya cerrada. Mientras la fase
     sea 'seleccion' se deja el comportamiento normal (vuelve a Localidad
     para elegir otro asiento antes de pagar).

     Una vez generada la venta, retroceder queda invalidado (no hace nada):
     - Si la orden quedó PENDIENTE (pasarela/Transferencia/Efectivo-Comnet
       sin confirmar todavía) se avisa que retroceder la anula, en vez de
       dejarla huérfana ocupando el asiento para siempre -- este caso SÍ
       navega, pero recién si el vendedor confirma el aviso.
     - Si ya quedó pagada (métodos locales) o todavía se está generando
       (fase 'procesando', antes de que exista idRegistro), el botón atrás
       no hace absolutamente nada -- para salir hay que usar el botón
       "Vender otra entrada" a propósito, no queda forma de "regresar". */
  useEffect(() => {
    const handler = (ev: Event) => {
      if (!activoRef.current || faseRef.current === 'seleccion') return;
      const id = idRegistroRef.current;
      const cb = (id && !quedaPagadoAlInstante)
        ? () => setAlertaAnular({ id })
        : () => {};
      (ev as CustomEvent<{ register: (priority: number, cb: () => void) => void }>)
        .detail.register(10, cb);
    };
    document.addEventListener('ionBackButton', handler);
    return () => document.removeEventListener('ionBackButton', handler);
  }, [quedaPagadoAlInstante]);

  /* Busca un código en el inventario de boletos físicos de este evento
     (subido desde Admin > Evento en la web). El boleto impreso es el que
     manda -- no se compara contra el asiento elegido en el mapa, solo se
     guarda su sección y su fila/asiento (número de boleto) para mostrarlo
     y para descontarlo del inventario al confirmar la venta. */
  const buscarBoletoFisico = async (codigo: string) => {
    if (!st.codigoEvento) return;
    setBuscandoCodigo(true);
    try {
      const { data } = await axios.get(`${URL_BASE}/boletos_fisicos/buscar`, {
        headers: API_HDR,
        params: { codigoEvento: st.codigoEvento, codigo_barras: codigo },
      });
      if (data?.success && Array.isArray(data.data) && data.data.length >= 1) {
        // Si en CUALQUIERA de las secciones donde existe este código ya
        // está Vendido/Anulado, se rechaza de una -- desde acá no hay forma
        // de saber a cuál sección corresponde el impreso que el vendedor
        // tiene en mano, así que se prefiere el falso positivo ocasional a
        // vender el mismo código físico dos veces (antes esto no se
        // revisaba: el código se aceptaba igual y el rechazo real recién
        // pasaba en el backend DESPUÉS de cobrar, en silencio).
        const yaUsado = data.data.find((f: { estado?: string }) => f.estado && f.estado !== 'Disponible');
        if (yaUsado) {
          quitarCodigoFisico(codigo);
          const motivo = yaUsado.estado === 'Anulado' ? 'fue anulado' : 'ya fue vendido';
          setToast(`Este código ${motivo}${yaUsado.id_registraCompra ? ` (compra #${yaUsado.id_registraCompra})` : ''} -- no se puede reutilizar.`);
          return;
        }
        if (data.data.length === 1) {
          const f = data.data[0];
          setSeccionPorCodigo(prev => ({ ...prev, [codigo]: f.seccion }));
          setFilaAsientoPorCodigo(prev => ({ ...prev, [codigo]: f.fila_asiento || '' }));
          setToast(`Boleto encontrado: ${f.seccion}${f.fila_asiento ? ' · ' + f.fila_asiento : ''}`);
        } else {
          setToast(`Ese código existe en ${data.data.length} secciones -- se agrega igual, sin descontar del inventario.`);
        }
      } else {
        setToast('No se encontró ese código en el inventario -- se agrega igual.');
      }
    } catch {
      // Silencioso: el código igual queda agregado a la venta.
    } finally {
      setBuscandoCodigo(false);
    }
  };

  const agregarCodigoFisico = (codigoDirecto?: string) => {
    const codigo = (codigoDirecto ?? codigoFisicoInput).trim();
    if (!codigo) return;
    setCodigoFisicoInput('');
    if (codigosFisicos.includes(codigo)) return;
    if (codigosFisicos.length >= cantidadFisicaMax) {
      setToast(`Ya escaneaste los ${cantidadFisicaMax} boleto${cantidadFisicaMax > 1 ? 's' : ''} de esta venta.`);
      return;
    }
    setCodigosFisicos(prev => [...prev, codigo]);
    buscarBoletoFisico(codigo);
  };

  /* Auto-envío al dejar de escribir: los lectores de código de barras
     "escriben" el código carácter por carácter y casi siempre mandan
     Enter al terminar (eso ya lo cubre el onKeyDown del input, dispara
     al toque). Este temporizador es el respaldo para lectores que NO
     mandan Enter: si no entra ningún carácter nuevo en 600ms, se agrega
     solo. No molesta al tecleo manual -- una pausa de más de medio
     segundo entre letras al escribir a mano es rara. */
  useEffect(() => {
    if (tipoBoleto !== 'fisico' || !codigoFisicoInput.trim()) return;
    const temporizador = setTimeout(() => agregarCodigoFisico(), 600);
    return () => clearTimeout(temporizador);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codigoFisicoInput, tipoBoleto]);

  /* Autoenfoca el campo apenas se elige "Físico", para poder escanear de
     inmediato sin tener que tocar el input primero. */
  useEffect(() => {
    if (tipoBoleto !== 'fisico') return;
    const t = setTimeout(() => inputFisicoRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [tipoBoleto]);

  /* Escaneo con la cámara del celular (@capacitor-mlkit/barcode-scanning) --
     complementa al lector de código de barras por teclado y al tecleo
     manual, que ya funcionan sin esto. */
  const escanearConCamara = async () => {
    const resultado = await escanearBoletoFisico();
    if (resultado.ok && resultado.codigo) {
      agregarCodigoFisico(resultado.codigo);
    } else if (resultado.mensaje) {
      setToast(resultado.mensaje);
    }
  };

  const quitarCodigoFisico = (codigo: string) => {
    setCodigosFisicos(prev => prev.filter(c => c !== codigo));
    setSeccionPorCodigo(prev => {
      const next = { ...prev };
      delete next[codigo];
      return next;
    });
    setFilaAsientoPorCodigo(prev => {
      const next = { ...prev };
      delete next[codigo];
      return next;
    });
  };

  /* Marca en el inventario los códigos que matchearon una sola sección y
     canjea la compra completa (el boleto impreso ya es la prueba de
     entrada). Best-effort tras registrar la venta: si algo falla aquí no
     se revierte la venta ya hecha. */
  /* omitirCanje: la transferencia queda "Pendiente" hasta que se apruebe
     el depósito -- el boleto físico igual se reserva/asigna en el
     inventario (para que nadie más lo venda), pero el canje (marcar la
     entrada como usada) se deja para cuando se apruebe el pago, no antes. */
  /* Para localidades correlativas (sin mapa de asientos) st.idSillas viene
     vacío -- el backend recién resuelve qué localidades_items.id se usaron
     DESPUÉS de crear la compra (los guarda en
     registraCompra.info_concierto[].id_sillas, ver VincularReservasACompra
     en RegistraCompra.controller.js). Se hace un fetch de vuelta para
     poder reemplazar el QR igual que en localidades con mapa de asientos. */
  const obtenerAsientosCorrelativo = async (idRegistraCompra: number): Promise<number[]> => {
    try {
      const { data } = await axios.post(`${URL_BASE}/listarRegistros`, {}, {
        headers: API_HDR, params: { id_registro: idRegistraCompra },
      });
      const fila = Array.isArray(data?.data) ? data.data[0] : null;
      const idSillas = fila?.info_concierto?.[0]?.id_sillas;
      return Array.isArray(idSillas) ? idSillas.map(Number).filter((n) => n > 0) : [];
    } catch {
      return [];
    }
  };

  const asignarBoletosFisicosYCanjear = async (idRegistraCompra: number, omitirCanje = false) => {
    const idOperador = staff?.id || 0;
    // Empareja cada código con el asiento reservado en el MISMO orden en
    // que se escanearon (1ro con 1ro, 2do con 2do...). Para correlativo
    // (sin mapa de asientos elegido a mano) se resuelven los asientos que
    // el backend acaba de asignar recién ahora, ya con la compra creada.
    const asientos = st.idSillas?.length ? st.idSillas : await obtenerAsientosCorrelativo(idRegistraCompra);
    const esCorrelativo = !st.idSillas?.length;
    const resumen: ResultadoAsignacionFisica[] = [];
    for (let i = 0; i < codigosFisicos.length; i++) {
      const codigo = codigosFisicos[i];
      const seccion = seccionPorCodigo[codigo];
      const etiqueta = esCorrelativo
        ? `Boleto correlativo N.º ${i + 1}`
        : formatearEtiquetaAsiento(st.sillasSeleccionadas?.[i] ?? null);
      if (!seccion) {
        // Sin sección resuelta en el inventario, no hay a qué fila asignarlo.
        resumen.push({ codigo, ok: false, mensaje: 'No se encontró en el inventario de boletos físicos.', etiqueta });
        continue;
      }
      const idAsiento = asientos[i];
      try {
        const { data } = await axios.post(`${URL_BASE}/boletos_fisicos/asignar`, {
          codigoEvento: st.codigoEvento, seccion, codigo_barras: codigo,
          id_registraCompra: idRegistraCompra, id_operador: idOperador,
          ...(idAsiento ? { id_localidades_items: idAsiento } : {}),
        }, { headers: API_HDR });
        resumen.push({
          codigo,
          ok: !!data?.success,
          mensaje: data?.message || (data?.success ? 'Vinculado correctamente.' : 'No se pudo vincular.'),
          etiqueta,
        });
      } catch {
        resumen.push({ codigo, ok: false, mensaje: 'Error de conexión al vincular este boleto.', etiqueta });
      }
    }
    // A diferencia del "best-effort" de antes (que tragaba cualquier error
    // en silencio y siempre mostraba éxito), esto se guarda para avisarle
    // al vendedor cuáles boletos físicos SÍ quedaron vinculados y cuáles no
    // -- ver el resumen en la pantalla de "Venta registrada".
    setResumenFisico(resumen);
    if (omitirCanje) return;
    try {
      await axios.post(`${URL_BASE}/canje_boleto`, {
        id_registraCompra: idRegistraCompra, canjeado: 'CANJEADO', id_operador: idOperador, id_usuario: cliente?.id || 0,
      }, { headers: API_HDR });
    } catch { /* best-effort */ }
  };

  const confirmar = async () => {
    if (!cliente) { setError('Falta el cliente de la venta.'); return; }
    if (faltanCodigosFisicos) {
      setError('Escanea el código de todos los boletos físicos antes de registrar la venta.');
      return;
    }
    if (faltanDatosTarjetaFisica) {
      setError('Ingresa el número de lote y la referencia de la tarjeta (máximo 6 dígitos cada uno).');
      return;
    }
    setCargando(true);
    setError('');
    // Pantalla de "Procesando…" con una duración mínima -- en métodos
    // locales el POST resuelve casi al instante y antes se saltaba
    // directo a "Venta registrada" sin transición, sintiéndose abrupto.
    // Se aplica igual para todos los métodos de pago.
    setFase('procesando');
    const inicioRegistro = Date.now();
    const DURACION_MINIMA_MS = 2000;
    try {
      const payload = {
        id_usuario:  cliente.id || 0,
        id_operador: staff?.id || 0,
        cedula:      cliente.cedula || '',
        email:       cliente.email || '',
        forma_pago:  metodo,
        canal:       esQrDuna ? 'Web' : 'App Ventas',
        concierto: [{
          nombreConcierto:     st.nombreEvento    || '',
          id_localidad:        st.idLocalidad,
          idespaciolocalida:   st.idPrecio        || 0,
          CODIGEVENTO:         st.codigoEvento    || '',
          cantidad:            st.cantidad        || 1,
          // x2: el backend arma las entradas como paquetes x factor (y valida sillas de a pares por mesa)
          cantidad_paquetes:   cantidadCobro,
          factor_boletos:      factorNum,
          ...(st.modalidadCodigo ? { modalidad_codigo: st.modalidadCodigo } : {}),
          localidad_nombre:    st.localidadNombre || '',
          localidad_precio:    precioNum,
          comision_por_boleto: comisionServicio.toFixed(2),
          iva:                 ivaImporte.toFixed(2),
          discapacida:         aplicaDiscap,
          menor:               false,
          id_sillas:           st.idSillas        || [],
        }],
        valores: {
          // Si el descuento aplica sobre precio final (default o sin
          // descuento): total = bruto, el backend aplica el % y guarda el
          // neto. Si aplica sobre precio base: total ya sale neto desde acá
          // (ver aplicaSobreBase arriba) y el backend NO lo vuelve a tocar.
          total:             total.toFixed(2),
          comision:          comisionServicio.toFixed(2),
          subtotal:          subtotal.toFixed(2),
          comision_bancaria: comisionBancaria.toFixed(2),
          description:       st.localidadNombre || '',
          iva:               ivaImporte.toFixed(2),
          comision_extra:        comisionExtra.monto.toFixed(2),
          comision_extra_nombre: comisionExtra.nombre,
        },
        // Descuento marcado por el vendedor (uno por venta). El backend
        // revalida (autorización + evento) y recalcula total_pago.
        // Con código de descuento va { codigo } (el backend valida vigencia, usos y cédula); si no, el de la lista { id }.
        ...(!esCortesia && codigoAplicado
          ? { descuento: { codigo: codigoAplicado.codigo } }
          : (descuentoSel && !esCortesia ? { descuento: { id: descuentoSel } } : {})),
        // Cortesia ($0.00): el backend deja todo en 0, valida el permiso y no admite descuentos
        // (Gratis va con su propio metodo: sin la marca de cortesia)
        ...(esCortesia && !esGratis ? { cortesia: true } : {}),
        // Tarjeta física (POS en mano): número de lote y referencia del
        // voucher. El backend también los exige/valida para este método.
        ...(esTarjetaFisica ? { tarjeta_lote: tarjetaLote, tarjeta_referencia: tarjetaReferencia } : {}),
        transaccion: '',
        // "codigo_boletos" ya es una columna existente de registraCompra --
        // misma que llena ModalEfectivo.js en la web con su campo "Agregar
        // Boletos". Va siempre (vacío para digital, sin efecto).
        codigo_boletos: codigosFisicos,
        // Solo se canjea de una en métodos locales (el dinero ya está en
        // mano al registrar la compra). En gateway/Duna/transferencia el
        // pago todavía no está confirmado en este punto -- el boleto
        // físico igual queda reservado/asignado en el inventario, pero el
        // canje se deja para cuando el pago se confirme (misma lógica que
        // ya existía: "canjear" nunca se manda salvo esLocal).
        ...(esLocal ? { canjear: esFisico, enviar_correo: enviarCorreo } : {}),
      };

      const { data } = await axios.post(`${URL_BASE}/registraCompra`, payload, { headers: hdrVendedor() });

      const restante = DURACION_MINIMA_MS - (Date.now() - inicioRegistro);
      if (restante > 0) await new Promise(r => setTimeout(r, restante));

      if (data.success || data.idRegistro) {
        if (data.url) setUrlPago(data.url);
        // Se guarda para TODOS los métodos (antes solo para Transferencia)
        // -- lo usa el back físico/hardware para saber qué orden anular si
        // se retrocede antes de que quede confirmada como pagada.
        if (data.idRegistro) setIdRegistro(data.idRegistro);
        if (esFisico && data.idRegistro) {
          await asignarBoletosFisicosYCanjear(data.idRegistro, !esLocal);
        }
        if (esTransferencia && data.idRegistro) {
          // La orden queda "Pendiente" en el backend -- se pide el
          // comprobante antes de dar la venta por terminada.
          setFase('comprobante');
        } else {
          setFase('exito');
          // En modo QR el "url" es la imagen del código, no una página
          // navegable -- no tiene sentido abrirla en el navegador del
          // operador, solo mostrarla para que el cliente la escanee.
          if (data.url && !esQrDuna) window.open(data.url, '_system');
        }
      } else {
        setFase('seleccion');
        setError(data.message ?? 'No se pudo registrar la venta. Intenta de nuevo.');
      }
    } catch (err: unknown) {
      setFase('seleccion');
      if (esSesionVencida(err)) { logoutStaff(); navigate('/home', { replace: true }); return; }
      setError(
        axios.isAxiosError(err) && err.response?.data?.message
          ? err.response.data.message
          : 'Error de conexión. Verifica tu internet e intenta de nuevo.'
      );
    } finally {
      setCargando(false);
    }
  };

  /* Copia con fallback: navigator.clipboard funciona en el WebView de
     Capacitor (contexto seguro localhost), pero en Android viejos o si
     la API no está disponible se usa un <textarea> temporal. */
  const copiarLink = async () => {
    if (!urlPago) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(urlPago);
      } else {
        const ta = document.createElement('textarea');
        ta.value = urlPago;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setToast('Link de pago copiado.');
    } catch {
      setToast('No se pudo copiar el link.');
    }
  };

  /* Normaliza el celular del cliente a formato internacional de Ecuador
     (593 + número sin cero inicial), tolerando espacios, guiones,
     prefijo +593 o 09xxxxxxxx. */
  const celularWhatsapp = (raw?: string): string => {
    let d = (raw || '').replace(/\D/g, '');
    if (d.startsWith('593')) d = d.slice(3);
    d = d.replace(/^0+/, '');
    return d ? `593${d}` : '';
  };

  const mensajePago = () =>
    `Hola${cliente?.nombreCompleto ? ' ' + cliente.nombreCompleto.split(' ')[0] : ''}, ` +
    `aquí tienes el link para completar el pago de tu entrada a ` +
    `${st.nombreEvento || 'el evento'}: ${urlPago}`;

  /* WhatsApp directo al número del cliente. wa.me es el esquema oficial
     y en Android abre la app de WhatsApp con el chat de ese número ya
     seleccionado. '_system' hace que Capacitor lo abra fuera del WebView. */
  const enviarPorWhatsapp = () => {
    if (!urlPago) return;
    // El 0999999999 es de relleno (puede ser de otra persona): no se le escribe
    const numero = esCelularGenerico(cliente?.movil) ? '' : celularWhatsapp(cliente?.movil);
    if (!numero) { setToast('El cliente no tiene celular registrado.'); return; }
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(mensajePago())}`, '_system');
  };

  /* Hoja de compartir nativa de Android (@capacitor/share): permite
     mandar el link por cualquier app (WhatsApp a otro contacto, Telegram,
     correo, copiar, etc.). Si el usuario cancela, no se muestra error. */
  const compartirLink = async () => {
    if (!urlPago) return;
    try {
      await sinBloqueo(() => Share.share({
        title: 'Link de pago',
        text: mensajePago(),
        url: urlPago,
        dialogTitle: 'Compartir link de pago',
      }));
    } catch (e) {
      if (e instanceof Error && /cancel/i.test(e.message)) return;
      setToast('No se pudo abrir el menú de compartir.');
    }
  };

  const elegirComprobante = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setComprobanteFile(file);
    setComprobantePreview(file ? URL.createObjectURL(file) : '');
    setComprobanteUrl('');
    setOcrResultado(null);
    setOcrError('');
    if (file) analizarComprobante(file);
  };

  const analizarComprobante = async (file: File) => {
    setAnalizandoOcr(true);
    setOcrError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const { data: subida } = await axios.post(URL_UPLOAD_IMG, form);
      if (!subida?.success || !subida?.url) {
        setOcrError('No se pudo subir la imagen para analizarla. Completa los datos manualmente.');
        return;
      }
      setComprobanteUrl(subida.url);

      const { data: ocrResp } = await axios.post(URL_OCR_COMPROBANTE,
        { url_imagen: subida.url, request_id: String(Date.now()), guardar_bd: false },
        { headers: { 'Content-Type': 'application/json' } });

      if (!ocrResp?.success && !ocrResp?.estado) {
        setOcrError('No se pudo analizar la imagen automáticamente. Completa los datos manualmente.');
        return;
      }

      const extraido: OcrExtracto = ocrResp.data ?? {};
      setOcrResultado(extraido);

      const numero = String(extraido.numero_comprobante || extraido.referencia || '').trim();
      if (numero) setNumeroTransaccion(numero);

      const bancoDetectado = String(extraido.banco_receptor || extraido.banco_emisor || '').toUpperCase();
      if (bancoDetectado.includes('PICHINCHA')) setBancoComprobante('Pichincha');
      else if (bancoDetectado.includes('GUAYAQUIL')) setBancoComprobante('Guayaquil');
    } catch {
      setOcrError('No se pudo analizar la imagen automáticamente. Completa los datos manualmente.');
    } finally {
      setAnalizandoOcr(false);
    }
  };

  const subirComprobante = async () => {
    if (!bancoComprobante) { setErrorComprobante('Selecciona el banco.'); return; }
    if (!numeroTransaccion.trim()) { setErrorComprobante('Ingresa el número de comprobante o transacción.'); return; }
    if (!comprobanteFile) { setErrorComprobante('Toma o selecciona una foto del comprobante.'); return; }
    if (!idRegistro) { setErrorComprobante('No se encontró el registro de la venta.'); return; }

    setSubiendoComprobante(true);
    setErrorComprobante('');
    try {
      // Si ya se subió al analizar con OCR, se reutiliza esa misma URL en
      // vez de volver a subir la misma foto dos veces.
      let urlImagen = comprobanteUrl;
      if (!urlImagen) {
        const form = new FormData();
        form.append('file', comprobanteFile);
        const { data: subida } = await axios.post(URL_UPLOAD_IMG, form);
        if (!subida?.success || !subida?.url) {
          setErrorComprobante('No se pudo subir la imagen del comprobante. Intenta de nuevo.');
          return;
        }
        urlImagen = subida.url;
      }

      const payload = {
        id: idRegistro,
        id_usuario:  cliente?.id || 0,
        id_operador: staff?.id || 0,
        forma_pago:  metodo,
        cedula:      cliente?.cedula || '',
        banco:       bancoComprobante,
        bancos:      bancoComprobante,
        link_comprobante: urlImagen,
        numeroTransaccion: numeroTransaccion.trim(),
        estado:      'Comprobar',
        total_pago:  total.toFixed(2),
      };
      const { data } = await axios.post(`${URL_BASE}/registraPagos`, payload, { headers: hdrVendedor() });
      if (data.success) {
        setComprobanteAdjuntado(true);
        setFase('exito');
      } else {
        setErrorComprobante(data.message ?? 'No se pudo registrar el comprobante. Intenta de nuevo.');
      }
    } catch (err: unknown) {
      if (esSesionVencida(err)) { logoutStaff(); navigate('/home', { replace: true }); return; }
      setErrorComprobante('Error de conexión al subir el comprobante.');
    } finally {
      setSubiendoComprobante(false);
    }
  };

  const omitirComprobante = () => setFase('exito');

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar className="pago-toolbar">
          {fase === 'seleccion' && (
            <IonButtons slot="start">
              <IonBackButton defaultHref="/dashboard/vender" text="" />
            </IonButtons>
          )}
          <IonTitle>
            {fase === 'exito' ? (comprobanteSospechoso ? 'Comprobante en revisión' : 'Venta registrada')
              : fase === 'comprobante' ? 'Comprobante de depósito'
              : fase === 'procesando' ? 'Procesando…'
              : 'Confirmar venta'}
          </IonTitle>
        </IonToolbar>
      </IonHeader>

      <IonContent className="pago-content">

        {fase === 'procesando' && (
          <div className="pago-exito pago-procesando">
            <IonSpinner name="crescent" className="pago-procesando-spinner" />
            <h2>Procesando tu venta…</h2>
            <p>Esto toma solo un momento.</p>
          </div>
        )}

        {fase === 'exito' && (
          <div className="pago-exito">
            <IonIcon icon={comprobanteSospechoso ? warningOutline : checkmarkCircleOutline}
              className={comprobanteSospechoso ? 'pago-exito-icon pago-exito-icon-aviso' : 'pago-exito-icon'} />
            <h2>{comprobanteSospechoso ? 'Comprobante en revisión' : '¡Venta registrada!'}</h2>
            {!quedaPagadoAlInstante && !comprobanteSospechoso && (
              <p className="pago-exito-nota">
                Los boletos se generarán y los asientos se asignarán automáticamente en cuanto se confirme el pago
                (puede tardar unos minutos). Al cliente también le llegarán las entradas digitales a su correo.
              </p>
            )}
            {esLocal && !esFisico && (
              <p>La entrada quedó pagada. {enviarCorreo ? 'Se envió al correo del cliente.' : ''}</p>
            )}
            {esFisico && esLocal && (
              <p>Entrada(s) física(s) registrada(s) y canjeada(s). {enviarCorreo ? 'También se envió al correo del cliente.' : ''}</p>
            )}
            {esFisico && !esLocal && !esTransferencia && (
              <p>Boleto(s) físico(s) registrado(s) y reservado(s). Se canjeará(n) al confirmarse el pago.</p>
            )}
            {met.categoria === 'gateway' && !esQrDuna && (
              <p>Comparte el link de pago con el cliente para que complete el pago con tarjeta.</p>
            )}
            {esQrDuna && (
              <p>Pide al cliente que escanee este código QR con la app de Deuna o de su banco para completar el pago.</p>
            )}
            {esTransferencia && esFisico && (
              <p>Boleto(s) físico(s) reservado(s) -- se canjeará(n) recién cuando se apruebe el depósito.</p>
            )}

            {esFisico && resumenFisico.length > 0 && (
              <div className="resumen-fisico-card">
                <h3 className="resumen-fisico-titulo">
                  <IonIcon icon={resumenFisico.every(r => r.ok) ? checkmarkCircleOutline : warningOutline} />
                  Vinculación de boletos físicos
                </h3>
                {resumenFisico.map(r => (
                  <div key={r.codigo} className={`resumen-fisico-fila ${r.ok ? 'resumen-fisico-ok' : 'resumen-fisico-error'}`}>
                    <span className="resumen-fisico-codigo">{r.codigo}{r.etiqueta ? ` · ${r.etiqueta}` : ''}</span>
                    <span className="resumen-fisico-detalle">{r.ok ? 'Vinculado' : r.mensaje}</span>
                  </div>
                ))}
                {resumenFisico.some(r => !r.ok) && (
                  <p className="resumen-fisico-aviso">
                    Corrige los boletos marcados desde "Ver compra" antes de entregarlos al cliente.
                  </p>
                )}
              </div>
            )}

            {esTransferencia && comprobanteAdjuntado && comprobanteSospechoso && (
              <p className="pago-exito-aviso-texto">
                No pudimos validar el comprobante automáticamente (dato faltante, monto/banco que no coincide, o
                imagen poco clara). La compra va a quedar en proceso hasta que el departamento de contabilidad
                revise y apruebe el depósito o la transferencia.
              </p>
            )}
            {esTransferencia && comprobanteAdjuntado && !comprobanteSospechoso && (
              <p>El comprobante quedó adjunto y la venta pendiente de aprobación manual.</p>
            )}
            {esTransferencia && !comprobanteAdjuntado && (
              <p>La venta quedó pendiente de aprobación hasta confirmar el depósito. Comparte estos datos con el cliente y adjunta el comprobante después desde el detalle de la compra:</p>
            )}
            {esTransferencia && !comprobanteAdjuntado && (
              <div className="cuentas-lista">
                {CUENTAS.map(c => (
                  <div key={c.banco} className="cuenta-item">
                    <span className="cuenta-banco">{c.banco} · {c.tipo}</span>
                    <span className="cuenta-num">Cuenta: {c.cuenta}</span>
                    <span className="cuenta-ruc">RUC: {c.ruc}</span>
                  </div>
                ))}
              </div>
            )}

            {esQrDuna && urlPago && (
              <div className="duna-qr-wrap">
                <img src={urlPago} alt="Código QR de pago Duna" className="duna-qr-img" />
              </div>
            )}

            {urlPago && !esQrDuna && (
              <IonButton className="btn-ir-pago" href={urlPago} target="_blank">
                <IonIcon icon={openOutline} slot="start" />
                Abrir link de pago
              </IonButton>
            )}

            {urlPago && !esQrDuna && (
              <div className="link-acciones-fila">
                <IonButton fill="outline" size="small" className="btn-link-accion" onClick={enviarPorWhatsapp}>
                  <IonIcon icon={logoWhatsapp} slot="start" />
                  WhatsApp al cliente
                </IonButton>
                <IonButton fill="outline" size="small" className="btn-link-accion" onClick={compartirLink}>
                  <IonIcon icon={shareSocialOutline} slot="start" />
                  Compartir
                </IonButton>
                <IonButton fill="outline" size="small" className="btn-link-accion" onClick={copiarLink}>
                  <IonIcon icon={copyOutline} slot="start" />
                  Copiar link
                </IonButton>
              </div>
            )}
            {idRegistro && (
              <IonButton expand="block" className="btn-confirmar"
                onClick={() => navigate(`/detalle-compra/${idRegistro}`)}>
                <IonIcon icon={receiptOutline} slot="start" />
                Ver compra
              </IonButton>
            )}
            <IonButton fill="outline" className="btn-volver-inicio"
              onClick={() => navigate('/dashboard/vender', { replace: true })}>
              Vender otra entrada
            </IonButton>
          </div>
        )}

        {fase === 'comprobante' && (
          <div className="pago-container">
            <div className="pago-card">
              <h3 className="pago-card-title">
                <IonIcon icon={receiptOutline} /> Comprobante del depósito
              </h3>
              <p className="comprobante-intro">
                La orden quedó registrada como pendiente. Adjunta el comprobante para que quede lista para aprobación,
                o continúa sin él y súbelo después desde el detalle de la compra.
              </p>

              <div className="cuentas-lista">
                {CUENTAS.map(c => (
                  <div key={c.banco} className="cuenta-item">
                    <span className="cuenta-banco">{c.banco} · {c.tipo}</span>
                    <span className="cuenta-num">Cuenta: {c.cuenta}</span>
                    <span className="cuenta-ruc">RUC: {c.ruc}</span>
                  </div>
                ))}
              </div>

              <div className="comprobante-campo">
                <label>Banco del depósito/transferencia</label>
                <div className="duna-modo-row">
                  {CUENTAS.map(c => (
                    <div key={c.valor}
                      className={`duna-modo-item ${bancoComprobante === c.valor ? 'duna-modo-sel' : ''}`}
                      onClick={() => setBancoComprobante(c.valor)}>
                      <span>{c.banco.replace('Banco ', '')}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="comprobante-campo">
                <label htmlFor="numTransaccion">Número de comprobante / transacción</label>
                <input
                  id="numTransaccion"
                  className="comprobante-input"
                  type="text"
                  inputMode="numeric"
                  placeholder="Ej. 000123456"
                  value={numeroTransaccion}
                  onChange={(e) => setNumeroTransaccion(e.target.value)}
                />
              </div>

              <div className="comprobante-campo">
                <label>Foto del comprobante</label>
                <p className="comprobante-hint-compartir">
                  Sube el comprobante que genera la opción "Compartir" del banco o de Deuna, no una captura de pantalla —
                  ese trae toda la información necesaria (banco, monto, número de comprobante) y es más fácil de leer automáticamente.
                </p>
                <label className="btn-adjuntar-foto" htmlFor="fotoComprobante">
                  <IonIcon icon={comprobantePreview ? cloudUploadOutline : cameraOutline} />
                  {comprobantePreview ? 'Cambiar foto' : 'Tomar o elegir foto'}
                </label>
                <input
                  id="fotoComprobante"
                  className="comprobante-input-file"
                  type="file"
                  accept="image/*"
                  onChange={elegirComprobante}
                />
                {comprobantePreview && (
                  <img src={comprobantePreview} alt="Comprobante" className="comprobante-preview" />
                )}

                {analizandoOcr && (
                  <div className="ocr-analizando">
                    <IonSpinner name="crescent" />
                    <span>Analizando comprobante…</span>
                  </div>
                )}

                {!analizandoOcr && ocrError && (
                  <p className="ocr-error"><IonIcon icon={warningOutline} /> {ocrError}</p>
                )}

                {!analizandoOcr && ocrResultado && (
                  <div className="ocr-panel">
                    <div className="ocr-panel-titulo">
                      <IonIcon icon={sparklesOutline} /> Datos detectados automáticamente
                    </div>
                    {(ocrResultado.numero_comprobante || ocrResultado.referencia) && (
                      <div className="ocr-dato"><span>N° comprobante</span><span>{ocrResultado.numero_comprobante || ocrResultado.referencia}</span></div>
                    )}
                    {typeof ocrResultado.monto === 'number' && (
                      <div className="ocr-dato"><span>Monto</span><span>${ocrResultado.monto.toFixed(2)}</span></div>
                    )}
                    {(ocrResultado.banco_receptor || ocrResultado.banco_emisor) && (
                      <div className="ocr-dato"><span>Banco</span><span>{ocrResultado.banco_receptor || ocrResultado.banco_emisor}</span></div>
                    )}
                    {ocrResultado.fecha && (
                      <div className="ocr-dato"><span>Fecha</span><span>{ocrResultado.fecha}</span></div>
                    )}
                    {(ocrResultado.validacion?.posible_adulteracion || ocrResultado.validacion?.nivel_sospecha === 'alto') && (
                      <p className="ocr-sospecha">
                        <IonIcon icon={warningOutline} /> Esta imagen podría no ser válida — revísala antes de confirmar.
                      </p>
                    )}
                    {ocrAvisos.map((aviso, i) => (
                      <p key={i} className="ocr-sospecha">
                        <IonIcon icon={warningOutline} /> {aviso}
                      </p>
                    ))}
                    <p className="ocr-hint">Verifica y corrige los campos de arriba si es necesario antes de adjuntar.</p>
                  </div>
                )}
              </div>

              {errorComprobante && <p className="pago-error">{errorComprobante}</p>}

              <IonButton expand="block" className="btn-confirmar" onClick={subirComprobante} disabled={subiendoComprobante}>
                {subiendoComprobante
                  ? <><IonSpinner name="crescent" className="btn-spinner" /> Subiendo…</>
                  : 'Adjuntar comprobante'}
              </IonButton>
              <IonButton expand="block" fill="clear" className="btn-omitir-comprobante"
                onClick={omitirComprobante} disabled={subiendoComprobante}>
                Continuar sin comprobante ahora
              </IonButton>
            </div>
          </div>
        )}

        {fase === 'seleccion' && (
          <div className="pago-container">

            <div className="pago-card">
              <h3 className="pago-card-title">Resumen de venta</h3>
              <p className="pago-evento-nombre">{st.nombreEvento || '—'}</p>
              <div className="pago-fila">
                <span className="pago-lbl">Cliente</span>
                <span className="pago-val">{cliente?.nombreCompleto || cliente?.cedula || '—'}</span>
              </div>
              <div className="pago-fila">
                <span className="pago-lbl">Localidad</span>
                <span className="pago-val">{st.localidadNombre || '—'}</span>
              </div>
              <div className="pago-fila">
                <span className="pago-lbl">Cantidad</span>
                <span className="pago-val">
                  {st.idSillas?.length
                    ? `${st.idSillas.length} asiento${st.idSillas.length > 1 ? 's' : ''}`
                    : `${cantidadNum} boleto${cantidadNum > 1 ? 's' : ''}`}
                </span>
              </div>
            </div>

            {!esCortesia && (
              <div className="pago-card">
                <h3 className="pago-card-title">Tarifa</h3>
                {discapTieneRebaja ? (
                  <label className="pago-desc-opt">
                    <input type="checkbox" checked={descDiscapacidad} onChange={(e) => setDescDiscapacidad(e.target.checked)} />
                    <span>Descuento 50% · Dis./Ter. edad <strong>${precioDiscapNum.toFixed(2)}</strong> c/u <em>(normal ${precioNormalNum.toFixed(2)})</em></span>
                  </label>
                ) : (
                  <span className="pago-codigo-hint">
                    {precioDiscapNum > 0
                      ? `Esta localidad no tiene rebaja Dis./Ter. edad: su precio ($${precioDiscapNum.toFixed(2)}) es igual al normal. Se configura en Admin > Evento > Localidades.`
                      : 'Esta localidad no tiene precio Dis./Ter. edad configurado.'}
                  </span>
                )}

                <div className="pago-codigo">
                  <span className="pago-codigo-lbl">Código de descuento</span>
                  {codigoAplicado ? (
                    <div className="pago-codigo-ok">
                      <div>
                        <strong>{codigoAplicado.codigo}</strong> · {codigoAplicado.nombre} <strong>{textoDescuento}</strong>
                        {codigoAplicado.mensaje_motivo ? <div className="pago-codigo-hint">{codigoAplicado.mensaje_motivo}</div> : null}
                      </div>
                      <button type="button" className="pago-codigo-quitar" onClick={quitarCodigo}>Quitar</button>
                    </div>
                  ) : (
                    <div className="pago-codigo-fila">
                      <input
                        type="text"
                        className="comprobante-input"
                        value={codigoInput}
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="Ej: TICKETS1234"
                        onChange={(e) => { setCodigoInput(e.target.value.replace(/\s/g, '')); setErrorCodigo(''); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') aplicarCodigo(); }}
                      />
                      <button type="button" className="pago-codigo-aplicar" disabled={validandoCodigo || !codigoInput.trim()} onClick={aplicarCodigo}>
                        {validandoCodigo ? 'Validando…' : 'Aplicar'}
                      </button>
                    </div>
                  )}
                  {errorCodigo && <span className="pago-codigo-error">{errorCodigo}</span>}
                  {codigoAplicado && descuentos.length > 0 && (
                    <span className="pago-codigo-hint">Con un código no se usa el descuento de la lista: es uno por venta.</span>
                  )}
                </div>
              </div>
            )}

            <div className="pago-card">
              <h3 className="pago-card-title">Método de pago</h3>
              {avisoMetodos ? (
                <div className="metodos-aviso" style={{ color: '#b00020', margin: '6px 0' }}>
                  {avisoMetodos}
                  {metodosDisponibles !== null && metodosDisponibles.length === 0 ? (
                    <div><button type="button" className="btn-reintentar-metodos" style={{ marginTop: 6 }}
                      onClick={() => { setMetodosDisponibles(null); setAvisoMetodos(''); setIntentoMetodos(n => n + 1); }}>Reintentar</button></div>
                  ) : null}
                </div>
              ) : null}
              {metodosDisponibles === null ? (
                <div className="metodos-loading"><IonSpinner name="crescent" /></div>
              ) : (
                <div className="metodos-lista">
                  {metodosDisponibles.map(m => (
                    <div key={m.key}
                      className={`metodo-item ${metodo === m.key ? 'metodo-sel' : ''}`}
                      onClick={() => setMetodo(m.key)}>
                      <div className={`radio-circle ${metodo === m.key ? 'radio-on' : ''}`} />
                      <div className="metodo-info">
                        <span className="metodo-lbl">{m.label}</span>
                        <span className="metodo-desc">{m.desc}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Tipo de boleto: disponible para CUALQUIER método de pago, no
                  solo los locales -- un cliente puede pagar por link/Duna/
                  transferencia y aun así recibir el boleto impreso en vez
                  del digital. */}
              <div className="metodo-opciones duna-modo-opciones">
                <span className="duna-modo-label">Tipo de boleto</span>
                <div className="duna-modo-row">
                  <div className={`duna-modo-item ${tipoBoleto === 'digital' ? 'duna-modo-sel' : ''}`}
                    onClick={() => setTipoBoleto('digital')}>
                    <IonIcon icon={qrCodeOutline} />
                    <span>Digital</span>
                  </div>
                  <div className={`duna-modo-item ${tipoBoleto === 'fisico' ? 'duna-modo-sel' : ''}`}
                    onClick={() => setTipoBoleto('fisico')}>
                    <IonIcon icon={barcodeOutline} />
                    <span>Físico</span>
                  </div>
                </div>

                {tipoBoleto === 'fisico' && (
                  <div className="fisico-scan-wrap">
                    <span className="duna-modo-hint">
                      <strong>{codigosFisicos.length} de {cantidadFisicaMax}</strong> boleto{cantidadFisicaMax > 1 ? 's' : ''} escaneado{cantidadFisicaMax > 1 ? 's' : ''}.{' '}
                      Escanea el código con el lector (o cámara) o tecléalo y presiona Enter.
                      {buscandoCodigo ? ' Buscando…' : ''}
                    </span>
                    {!!st.sillasSeleccionadas?.length && (
                      <span className="duna-modo-hint">
                        El 1.º código escaneado se asigna a la 1.ª silla elegida en el mapa, el 2.º a la 2.ª, y así
                        sucesivamente -- revisa abajo que cada código quede junto a la silla correcta antes de confirmar.
                      </span>
                    )}
                    <div className="fisico-scan-input-row">
                      <input
                        ref={inputFisicoRef}
                        className="comprobante-input fisico-scan-input"
                        type="text"
                        inputMode="text"
                        placeholder="Código de barras del boleto físico"
                        value={codigoFisicoInput}
                        disabled={codigosFisicos.length >= cantidadFisicaMax}
                        onChange={(e) => setCodigoFisicoInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarCodigoFisico(); } }}
                      />
                      <IonButton fill="outline" className="btn-escanear-camara" onClick={escanearConCamara}
                        disabled={codigosFisicos.length >= cantidadFisicaMax}>
                        <IonIcon icon={cameraOutline} />
                      </IonButton>
                    </div>
                    {codigosFisicos.length > 0 && (
                      <div className="fisico-chips">
                        {codigosFisicos.map((c, i) => {
                          const etiquetaAsiento = formatearEtiquetaAsiento(st.sillasSeleccionadas?.[i] ?? null);
                          const infoFisico = [seccionPorCodigo[c], filaAsientoPorCodigo[c]].filter(Boolean).join(' · ');
                          return (
                            <span key={c} className="fisico-chip" onClick={() => quitarCodigoFisico(c)}>
                              <span className="fisico-chip-texto">
                                <span className="fisico-chip-codigo">{c}</span>
                                {etiquetaAsiento && <span className="fisico-chip-asiento">→ {etiquetaAsiento}</span>}
                                {infoFisico && <span className="fisico-chip-info">Impreso: {infoFisico}</span>}
                              </span>
                              <IonIcon icon={closeCircleOutline} />
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {esLocal ? (
                      <p className="ocr-hint">Se canjeará automáticamente al confirmar la venta.</p>
                    ) : (
                      <p className="ocr-hint">El pago aún no está confirmado -- se canjeará recién cuando se confirme.</p>
                    )}
                    {!st.idSillas?.length && (
                      <p className="ocr-hint">Localidad sin asientos numerados: los boletos se van asignando en el orden en que se compran.</p>
                    )}
                  </div>
                )}
              </div>

              {esLocal && (
                <div className="metodo-opciones">
                  <IonCheckbox checked={enviarCorreo} onIonChange={(e) => setEnviarCorreo(e.detail.checked)}>
                    Enviar entradas al correo
                  </IonCheckbox>
                </div>
              )}

              {esDuna && (
                <div className="metodo-opciones duna-modo-opciones">
                  <span className="duna-modo-label">¿Cómo quieres cobrar con Duna?</span>
                  <div className="duna-modo-row">
                    <div className={`duna-modo-item ${dunaModo === 'qr' ? 'duna-modo-sel' : ''}`}
                      onClick={() => setDunaModo('qr')}>
                      <IonIcon icon={qrCodeOutline} />
                      <span>Código QR</span>
                    </div>
                    <div className={`duna-modo-item ${dunaModo === 'link' ? 'duna-modo-sel' : ''}`}
                      onClick={() => setDunaModo('link')}>
                      <IonIcon icon={linkOutline} />
                      <span>Link para enviar</span>
                    </div>
                  </div>
                  <span className="duna-modo-hint">
                    {dunaModo === 'qr'
                      ? 'El cliente escanea el código con la app de Deuna o de su banco.'
                      : 'Comparte el link para que el cliente pague desde su teléfono.'}
                  </span>
                </div>
              )}

              {esTarjetaFisica && (
                <div className="metodo-opciones duna-modo-opciones">
                  <span className="duna-modo-label">Datos del voucher (POS)</span>
                  <div className="tarjeta-fisica-campos">
                    <div className="tarjeta-fisica-campo">
                      <label>Número de lote</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        className="comprobante-input"
                        value={tarjetaLote}
                        onChange={(e) => setTarjetaLote(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="Ej: 001234"
                      />
                    </div>
                    <div className="tarjeta-fisica-campo">
                      <label>Referencia</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        className="comprobante-input"
                        value={tarjetaReferencia}
                        onChange={(e) => setTarjetaReferencia(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="Ej: 998877"
                      />
                    </div>
                  </div>
                  <span className="duna-modo-hint">
                    Ambos son obligatorios -- van impresos en el voucher de la POS (máximo 6 dígitos).
                  </span>
                </div>
              )}
            </div>

            {descuentos.length > 0 && !esCortesia && (
              <div className="pago-card">
                <h3 className="pago-card-title">Descuento</h3>
                <label className="pago-desc-opt">
                  <input
                    type="radio"
                    name="descuento"
                    checked={descuentoSel === null && !codigoAplicado}
                    onChange={() => { setDescuentoSel(null); setCodigoAplicado(null); }}
                  />
                  <span>Sin descuento</span>
                </label>
                {descuentos.map(d => (
                  <label key={d.id} className="pago-desc-opt">
                    <input
                      type="radio"
                      name="descuento"
                      checked={descuentoSel === d.id}
                      onChange={() => { setDescuentoSel(d.id); setCodigoAplicado(null); }}
                    />
                    <span>{d.nombre} <strong>−{d.porcentaje}%</strong></span>
                  </label>
                ))}
              </div>
            )}

            <div className="pago-card">
              <h3 className="pago-card-title">Detalle de precios</h3>
              <div className="pago-fila">
                <span className="pago-lbl">Subtotal</span>
                <span className="pago-val">${subtotal.toFixed(2)}</span>
              </div>
              {comisionServicio > 0 && (
                <div className="pago-fila">
                  <span className="pago-lbl">Servicio Em. por Boleto</span>
                  <span className="pago-val">${comisionServicio.toFixed(2)}</span>
                </div>
              )}
              {comisionExtra.monto > 0 && (
                <div className="pago-fila">
                  <span className="pago-lbl">{comisionExtra.nombre}</span>
                  <span className="pago-val">${comisionExtra.monto.toFixed(2)}</span>
                </div>
              )}
              {ivaImporte > 0 && (
                <div className="pago-fila">
                  <span className="pago-lbl">IVA ({Math.round(ivaRate * 100)}%)</span>
                  <span className="pago-val">${ivaImporte.toFixed(2)}</span>
                </div>
              )}
              {comisionBancaria > 0 && (
                <div className="pago-fila">
                  <span className="pago-lbl">Comisión ({Math.round(met.pct * 100)}%)</span>
                  <span className="pago-val">${comisionBancaria.toFixed(2)}</span>
                </div>
              )}
              {aplicaDiscap && (
                <div className="pago-fila">
                  <span className="pago-lbl">Tarifa Dis./Ter. edad (precio normal ${precioNormalNum.toFixed(2)} → ${precioDiscapNum.toFixed(2)})</span>
                  <span className="pago-val">Incluido arriba (−${ahorroDiscap.toFixed(2)})</span>
                </div>
              )}
              {descuentoActivo && (
                <div className="pago-fila">
                  <span className="pago-lbl">Descuento ({descuentoActivo.nombre} {textoDescuento})</span>
                  {/* En modo "base" el Subtotal/IVA/Comisión de arriba YA salen
                      calculados sobre el precio reducido -- mostrar acá también
                      el monto en $ haría que la suma visible de las filas no
                      cuadre con TOTAL (se estaría restando dos veces). Solo se
                      resta como línea aparte en modo "final" (el de siempre). */}
                  <span className="pago-val">
                    {aplicaSobreBase ? 'Incluido arriba' : `−$${montoDescuento.toFixed(2)}`}
                  </span>
                </div>
              )}
              <div className="pago-divider" />
              <div className="pago-fila pago-total-row">
                <span>TOTAL</span>
                <span>${totalACobrar.toFixed(2)}</span>
              </div>
            </div>

            {faltanCodigosFisicos && (
              <p className="pago-error">
                Faltan escanear {cantidadFisicaMax - codigosFisicos.length} código{cantidadFisicaMax - codigosFisicos.length > 1 ? 's' : ''} de boleto físico para poder continuar.
              </p>
            )}

            {faltanDatosTarjetaFisica && (
              <p className="pago-error">
                Ingresa el número de lote y la referencia de la tarjeta (máximo 6 dígitos cada uno) para poder continuar.
              </p>
            )}

            {error && <p className="pago-error">{error}</p>}

            <IonButton expand="block" className="btn-confirmar"
              onClick={() => setMostrarConfirmacion(true)}
              disabled={cargando || !metodo || faltanCodigosFisicos || faltanDatosTarjetaFisica}>
              {cargando
                ? <><IonSpinner name="crescent" className="btn-spinner" /> Registrando…</>
                : `Registrar venta  $${totalACobrar.toFixed(2)}`
              }
            </IonButton>
          </div>
        )}

        <IonToast
          isOpen={!!toast}
          message={toast}
          duration={3000}
          position="top"
          onDidDismiss={() => setToast('')}
        />

        {/* Resumen de confirmación -- se abre al tocar "Registrar venta";
            confirmar() (el POST real) solo se dispara desde el botón de
            adentro, nunca automáticamente. */}
        <IonModal isOpen={mostrarConfirmacion} onDidDismiss={() => setMostrarConfirmacion(false)}
          breakpoints={[0, 1]} initialBreakpoint={1}>
          <IonHeader>
            <IonToolbar className="pago-toolbar">
              <IonTitle>Confirmar venta</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => setMostrarConfirmacion(false)}>
                  <IonIcon icon={closeOutline} slot="icon-only" />
                </IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="pago-content">
            <div className="pago-container">
              <div className="pago-card">
                <h3 className="pago-card-title">Resumen de la venta</h3>
                <p className="pago-evento-nombre">{st.nombreEvento || '—'}</p>
                <div className="pago-fila">
                  <span className="pago-lbl">Cliente</span>
                  <span className="pago-val">{cliente?.nombreCompleto || cliente?.cedula || '—'}</span>
                </div>
                <div className="pago-fila">
                  <span className="pago-lbl">Localidad</span>
                  <span className="pago-val">{st.localidadNombre || '—'}</span>
                </div>
                <div className="pago-fila">
                  <span className="pago-lbl">Cantidad</span>
                  <span className="pago-val">
                    {st.idSillas?.length
                      ? `${st.idSillas.length} asiento${st.idSillas.length > 1 ? 's' : ''}`
                      : `${cantidadNum} boleto${cantidadNum > 1 ? 's' : ''}`}
                  </span>
                </div>
                <div className="pago-fila">
                  <span className="pago-lbl">Método de pago</span>
                  <span className="pago-val">{met.label || '—'}</span>
                </div>
                <div className="pago-fila">
                  <span className="pago-lbl">Tipo de boleto</span>
                  <span className="pago-val">{esFisico ? 'Físico' : 'Digital'}</span>
                </div>
              </div>

              <div className="pago-card">
                <h3 className="pago-card-title">Detalle de precios</h3>
                <div className="pago-fila">
                  <span className="pago-lbl">Subtotal</span>
                  <span className="pago-val">${subtotal.toFixed(2)}</span>
                </div>
                {comisionServicio > 0 && (
                  <div className="pago-fila">
                    <span className="pago-lbl">Servicio Em. por Boleto</span>
                    <span className="pago-val">${comisionServicio.toFixed(2)}</span>
                  </div>
                )}
                {comisionExtra.monto > 0 && (
                  <div className="pago-fila">
                    <span className="pago-lbl">{comisionExtra.nombre}</span>
                    <span className="pago-val">${comisionExtra.monto.toFixed(2)}</span>
                  </div>
                )}
                {ivaImporte > 0 && (
                  <div className="pago-fila">
                    <span className="pago-lbl">IVA ({Math.round(ivaRate * 100)}%)</span>
                    <span className="pago-val">${ivaImporte.toFixed(2)}</span>
                  </div>
                )}
                {comisionBancaria > 0 && (
                  <div className="pago-fila">
                    <span className="pago-lbl">Comisión ({Math.round(met.pct * 100)}%)</span>
                    <span className="pago-val">${comisionBancaria.toFixed(2)}</span>
                  </div>
                )}
                {descuentoActivo && (
                  <div className="pago-fila">
                    <span className="pago-lbl">Descuento ({descuentoActivo.nombre} {textoDescuento})</span>
                    {/* Mismo criterio que arriba: en modo "base" ya está
                        reflejado en Subtotal/IVA/Comisión, no se resta de nuevo. */}
                    <span className="pago-val">
                      {aplicaSobreBase ? 'Incluido arriba' : `−$${montoDescuento.toFixed(2)}`}
                    </span>
                  </div>
                )}
                <div className="pago-divider" />
                <div className="pago-fila pago-total-row">
                  <span>TOTAL</span>
                  <span>${totalACobrar.toFixed(2)}</span>
                </div>
              </div>

              <p className="pago-confirmacion-hint">
                Revisa los datos antes de continuar. Una vez registrada, la venta no se puede deshacer desde aquí.
              </p>

              <IonButton expand="block" className="btn-confirmar" disabled={cargando || faltanCodigosFisicos || faltanDatosTarjetaFisica}
                onClick={() => { setMostrarConfirmacion(false); confirmar(); }}>
                {cargando
                  ? <><IonSpinner name="crescent" className="btn-spinner" /> Registrando…</>
                  : 'Confirmar venta'}
              </IonButton>
              <IonButton expand="block" fill="outline" disabled={cargando}
                onClick={() => setMostrarConfirmacion(false)}>
                REGRESAR A LA VENTA
              </IonButton>
            </div>
          </IonContent>
        </IonModal>

        <IonAlert
          isOpen={!!alertaAnular}
          header="¿Anular esta compra?"
          message={`Esta compra (#${alertaAnular?.id ?? ''}) todavía no está pagada. Si retrocedes, se anulará y los asientos quedarán libres para volver a elegirlos.`}
          buttons={[
            { text: 'Seguir aquí', role: 'cancel', handler: () => setAlertaAnular(null) },
            {
              text: anulando ? 'Anulando…' : 'Anular y volver',
              role: 'destructive',
              handler: () => { if (alertaAnular) anularYVolver(alertaAnular.id); },
            },
          ]}
          onDidDismiss={() => setAlertaAnular(null)}
        />

        <IonAlert
          isOpen={!!errorAnular}
          header="No se puede anular"
          message={errorAnular}
          buttons={['Entendido']}
          onDidDismiss={() => setErrorAnular('')}
        />

      </IonContent>
    </IonPage>
  );
};

export default Pago;
