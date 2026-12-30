import { useState, useEffect, useCallback, useRef } from 'react';
import {
  IonContent, IonHeader, IonPage, IonTitle, IonToolbar,
  IonButtons, IonBackButton, IonIcon, IonSpinner, IonText, IonBadge,
  IonButton, IonTextarea, IonInput, IonAlert, IonActionSheet, IonToast, IonModal,
} from '@ionic/react';
import {
  alertCircleOutline, checkmarkCircleOutline, ticketOutline, banOutline,
  linkOutline, personAddOutline, refreshOutline, printOutline, logoWhatsapp,
  chatbubbleEllipsesOutline, documentTextOutline, checkmarkDoneOutline,
  imageOutline, addOutline, searchOutline, mailOutline, closeOutline, saveOutline,
  sparklesOutline, warningOutline, barcodeOutline, closeCircleOutline, cameraOutline,
} from 'ionicons/icons';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { MS_LOGIN_AUTH_HEADERS } from '../utils/msLoginAuth';
import { logoutStaff, obtenerStaffData, staffAuthHeaders } from '../utils/staffAuth';
import { generarYDescargarFactura } from '../utils/factura';
import { escanearBoletoFisico } from '../utils/barcodeScanner';
import ZoomableImage from '../components/ZoomableImage';
import './DetalleCompra.css';
import { enlaceBoletoMarca } from '../utils/boletoMarca';
import { plataformaStaff } from '../utils/plataformaApp';

const URL_BASE = 'https://api.t-ickets.com/ms_login/api/v1';
const URL_MIKROTI = 'https://api.t-ickets.com/mikroti';
const URL_MIKROTIV2 = 'https://api.t-ickets.com/mikrotiv2';
const URL_UPLOAD_IMG = 'https://codigomarret.online/upload/api/img';
const TICKET_PDF_URL = 'https://api.t-ickets.com/ticket/api/v1/ticket_pdf_link';
const API_HDR = { ...MS_LOGIN_AUTH_HEADERS, 'Content-Type': 'application/json' };
/* Ventas y pagos llevan la sesion del vendedor (su JWT): el backend ya no acepta el id_operador del cuerpo como prueba
   de quien vende (efectivo, tarjeta local, canje, cortesia) ni de quien aprueba un pago. Si la sesion vencio responde
   401 con sesion_expirada y se pide iniciar sesion otra vez. */
const hdrVendedor = () => ({ ...staffAuthHeaders(), 'Content-Type': 'application/json' });
const esSesionVencida = (err: unknown) => axios.isAxiosError(err) && err.response?.status === 401;

/* Mismo endpoint de OCR que usa Pago.tsx (Google Vision via
   flasapi_speed_comnet) para leer automáticamente el comprobante que se
   sube aquí. Se manda la URL ya subida, no el archivo. */
const URL_OCR_COMPROBANTE = 'https://api.t-ickets.com/mikroti/Boleteria/imagenocr/analizar';

/* Mismas cuentas que Pago.tsx (CUENTAS) -- solo se necesita el nombre del
   banco aquí, para avisar si el comprobante detectado no corresponde a
   ninguna de nuestras cuentas registradas. */
const BANCOS_VALIDOS = ['Pichincha', 'Guayaquil'];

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

interface InfoConcierto {
  nombreConcierto: string;
  localidad_nombre: string;
  cantidad: string;
  CODIGEVENTO?: string;
}
interface TicketUsuario {
  id?: number;
  cedula?: string;
  estado: string;
  canje: string;
  sillas?: string;
  localidad?: string | number;
  id_localidades_items?: number | null;
}
interface Comentario {
  id: number;
  comentario: string;
  operador?: string;
  name?: string;
}
interface Registro {
  id: number;
  cedula: string;
  forma_pago: string;
  total_pago: string;
  info_concierto: InfoConcierto[];
  estado_pago: string;
  fechaCreacion: string;
  descuento_nombre?: string | null;
  descuento_pct?: string | number | null;
  descuento_monto?: string | number | null;
  ticket_usuarios?: TicketUsuario[];
  comentarios?: Comentario[];
  link_pago?: string | null;
  link_comprobante?: string | null;
  numerTransacion?: string | null;
  banco?: string | null;
  estado_envio?: number | boolean | null;
}
interface ComprobanteExtra {
  id: number;
  url_imagen: string;
  fechaCreacion?: string;
}
interface RegistroDuplicado {
  id: number;
  cedula?: string;
}

/* Métodos que requieren aprobación manual (quedan "Pendiente"/"Comprobar"
   hasta que alguien confirma el depósito/transferencia) -- mismos que la
   web trata como pago manual en ConsolidaBoleto(). */
const METODOS_MANUALES = ['Deposito', 'Transferencia'];

const MESES = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const formatFecha = (fecha: string) => {
  if (!fecha) return '—';
  const solo = fecha.split(' ')[0].split('T')[0];
  const [y, m, d] = solo.split('-');
  if (!y || !m || !d) return fecha;
  const hora = fecha.split(' ')[1]?.slice(0, 5) ?? '';
  return `${d} ${MESES[parseInt(m) - 1] ?? m} ${y}${hora ? ' · ' + hora : ''}`;
};

const DetalleCompra: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const staff = obtenerStaffData();

  const [registro, setRegistro] = useState<Registro | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError]       = useState('');
  const [toast, setToast]       = useState('');

  /* Datos del cliente (para el recibo y WhatsApp) -- no vienen en
     listarRegistros, se consultan aparte, sin bloquear la carga principal. */
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteEmail, setClienteEmail]   = useState('');
  const [clienteMovil, setClienteMovil]   = useState('');

  const [procesando, setProcesando] = useState<string | null>(null);
  const [confirmarAnular, setConfirmarAnular] = useState(false);
  const [elegirBanco, setElegirBanco] = useState(false);
  const [nuevoComentario, setNuevoComentario] = useState('');

  /* ── Reemplazar por boleto físico (venta ya existente) ──
     Escanea/teclea el código impreso de un boleto y lo asigna a esta
     compra: se marca "Vendido" en el inventario de boletos_fisicos (si
     matchea una sola sección) y se canjea la compra completa -- el
     papel ya es la prueba de entrada. */
  const [mostrarBoletoFisico, setMostrarBoletoFisico] = useState(false);
  const [codigoFisicoInput, setCodigoFisicoInput] = useState('');
  const [codigosFisicosNuevos, setCodigosFisicosNuevos] = useState<string[]>([]);
  const [seccionPorCodigoNuevo, setSeccionPorCodigoNuevo] = useState<Record<string, string>>({});
  const [buscandoCodigoFisico, setBuscandoCodigoFisico] = useState(false);
  const inputFisicoRef = useRef<HTMLInputElement>(null);

  /* ── Comprobante(s) de depósito/transferencia ── */
  const [comprobantesExtra, setComprobantesExtra] = useState<ComprobanteExtra[]>([]);
  const [imagenModal, setImagenModal] = useState<string | null>(null);
  const [numeroEdit, setNumeroEdit] = useState('');
  const [duplicados, setDuplicados] = useState<RegistroDuplicado[] | null>(null);
  const [mensajeDuplicado, setMensajeDuplicado] = useState('');

  /* Análisis automático del último comprobante subido (igual que
     Pago.tsx): autocompleta el número de transacción si aún no se ha
     escrito uno y permite avisar si el monto/banco no coinciden. */
  const [analizandoOcr, setAnalizandoOcr] = useState(false);
  const [ocrResultado, setOcrResultado] = useState<OcrExtracto | null>(null);
  const [ocrError, setOcrError] = useState('');

  const cargar = useCallback(async () => {
    if (!id) return;
    setCargando(true);
    setError('');
    try {
      /* La ruta solo está registrada como POST en el backend -- un GET
         devuelve 404 aunque los parámetros vayan bien, por eso el error. */
      const { data } = await axios.post(`${URL_BASE}/listarRegistros`, {}, {
        headers: MS_LOGIN_AUTH_HEADERS,
        params: { id_registro: id },
      });
      const fila = Array.isArray(data?.data) ? data.data[0] : null;
      if (!fila) { setError('No se encontró el registro.'); return; }
      setRegistro(fila);
      setNumeroEdit(fila.numerTransacion ?? '');
      axios.post(`${URL_BASE}/consultar_cedula`, { cedula: fila.cedula, email: '' }, { headers: API_HDR })
        .then(({ data: cli }) => {
          if (cli?.success && cli?.data) {
            setClienteNombre(cli.data.nombreCompleto ?? '');
            setClienteEmail(cli.data.email ?? '');
            setClienteMovil(cli.data.movil ?? '');
          }
        })
        .catch(() => {});
      if (METODOS_MANUALES.includes(fila.forma_pago)) {
        axios.get(`${URL_MIKROTI}/Boleteria/comprobantes/${fila.id}`, { headers: MS_LOGIN_AUTH_HEADERS })
          .then(({ data: extra }) => {
            if (extra?.estado && Array.isArray(extra.data)) setComprobantesExtra(extra.data);
          })
          .catch(() => {});
      }
    } catch {
      setError('Error de conexión al cargar el detalle.');
    } finally {
      setCargando(false);
    }
  }, [id]);

  useEffect(() => { cargar(); }, [cargar]);

  const boletos = registro?.ticket_usuarios ?? [];
  const esperados = (registro?.info_concierto ?? []).reduce((acc, c) => acc + (parseInt(c.cantidad) || 0), 0);
  const faltanBoletos = registro?.estado_pago === 'Pagado' && boletos.length < esperados;
  const todosCanjeados = boletos.length > 0 && boletos.every(b => b.canje === 'CANJEADO');
  const esManual = !!registro && METODOS_MANUALES.includes(registro.forma_pago);
  const puedeAprobar = !!registro && esManual && ['Pendiente', 'Comprobar'].includes(registro.estado_pago);
  const linkPago = registro?.link_pago || registro?.link_comprobante || '';

  /* Verificación local del último comprobante leído por OCR contra el
     total real de esta compra -- el backend solo avisa de posible
     adulteración de la imagen, no si el monto/banco corresponden a ESTA
     venta. Tolerancia de 1 centavo por redondeo del OCR. */
  const ocrAvisos: string[] = [];
  if (ocrResultado && registro) {
    const totalPago = parseFloat(registro.total_pago) || 0;
    if (typeof ocrResultado.monto === 'number' && Math.abs(ocrResultado.monto - totalPago) > 0.01) {
      ocrAvisos.push(
        `El monto leído en el comprobante ($${ocrResultado.monto.toFixed(2)}) no coincide con el total de esta compra ($${totalPago.toFixed(2)}).`
      );
    }
    const bancoDetectado = String(ocrResultado.banco_receptor || ocrResultado.banco_emisor || '').toUpperCase();
    if (bancoDetectado && !BANCOS_VALIDOS.some(b => bancoDetectado.includes(b.toUpperCase()))) {
      ocrAvisos.push(
        `El banco detectado (${ocrResultado.banco_receptor || ocrResultado.banco_emisor}) no coincide con ninguna de nuestras cuentas registradas.`
      );
    }
  }

  /* ── Anular compra ── */
  const anularCompra = async () => {
    if (!registro) return;
    setProcesando('anular');
    try {
      const { data } = await axios.post(`${URL_BASE}/anularCompra`,
        { id: registro.id, id_usuario: 0, id_operador: staff?.id || 0 },
        { headers: API_HDR });
      if (data.success) { setToast('Compra anulada correctamente.'); await cargar(); }
      else setToast(data.message ?? 'No se pudo anular la compra.');
    } catch {
      setToast('Error de conexión al anular.');
    } finally {
      setProcesando(null);
      setConfirmarAnular(false);
    }
  };

  /* ── Copiar link de pago ── */
  const copiarLinkPago = () => {
    if (!linkPago) { setToast('No hay link de pago registrado en esta compra.'); return; }
    navigator.clipboard.writeText(linkPago)
      .then(() => setToast('Link de pago copiado.'))
      .catch(() => setToast('No se pudo copiar el link.'));
  };

  /* ── Generar y copiar link de asignación de asientos ── */
  const generarLinkAsientos = async () => {
    if (!registro) return;
    setProcesando('link-asientos');
    try {
      const { data } = await axios.post(`${URL_BASE}/generar_link_asignacion`,
        { id_registraCompra: registro.id }, { headers: API_HDR });
      if (data.success && data.link) {
        await navigator.clipboard.writeText(data.link).catch(() => {});
        setToast('Link de asignación de asientos copiado.');
      } else {
        setToast(data.message ?? 'No se pudo generar el link de asignación.');
      }
    } catch {
      setToast('Error de conexión al generar el link.');
    } finally {
      setProcesando(null);
    }
  };

  /* ── Aprobar pago pendiente (Deposito/Transferencia) ──
     Para Deposito, la web primero pregunta el banco -- se pide con un
     IonActionSheet antes de llamar a esta función. */
  const aprobarPago = async (banco?: string) => {
    if (!registro) return;
    setProcesando('aprobar');
    try {
      const payload = {
        id_usuario:  staff?.id || 0,
        id_operador: staff?.id || 0,
        forma_pago:  registro.forma_pago,
        link_comprobante: registro.link_comprobante,
        id: registro.id,
        numeroTransaccion: registro.numerTransacion,
        cedula: registro.cedula,
        estado: 'Pagado',
        bancos: banco || registro.banco,
        enviar_correo: true, generar_ticket: true, send_email: true,
        notify: true, notificar: true, enviar_ticket: true,
      };
      const { data } = await axios.post(`${URL_BASE}/registraPagos`, payload, { headers: hdrVendedor() });
      if (data.success) { setToast('Pago aprobado — se generaron los boletos.'); await cargar(); }
      else setToast(data.message ?? 'No se pudo aprobar el pago.');
    } catch (err: unknown) {
      if (esSesionVencida(err)) { logoutStaff(); navigate('/home', { replace: true }); return; }
      setToast('Error de conexión al aprobar el pago.');
    } finally {
      setProcesando(null);
      setElegirBanco(false);
    }
  };

  const tocarAprobar = () => {
    if (registro?.forma_pago === 'Deposito') setElegirBanco(true);
    else aprobarPago();
  };

  /* ── Regenerar boletos faltantes ── */
  const regenerarBoletos = async () => {
    if (!registro) return;
    setProcesando('regenerar');
    try {
      const { data } = await axios.post(`${URL_BASE}/validar_existencia_asientos`,
        { id_registraCompra: registro.id, cedula: registro.cedula }, { headers: API_HDR });
      if (data.success) { setToast('Boletos regenerados.'); await cargar(); }
      else setToast(data.message ?? 'No se pudieron regenerar los boletos.');
    } catch {
      setToast('Error de conexión al regenerar los boletos.');
    } finally {
      setProcesando(null);
    }
  };

  /* ── Canjear todos los boletos ── */
  const canjearTodos = async () => {
    if (!registro) return;
    setProcesando('canjear');
    try {
      const { data } = await axios.post(`${URL_BASE}/canje_boleto`,
        { id_registraCompra: registro.id, canjeado: 'CANJEADO' }, { headers: API_HDR });
      if (data.success) { setToast('Boletos canjeados.'); await cargar(); }
      else setToast(data.message ?? 'No se pudo canjear los boletos.');
    } catch {
      setToast('Error de conexión al canjear.');
    } finally {
      setProcesando(null);
    }
  };

  /* ── Ver/descargar PDF de un boleto puntual ── */
  const verPdfBoleto = async (ticket: TicketUsuario) => {
    if (!registro || !ticket.id) return;
    setProcesando(`pdf-${ticket.id}`);
    try {
      const codigoEvento = registro.info_concierto?.[0]?.CODIGEVENTO || '';
      const { data } = await axios.post(TICKET_PDF_URL,
        { cedula: registro.cedula, codigoEvento, id_ticket_usuarios: [ticket.id] },
        { headers: API_HDR });
      const link = data?.link ?? data?.data?.link ?? data?.url;
      // Evento de Mushuc: el mismo boleto en la pagina de Mushuc (como en su panel web), no el de Tickets
      if (link) window.open(enlaceBoletoMarca(String(link).replace('flash', 'api'), plataformaStaff()), '_system');
      else setToast('No se pudo obtener el PDF de este boleto.');
    } catch {
      setToast('Error de conexión al pedir el PDF.');
    } finally {
      setProcesando(null);
    }
  };

  /* ── Imprimir / guardar recibo en PDF ── */
  const imprimirRecibo = async () => {
    if (!registro) return;
    setProcesando('recibo');
    try {
      const resultado = await generarYDescargarFactura({
        id: registro.id,
        nombreConcierto: registro.info_concierto?.[0]?.nombreConcierto ?? '',
        localidades: (registro.info_concierto ?? []).map(c => ({ nombre: c.localidad_nombre, cantidad: c.cantidad })),
        formaPago: registro.forma_pago,
        total: parseFloat(registro.total_pago || '0'),
        cliente: clienteNombre,
        correo: clienteEmail,
        cedula: registro.cedula,
        fechaRegistro: registro.fechaCreacion,
        numeroComprobante: registro.numerTransacion ?? undefined,
      });
      setToast(resultado.ok ? 'Comprobante guardado en Documentos del teléfono.' : (resultado.mensaje ?? 'No se pudo generar el comprobante.'));
    } finally {
      setProcesando(null);
    }
  };

  /* ── Contactar al cliente por WhatsApp ── */
  const contactarWhatsapp = () => {
    const digitos = clienteMovil.replace(/\D/g, '');
    if (!digitos) { setToast('El cliente no tiene celular registrado.'); return; }
    const numero = digitos.startsWith('593') ? digitos : `593${digitos.replace(/^0/, '')}`;
    window.open(`https://api.whatsapp.com/send?phone=${numero}`, '_blank');
  };

  /* ── Reemplazar por boleto físico ── */
  // No se pueden escanear más códigos que boletos tiene esta compra.
  const cantidadFisicaMax = boletos.length || 1;

  const normalizarTexto = (s?: string) => String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim();

  /* Palabras de relleno del texto libre del boleto impreso -- no se
     listan letras sueltas: una fila puede llamarse "S" o "N". */
  const RELLENO_ASIENTO = new Set([
    'fila', 'filas', 'asiento', 'asientos', 'silla', 'sillas', 'mesa', 'mesas',
    'butaca', 'butacas', 'puesto', 'puestos', 'seat', 'row', 'numero', 'nro', 'num',
  ]);

  /* Tokens alfabéticos / numéricos sueltos, sin relleno. "Fila A,
     Asiento 1" -> ["a","1"]; "A-s-1" -> ["a","1"]. */
  const tokensAsiento = (s?: string) =>
    (normalizarTexto(s).match(/[a-z]+|\d+/g) || []).filter(t => !RELLENO_ASIENTO.has(t));

  const numeroDeSilla = (silla?: string): string => {
    const s = normalizarTexto(silla).replace(/\s+/g, '');
    if (s.includes('-s-')) return s.split('-s-').pop() || '';
    const m = s.match(/(\d+)$/);
    return m ? m[1] : '';
  };

  const mismoNumero = (a: string, b: string) =>
    a !== '' && b !== '' && /^\d+$/.test(a) && /^\d+$/.test(b) && parseInt(a, 10) === parseInt(b, 10);

  /* Compara lo que trae el boleto impreso (fila_asiento, texto libre)
     contra la etiqueta de asiento del boleto digital de esta compra
     (ticket_usuarios.sillas, que guarda "A-s-1" o un correlativo suelto).
     Solo se miran fila/mesa y el NÚMERO de asiento -- NO el nombre de la
     localidad ni el formato de la etiqueta, por eso no sirve includes().*/
  const coincideConAsientoExistente = (filaAsiento: string, sillas?: string): boolean => {
    if (!sillas) return true; // sin etiqueta de asiento (correlativo) -- no hay con qué comparar
    const base = normalizarTexto(sillas).replace(/\s+/g, '');
    const grupo = base.includes('-s-') ? base.split('-s-')[0] : '';
    const numero = numeroDeSilla(sillas);
    if (!grupo && !numero) return true;

    const toks = tokensAsiento(filaAsiento);
    if (!toks.length) return false;

    const numeroOk = !numero || toks.some(t => mismoNumero(t, numero));
    const grupoOk = !grupo
      || toks.some(t => t === grupo || mismoNumero(t, grupo))
      || (/^[a-z]+$/.test(grupo) && !toks.some(t => /^[a-z]+$/.test(t)));
    return numeroOk && grupoOk;
  };

  const [alertaAsientoExistente, setAlertaAsientoExistente] = useState<{ codigo: string; seccion: string; filaAsiento: string } | null>(null);
  const [resumenAsignacionFisica, setResumenAsignacionFisica] = useState<{ codigo: string; ok: boolean; mensaje: string }[] | null>(null);

  const buscarBoletoFisicoExistente = async (codigo: string, indiceBoleto: number) => {
    const codigoEvento = registro?.info_concierto?.[0]?.CODIGEVENTO || '';
    if (!codigoEvento) return;
    setBuscandoCodigoFisico(true);
    try {
      const { data } = await axios.get(`${URL_BASE}/boletos_fisicos/buscar`, {
        headers: API_HDR,
        params: { codigoEvento, codigo_barras: codigo },
      });
      if (data?.success && Array.isArray(data.data) && data.data.length >= 1) {
        // Si en CUALQUIERA de las secciones donde existe este código ya
        // está Vendido/Anulado, se rechaza de una -- antes esto no se
        // revisaba y el código se dejaba agregado igual, para recién
        // fallar en silencio en el backend al confirmar (ver
        // confirmarBoletoFisicoExistente). Se prefiere el falso positivo
        // ocasional (código repetido en otra sección) a reutilizar un
        // boleto físico que ya pertenece a otra compra.
        const yaUsado = data.data.find((f: { estado?: string }) => f.estado && f.estado !== 'Disponible');
        if (yaUsado) {
          quitarCodigoFisicoExistente(codigo);
          const motivo = yaUsado.estado === 'Anulado' ? 'fue anulado' : 'ya fue vendido';
          setToast(`Este código ${motivo}${yaUsado.id_registraCompra ? ` en la compra #${yaUsado.id_registraCompra}` : ''} -- no se puede reutilizar.`);
          return;
        }
        if (data.data.length === 1) {
          const f = data.data[0];
          const sillas = boletos[indiceBoleto]?.sillas;
          if (sillas && !coincideConAsientoExistente(f.fila_asiento, sillas)) {
            setAlertaAsientoExistente({ codigo, seccion: f.seccion, filaAsiento: f.fila_asiento || '' });
            return;
          }
          setSeccionPorCodigoNuevo(prev => ({ ...prev, [codigo]: f.seccion }));
          setToast(`Boleto encontrado: ${f.seccion}${f.fila_asiento ? ' · ' + f.fila_asiento : ''}`);
        } else {
          setToast(`Ese código existe en ${data.data.length} secciones -- se agrega igual, sin descontar del inventario.`);
        }
      } else {
        setToast('No se encontró ese código en el inventario -- se agrega igual.');
      }
    } catch {
      // Silencioso: el codigo igual queda en la lista para asignar.
    } finally {
      setBuscandoCodigoFisico(false);
    }
  };

  const agregarCodigoFisicoExistente = (codigoDirecto?: string) => {
    const codigo = (codigoDirecto ?? codigoFisicoInput).trim();
    if (!codigo) return;
    setCodigoFisicoInput('');
    if (codigosFisicosNuevos.includes(codigo)) return;
    if (codigosFisicosNuevos.length >= cantidadFisicaMax) {
      setToast(`Ya escaneaste los ${cantidadFisicaMax} boleto${cantidadFisicaMax > 1 ? 's' : ''} de esta compra.`);
      return;
    }
    const indice = codigosFisicosNuevos.length;
    setCodigosFisicosNuevos(prev => [...prev, codigo]);
    buscarBoletoFisicoExistente(codigo, indice);
  };

  /* Auto-envío al dejar de escribir -- respaldo para lectores de código
     de barras que no mandan Enter (el onKeyDown del input ya cubre a los
     que sí). No molesta al tecleo manual. */
  useEffect(() => {
    if (!mostrarBoletoFisico || !codigoFisicoInput.trim()) return;
    const temporizador = setTimeout(() => agregarCodigoFisicoExistente(), 600);
    return () => clearTimeout(temporizador);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codigoFisicoInput, mostrarBoletoFisico]);

  /* Autoenfoca el campo apenas se abre el panel de "Reemplazar por
     boleto físico", para poder escanear de inmediato. */
  useEffect(() => {
    if (!mostrarBoletoFisico) return;
    const t = setTimeout(() => inputFisicoRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [mostrarBoletoFisico]);

  /* Escaneo con la cámara del celular -- complementa al lector de código
     de barras por teclado y al tecleo manual, que ya funcionan sin esto. */
  const escanearConCamaraExistente = async () => {
    const resultado = await escanearBoletoFisico();
    if (resultado.ok && resultado.codigo) {
      agregarCodigoFisicoExistente(resultado.codigo);
    } else if (resultado.mensaje) {
      setToast(resultado.mensaje);
    }
  };

  const quitarCodigoFisicoExistente = (codigo: string) => {
    setCodigosFisicosNuevos(prev => prev.filter(c => c !== codigo));
    setSeccionPorCodigoNuevo(prev => {
      const next = { ...prev };
      delete next[codigo];
      return next;
    });
  };

  const confirmarBoletoFisicoExistente = async () => {
    if (!registro) return;
    const hayAlguno = codigosFisicosNuevos.some(c => seccionPorCodigoNuevo[c]);
    if (!hayAlguno) { setToast('Ningún código coincidió con una sección del inventario.'); return; }
    setProcesando('boleto-fisico');
    // A diferencia de antes (que siempre mostraba "asignado" sin revisar la
    // respuesta de cada código, incluso cuando el backend lo rechazaba por
    // ya estar vendido), acá se guarda el resultado REAL de cada uno para
    // poder avisarle al vendedor si algo no quedó vinculado.
    const resumen: { codigo: string; ok: boolean; mensaje: string }[] = [];
    try {
      const codigoEvento = registro.info_concierto?.[0]?.CODIGEVENTO || '';
      const idOperador = staff?.id || 0;
      // Empareja cada código con un boleto/asiento YA existente de esta
      // compra, en el mismo orden (1ro con 1ro...), para reemplazar el QR
      // real de ese asiento. Si esta compra no tiene asientos con id
      // (localidad correlativa), igual se registra en el inventario, solo
      // que sin reemplazar ningún QR.
      for (let i = 0; i < codigosFisicosNuevos.length; i++) {
        const codigo = codigosFisicosNuevos[i];
        const seccion = seccionPorCodigoNuevo[codigo];
        if (!seccion) {
          resumen.push({ codigo, ok: false, mensaje: 'Sin sección resuelta en el inventario.' });
          continue;
        }
        const idAsiento = boletos[i]?.id_localidades_items;
        try {
          const { data } = await axios.post(`${URL_BASE}/boletos_fisicos/asignar`, {
            codigoEvento, seccion, codigo_barras: codigo,
            id_registraCompra: registro.id, id_operador: idOperador,
            ...(idAsiento ? { id_localidades_items: idAsiento } : {}),
          }, { headers: API_HDR });
          resumen.push({ codigo, ok: !!data?.success, mensaje: data?.message || (data?.success ? 'Vinculado.' : 'No se pudo vincular.') });
        } catch {
          resumen.push({ codigo, ok: false, mensaje: 'Error de conexión al vincular este código.' });
        }
      }
      await axios.post(`${URL_BASE}/canje_boleto`, {
        id_registraCompra: registro.id, canjeado: 'CANJEADO', id_operador: idOperador, id_usuario: 0,
      }, { headers: API_HDR });
      setMostrarBoletoFisico(false);
      setCodigosFisicosNuevos([]);
      setSeccionPorCodigoNuevo({});
      await cargar();
      if (resumen.every(r => r.ok)) {
        setToast('Boleto(s) físico(s) asignado(s) y compra canjeada.');
      } else {
        setResumenAsignacionFisica(resumen);
      }
    } catch {
      setToast('Error de conexión al asignar el boleto físico.');
    } finally {
      setProcesando(null);
    }
  };

  /* ── Comentarios ── */
  const agregarComentario = async () => {
    const texto = nuevoComentario.trim();
    if (!texto || !id) return;
    setProcesando('comentario');
    try {
      const { data } = await axios.post(`${URL_BASE}/Comentario_registro`,
        { id_registro: Number(id), id_operador: staff?.id || 0, comentario: texto },
        { headers: API_HDR });
      if (data.success) { setNuevoComentario(''); await cargar(); }
      else setToast(data.message ?? 'No se pudo guardar el comentario.');
    } catch {
      setToast('Error de conexión al guardar el comentario.');
    } finally {
      setProcesando(null);
    }
  };

  /* ── Añadir un comprobante adicional (foto o galería) ── */
  const elegirImagenInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (file) agregarComprobanteExtra(file);
  };

  const agregarComprobanteExtra = async (file: File) => {
    if (!registro) return;
    setProcesando('comprobante-extra');
    setOcrResultado(null);
    setOcrError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const { data: subida } = await axios.post(URL_UPLOAD_IMG, form);
      if (!subida?.success || !subida?.url) {
        setToast('No se pudo subir la imagen.');
        return;
      }
      const { data } = await axios.post(`${URL_MIKROTI}/Boleteria/comprobantes`,
        { id_registraCompra: registro.id, url_imagen: subida.url }, { headers: API_HDR });
      if (data?.estado) {
        setComprobantesExtra(prev => [...prev, { id: Date.now(), url_imagen: subida.url, fechaCreacion: new Date().toISOString() }]);
        setToast('Comprobante agregado.');
        // No se espera a que termine para no bloquear el toast de éxito
        // de la subida -- el panel de OCR aparece cuando esté listo.
        analizarComprobante(subida.url);
      } else {
        setToast(data?.mensaje ?? 'No se pudo agregar el comprobante.');
      }
    } catch {
      setToast('Error de conexión al subir el comprobante.');
    } finally {
      setProcesando(null);
    }
  };

  /* Igual que Pago.tsx: lee el comprobante recién subido con OCR (Google
     Vision vía flasapi_speed_comnet) para autocompletar el número de
     transacción y poder avisar si el monto/banco no coinciden con esta
     compra. guardar_bd:false para no duplicar el registro que ya guarda
     el propio comprobante en /Boleteria/comprobantes de arriba. */
  const analizarComprobante = async (urlImagen: string) => {
    setAnalizandoOcr(true);
    setOcrError('');
    try {
      const { data: ocrResp } = await axios.post(URL_OCR_COMPROBANTE,
        { url_imagen: urlImagen, request_id: String(Date.now()), guardar_bd: false },
        { headers: { 'Content-Type': 'application/json' } });

      if (!ocrResp?.success && !ocrResp?.estado) {
        setOcrError('No se pudo analizar la imagen automáticamente. Completa el número de comprobante manualmente.');
        return;
      }

      const extraido: OcrExtracto = ocrResp.data ?? {};
      setOcrResultado(extraido);

      const numero = String(extraido.numero_comprobante || extraido.referencia || '').trim();
      // Solo autocompleta si el campo está vacío -- no pisa un número que
      // el operador ya haya escrito o corregido a mano.
      setNumeroEdit(prev => prev.trim() ? prev : numero);
    } catch {
      setOcrError('No se pudo analizar la imagen automáticamente. Completa el número de comprobante manualmente.');
    } finally {
      setAnalizandoOcr(false);
    }
  };

  /* ── Editar manualmente el número de comprobante/transacción ── */
  const guardarNumeroTransaccion = async () => {
    if (!registro) return;
    const numero = numeroEdit.trim();
    if (!numero) { setToast('Ingresa un número de comprobante.'); return; }
    setProcesando('num-transaccion');
    try {
      const { data } = await axios.post(`${URL_BASE}/ActualizarNumeroTransaccion`,
        { id_registraCompra: registro.id, numeroTransaccion: numero, id_usuario: 0, id_operador: staff?.id || 0 },
        { headers: API_HDR });
      if (data.success) {
        setRegistro(prev => prev ? { ...prev, numerTransacion: numero } : prev);
        setToast('Número de comprobante actualizado.');
      } else {
        setToast(data.message ?? 'No se pudo actualizar el número.');
      }
    } catch {
      setToast('Error de conexión al actualizar el número.');
    } finally {
      setProcesando(null);
    }
  };

  /* ── Verificar si el número de comprobante se repite en otra compra ── */
  const verificarDuplicado = async () => {
    const numero = (numeroEdit || registro?.numerTransacion || '').trim();
    if (!numero) { setToast('No hay número de comprobante para verificar.'); return; }
    setProcesando('verificar-duplicado');
    setDuplicados(null);
    setMensajeDuplicado('');
    try {
      const { data } = await axios.post(`${URL_BASE}/BuscarNumeroTransaccion`,
        { numeroTransaccion: numero }, { headers: API_HDR });
      if (data.success && Array.isArray(data.data)) {
        setDuplicados(data.data.filter((r: RegistroDuplicado) => r.id !== registro?.id));
        setMensajeDuplicado(`Este número aparece en ${data.data.length} compra(s).`);
      } else if (data.success) {
        setMensajeDuplicado('Comprobante único, no se encontró en otra compra.');
      } else {
        setMensajeDuplicado(data.message ?? 'No se encontró ese número de comprobante.');
      }
    } catch {
      setToast('Error de conexión al verificar el comprobante.');
    } finally {
      setProcesando(null);
    }
  };

  /* ── Habilitar nuevo envío de boletos (reenvío) ── */
  const habilitarReenvio = async () => {
    if (!registro) return;
    setProcesando('reenvio');
    try {
      const { data } = await axios.get(`${URL_MIKROTIV2}/api/reenvio/${registro.id}`, { headers: MS_LOGIN_AUTH_HEADERS });
      if (data?.estado) { setToast('Se habilitó un nuevo envío de boletos.'); await cargar(); }
      else setToast('No se pudo habilitar el reenvío.');
    } catch {
      setToast('Error de conexión al habilitar el reenvío.');
    } finally {
      setProcesando(null);
    }
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar className="detalle-toolbar">
          <IonButtons slot="start">
            <IonBackButton defaultHref="/dashboard/buscar" text="" />
          </IonButtons>
          <IonTitle>Detalle de compra</IonTitle>
          <IonButtons slot="end">
            {/* Para ver el estado actualizado sin salir y volver a entrar --
                ej. una compra por transferencia que contabilidad acaba de
                aprobar mientras esta pantalla seguia abierta. */}
            <IonButton onClick={() => cargar()} disabled={cargando} aria-label="Recargar">
              <IonIcon icon={refreshOutline} slot="icon-only" />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="detalle-content">
        {cargando && (
          <div className="detalle-loading"><IonSpinner name="crescent" /></div>
        )}

        {!cargando && error && (
          <div className="detalle-loading"><IonText color="danger"><p>{error}</p></IonText></div>
        )}

        {!cargando && registro && (
          <div className="detalle-container">

            {/* ── Resumen ── */}
            <div className="detalle-card">
              <h3 className="detalle-card-title">Compra #{registro.id}</h3>
              <p className="detalle-evento">{registro.info_concierto?.[0]?.nombreConcierto ?? '—'}</p>
              <div className="detalle-fila">
                <span className="detalle-lbl">Cliente</span>
                <span className="detalle-val">{clienteNombre || registro.cedula}</span>
              </div>
              <div className="detalle-fila">
                <span className="detalle-lbl">Cédula</span>
                <span className="detalle-val">{registro.cedula}</span>
              </div>
              <div className="detalle-fila">
                <span className="detalle-lbl">Localidad</span>
                <span className="detalle-val">{registro.info_concierto?.[0]?.localidad_nombre ?? '—'}</span>
              </div>
              <div className="detalle-fila">
                <span className="detalle-lbl">Cantidad</span>
                <span className="detalle-val">{esperados}</span>
              </div>
              <div className="detalle-fila">
                <span className="detalle-lbl">Forma de pago</span>
                <span className="detalle-val">{registro.forma_pago}</span>
              </div>
              <div className="detalle-fila">
                <span className="detalle-lbl">Fecha</span>
                <span className="detalle-val">{formatFecha(registro.fechaCreacion)}</span>
              </div>
              <div className="detalle-fila">
                <span className="detalle-lbl">Estado</span>
                <IonBadge className={`badge-estado estado-${registro.estado_pago?.toLowerCase()}`}>
                  {registro.estado_pago}
                </IonBadge>
              </div>
              {boletos.length > 0 && (
                <div className="detalle-fila">
                  <span className="detalle-lbl">Envío de boletos</span>
                  <IonBadge className={`badge-estado ${registro.estado_envio ? 'estado-pagado' : 'estado-pendiente'}`}>
                    {registro.estado_envio ? 'Enviado' : 'No enviado'}
                  </IonBadge>
                </div>
              )}
              {registro.descuento_monto != null && parseFloat(String(registro.descuento_monto)) > 0 && (
                <div className="detalle-fila">
                  <span className="detalle-lbl">
                    Descuento{registro.descuento_nombre ? ` (${registro.descuento_nombre})` : ''}
                    {registro.descuento_pct ? ` −${parseFloat(String(registro.descuento_pct))}%` : ''}
                  </span>
                  <span className="detalle-val">−${parseFloat(String(registro.descuento_monto)).toFixed(2)}</span>
                </div>
              )}
              <div className="detalle-fila detalle-total-fila">
                <span className="detalle-lbl">Total</span>
                <span className="detalle-total">${parseFloat(registro.total_pago || '0').toFixed(2)}</span>
              </div>
            </div>

            {faltanBoletos && (
              <div className="detalle-aviso-falta">
                <IonIcon icon={alertCircleOutline} />
                <span>
                  La compra está pagada pero solo se generaron {boletos.length} de {esperados} boletos.
                </span>
              </div>
            )}

            {/* ── Comprobante de depósito/transferencia ── */}
            {esManual && (
              <div className="detalle-card">
                <h3 className="detalle-card-title">
                  <IonIcon icon={imageOutline} /> Comprobante
                </h3>

                <div className="comprobantes-galeria">
                  {registro.link_comprobante && (
                    <button className="comprobante-thumb" onClick={() => setImagenModal(registro.link_comprobante!)}>
                      <img src={registro.link_comprobante} alt="Comprobante" />
                    </button>
                  )}
                  {comprobantesExtra.map((c) => (
                    <button key={c.id} className="comprobante-thumb" onClick={() => setImagenModal(c.url_imagen)}>
                      <img src={c.url_imagen} alt="Comprobante adicional" />
                    </button>
                  ))}
                  {!registro.link_comprobante && comprobantesExtra.length === 0 && (
                    <p className="detalle-sin-boletos">No se ha subido ninguna imagen de comprobante.</p>
                  )}
                </div>

                <p className="comprobante-hint-compartir">
                  Sube el comprobante que genera la opción "Compartir" del banco o de Deuna, no una captura de pantalla —
                  ese trae toda la información necesaria (banco, monto, número de comprobante).
                </p>

                <label className="btn-adjuntar-foto" htmlFor="comprobanteExtraInput">
                  {procesando === 'comprobante-extra'
                    ? <IonSpinner name="crescent" />
                    : <><IonIcon icon={addOutline} /> Añadir comprobante</>}
                </label>
                <input
                  id="comprobanteExtraInput"
                  className="comprobante-input-file"
                  type="file"
                  accept="image/*"
                  onChange={elegirImagenInput}
                  disabled={procesando === 'comprobante-extra'}
                />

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
                        <IonIcon icon={warningOutline} /> Esta imagen podría no ser válida — revísala antes de aprobar.
                      </p>
                    )}
                    {ocrAvisos.map((aviso, i) => (
                      <p key={i} className="ocr-sospecha">
                        <IonIcon icon={warningOutline} /> {aviso}
                      </p>
                    ))}
                    <p className="ocr-hint">El número se autocompletó abajo -- verifícalo antes de guardar.</p>
                  </div>
                )}

                <div className="comprobante-numero-campo">
                  <label htmlFor="numeroComprobanteInput">Número de comprobante / transacción</label>
                  <div className="comprobante-numero-row">
                    <IonInput
                      id="numeroComprobanteInput"
                      className="comprobante-numero-input"
                      fill="outline"
                      placeholder="Ej. 000123456"
                      value={numeroEdit}
                      onIonInput={(e) => setNumeroEdit(e.detail.value ?? '')}
                    />
                    <IonButton fill="solid" className="btn-num-accion btn-num-guardar" onClick={guardarNumeroTransaccion}
                      disabled={procesando === 'num-transaccion'}>
                      {procesando === 'num-transaccion' ? <IonSpinner name="crescent" /> : <IonIcon icon={saveOutline} />}
                    </IonButton>
                    <IonButton fill="outline" className="btn-num-accion" onClick={verificarDuplicado}
                      disabled={procesando === 'verificar-duplicado'}>
                      {procesando === 'verificar-duplicado' ? <IonSpinner name="crescent" /> : <IonIcon icon={searchOutline} />}
                    </IonButton>
                  </div>
                </div>

                {mensajeDuplicado && (
                  <p className={`comprobante-mensaje-dup ${duplicados && duplicados.length > 0 ? 'dup-alerta' : ''}`}>
                    {mensajeDuplicado}
                  </p>
                )}
                {duplicados && duplicados.length > 0 && (
                  <div className="duplicados-lista">
                    {duplicados.map((d) => (
                      <a key={d.id} href={`/detalle-compra/${d.id}`} className="duplicado-item">
                        Compra #{d.id} {d.cedula ? `· ${d.cedula}` : ''}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ── Acciones ── */}
            <div className="detalle-card">
              <h3 className="detalle-card-title">Acciones</h3>
              <div className="acciones-lista">

                {puedeAprobar && (
                  <IonButton expand="block" className="btn-accion btn-accion-primaria"
                    onClick={tocarAprobar} disabled={procesando === 'aprobar'}>
                    {procesando === 'aprobar'
                      ? <IonSpinner name="crescent" />
                      : <><IonIcon icon={checkmarkCircleOutline} slot="start" /> Aprobar pago</>}
                  </IonButton>
                )}

                {faltanBoletos && (
                  <IonButton expand="block" fill="outline" className="btn-accion"
                    onClick={regenerarBoletos} disabled={procesando === 'regenerar'}>
                    {procesando === 'regenerar'
                      ? <IonSpinner name="crescent" />
                      : <><IonIcon icon={refreshOutline} slot="start" /> Regenerar boletos faltantes</>}
                  </IonButton>
                )}

                {boletos.length > 0 && !todosCanjeados && (
                  <IonButton expand="block" fill="outline" className="btn-accion"
                    onClick={canjearTodos} disabled={procesando === 'canjear'}>
                    {procesando === 'canjear'
                      ? <IonSpinner name="crescent" />
                      : <><IonIcon icon={checkmarkDoneOutline} slot="start" /> Canjear todos los boletos</>}
                  </IonButton>
                )}

                {boletos.length > 0 && (
                  <IonButton expand="block" fill="outline" className="btn-accion"
                    onClick={habilitarReenvio} disabled={procesando === 'reenvio'}>
                    {procesando === 'reenvio'
                      ? <IonSpinner name="crescent" />
                      : <><IonIcon icon={mailOutline} slot="start" /> Habilitar nuevo envío de boletos</>}
                  </IonButton>
                )}

                {registro.estado_pago === 'Pagado' && (
                  <IonButton expand="block" fill="outline" className="btn-accion"
                    onClick={generarLinkAsientos} disabled={procesando === 'link-asientos'}>
                    {procesando === 'link-asientos'
                      ? <IonSpinner name="crescent" />
                      : <><IonIcon icon={personAddOutline} slot="start" /> Copiar link para asignar asientos</>}
                  </IonButton>
                )}

                {!!linkPago && (
                  <IonButton expand="block" fill="outline" className="btn-accion" onClick={copiarLinkPago}>
                    <IonIcon icon={linkOutline} slot="start" /> Copiar link de pago
                  </IonButton>
                )}

                <IonButton expand="block" fill="outline" className="btn-accion"
                  onClick={imprimirRecibo} disabled={procesando === 'recibo'}>
                  {procesando === 'recibo'
                    ? <IonSpinner name="crescent" />
                    : <><IonIcon icon={printOutline} slot="start" /> Imprimir recibo</>}
                </IonButton>

                <IonButton expand="block" fill="outline" className="btn-accion" onClick={contactarWhatsapp}>
                  <IonIcon icon={logoWhatsapp} slot="start" /> Contactar por WhatsApp
                </IonButton>

                {registro.estado_pago !== 'Anulado' && (
                  <IonButton expand="block" fill="outline" className="btn-accion"
                    onClick={() => setMostrarBoletoFisico(v => !v)}>
                    <IonIcon icon={barcodeOutline} slot="start" />
                    {mostrarBoletoFisico ? 'Cerrar' : 'Reemplazar por boleto físico'}
                  </IonButton>
                )}

                {mostrarBoletoFisico && (
                  <div className="fisico-scan-wrap">
                    <span className="comprobante-hint-compartir">
                      <strong>{codigosFisicosNuevos.length} de {cantidadFisicaMax}</strong> boleto{cantidadFisicaMax > 1 ? 's' : ''} escaneado{cantidadFisicaMax > 1 ? 's' : ''}.{' '}
                      Escanea el código con el lector (o cámara) o tecléalo y presiona Enter.
                      {buscandoCodigoFisico ? ' Buscando…' : ''}
                    </span>
                    {boletos.length > 0 && (
                      <span className="comprobante-hint-compartir">
                        El 1.º código escaneado reemplaza el QR del 1.º boleto digital de esta compra, el 2.º al 2.º,
                        y así -- revisa abajo que cada código quede junto al boleto correcto.
                      </span>
                    )}
                    <div className="fisico-scan-input-row">
                      <input
                        ref={inputFisicoRef}
                        className="comprobante-input"
                        type="text"
                        placeholder="Código de barras del boleto físico"
                        value={codigoFisicoInput}
                        disabled={codigosFisicosNuevos.length >= cantidadFisicaMax}
                        onChange={(e) => setCodigoFisicoInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarCodigoFisicoExistente(); } }}
                      />
                      <IonButton fill="outline" className="btn-num-accion" onClick={escanearConCamaraExistente}
                        disabled={codigosFisicosNuevos.length >= cantidadFisicaMax}>
                        <IonIcon icon={cameraOutline} />
                      </IonButton>
                    </div>
                    {codigosFisicosNuevos.length > 0 && (
                      <div className="fisico-chips">
                        {codigosFisicosNuevos.map((c, i) => (
                          <span key={c} className="fisico-chip" onClick={() => quitarCodigoFisicoExistente(c)}>
                            <span className="fisico-chip-texto">
                              <span className="fisico-chip-codigo">{c}</span>
                              {boletos[i]?.sillas && <span className="fisico-chip-asiento">→ {boletos[i].sillas}</span>}
                              {seccionPorCodigoNuevo[c] && <span className="fisico-chip-info">Impreso: {seccionPorCodigoNuevo[c]}</span>}
                            </span>
                            <IonIcon icon={closeCircleOutline} />
                          </span>
                        ))}
                      </div>
                    )}
                    <IonButton expand="block" className="btn-accion btn-accion-primaria" onClick={confirmarBoletoFisicoExistente}
                      disabled={procesando === 'boleto-fisico' || codigosFisicosNuevos.length === 0}>
                      {procesando === 'boleto-fisico'
                        ? <IonSpinner name="crescent" />
                        : 'Asignar y canjear'}
                    </IonButton>
                  </div>
                )}

                {registro.estado_pago !== 'Anulado' && (
                  <IonButton expand="block" fill="outline" className="btn-accion btn-accion-peligro"
                    onClick={() => setConfirmarAnular(true)} disabled={procesando === 'anular'}>
                    {procesando === 'anular'
                      ? <IonSpinner name="crescent" />
                      : <><IonIcon icon={banOutline} slot="start" /> Anular compra</>}
                  </IonButton>
                )}
              </div>
            </div>

            {/* ── Comentarios ── */}
            <div className="detalle-card">
              <h3 className="detalle-card-title">
                <IonIcon icon={chatbubbleEllipsesOutline} /> Comentarios
              </h3>

              {(!registro.comentarios || registro.comentarios.length === 0) && (
                <p className="detalle-sin-boletos">Sin comentarios todavía.</p>
              )}

              {(registro.comentarios ?? []).map((c) => (
                <div key={c.id} className="comentario-row">
                  <span className="comentario-texto">{c.comentario}</span>
                  <span className="comentario-autor">{c.operador || c.name || 'Operador'}</span>
                </div>
              ))}

              <IonTextarea
                className="comentario-input"
                fill="outline"
                placeholder="Escribe un comentario…"
                autoGrow
                value={nuevoComentario}
                onIonInput={(e) => setNuevoComentario(e.detail.value ?? '')}
              />
              <IonButton expand="block" fill="outline" className="btn-accion" onClick={agregarComentario}
                disabled={procesando === 'comentario' || !nuevoComentario.trim()}>
                {procesando === 'comentario'
                  ? <IonSpinner name="crescent" />
                  : <><IonIcon icon={documentTextOutline} slot="start" /> Agregar comentario</>}
              </IonButton>
            </div>

            {/* ── Boletos generados ── */}
            <div className="detalle-card">
              <h3 className="detalle-card-title">
                <IonIcon icon={ticketOutline} /> Boletos generados ({boletos.length})
              </h3>

              {boletos.length === 0 && (
                <p className="detalle-sin-boletos">
                  {registro.estado_pago === 'Pagado'
                    ? 'Aún no se han generado boletos para esta compra.'
                    : 'Los boletos se generan cuando la compra queda pagada.'}
                </p>
              )}

              {boletos.map((b, i) => (
                <div key={b.id ?? i} className="boleto-row">
                  <IonIcon
                    icon={b.canje === 'CANJEADO' ? checkmarkCircleOutline : ticketOutline}
                    className={b.canje === 'CANJEADO' ? 'boleto-icon-canjeado' : 'boleto-icon'}
                  />
                  <div className="boleto-info">
                    <span className="boleto-silla">{b.sillas || `Boleto ${i + 1}`}</span>
                    <span className="boleto-estado">{b.canje === 'CANJEADO' ? 'Canjeado' : 'Sin canjear'}</span>
                  </div>
                  {!!b.id && (
                    <IonButton fill="clear" size="small" onClick={() => verPdfBoleto(b)}
                      disabled={procesando === `pdf-${b.id}`}>
                      {procesando === `pdf-${b.id}` ? <IonSpinner name="crescent" /> : 'PDF'}
                    </IonButton>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </IonContent>

      <IonAlert
        isOpen={confirmarAnular}
        header="¿Anular esta compra?"
        message={boletos.length > 0
          ? 'Esta compra tiene asientos asignados. Al anularla, sus asientos se liberarán y quedarán disponibles para la venta. ¿Deseas continuar?'
          : '¿Estás seguro de que deseas anular esta compra?'}
        buttons={[
          { text: 'No', role: 'cancel' },
          { text: 'Sí, anular', role: 'destructive', handler: anularCompra },
        ]}
        onDidDismiss={() => setConfirmarAnular(false)}
      />

      <IonActionSheet
        isOpen={elegirBanco}
        header="¿En qué banco se recibió el depósito?"
        buttons={[
          { text: 'Banco Pichincha', handler: () => aprobarPago('Pichincha') },
          { text: 'Banco Guayaquil', handler: () => aprobarPago('Guayaquil') },
          { text: 'Cancelar', role: 'cancel' },
        ]}
        onDidDismiss={() => setElegirBanco(false)}
      />

      <IonToast
        isOpen={!!toast}
        message={toast}
        duration={3000}
        position="top"
        onDidDismiss={() => setToast('')}
      />

      <IonAlert
        isOpen={!!alertaAsientoExistente}
        header="El boleto no coincide con el asiento"
        message={alertaAsientoExistente
          ? `Este boleto es de ${alertaAsientoExistente.seccion}${alertaAsientoExistente.filaAsiento ? ' · ' + alertaAsientoExistente.filaAsiento : ''}, pero no coincide con el asiento del boleto digital que se va a reemplazar. ¿Continuar de todas formas?`
          : ''}
        buttons={[
          {
            text: 'Salir',
            role: 'cancel',
            handler: () => {
              if (alertaAsientoExistente) quitarCodigoFisicoExistente(alertaAsientoExistente.codigo);
              setAlertaAsientoExistente(null);
            },
          },
          {
            text: 'Está bien',
            handler: () => {
              if (alertaAsientoExistente) {
                setSeccionPorCodigoNuevo(prev => ({ ...prev, [alertaAsientoExistente.codigo]: alertaAsientoExistente.seccion }));
                setToast('Boleto agregado igual -- revisa que sea el correcto.');
              }
              setAlertaAsientoExistente(null);
            },
          },
        ]}
      />

      <IonAlert
        isOpen={!!resumenAsignacionFisica}
        header="Vinculación de boletos físicos"
        message={resumenAsignacionFisica
          ? resumenAsignacionFisica.map(r => `${r.ok ? '✓' : '✗'} ${r.codigo}: ${r.ok ? 'vinculado' : r.mensaje}`).join('<br>')
          : ''}
        buttons={[{ text: 'Entendido', handler: () => setResumenAsignacionFisica(null) }]}
        onDidDismiss={() => setResumenAsignacionFisica(null)}
      />

      <IonModal isOpen={!!imagenModal} onDidDismiss={() => setImagenModal(null)}
        breakpoints={[0, 1]} initialBreakpoint={1}>
        <IonHeader>
          <IonToolbar className="detalle-toolbar">
            <IonTitle>Comprobante</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setImagenModal(null)}>
                <IonIcon icon={closeOutline} slot="icon-only" />
              </IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="detalle-content" scrollY={false}>
          {imagenModal && <ZoomableImage src={imagenModal} alt="Comprobante" />}
        </IonContent>
      </IonModal>
    </IonPage>
  );
};

export default DetalleCompra;
