import { useEffect, useRef, useState } from 'react';
import { IonButton, IonIcon, IonSpinner, IonToast } from '@ionic/react';
import { fingerPrintOutline, lockClosedOutline } from 'ionicons/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import LogoMarca from './LogoMarca';
import { App as CapApp } from '@capacitor/app';
import { huellaBloqueada, huellaCanceladaPorUsuario, pedirCredencialesBiometricas } from '../utils/biometricAuth';
import { loginStaff, obtenerStaffData, puedeVender } from '../utils/staffAuth';
import { cerrarSesionLocal } from '../utils/bloqueoSesion';
import { useAppLock } from '../context/AppLockContext';
import './LockScreen.css';

/* Mismo bloqueo que app_tickets, con una diferencia: el JWT de personal dura
   solo 1 h, así que al desbloquear con huella se vuelve a hacer login con las
   credenciales guardadas para renovar el token. Por eso también aparece
   (renovando=true) cuando el token vence o está por vencer, aunque el
   usuario haya elegido "Nunca": es la única forma de renovarlo sin pedirle
   la contraseña. */
/* Pedido automatico de la huella: solo con la app al frente. Si el bloqueo cae con la app en segundo plano
   (paso el tiempo sin uso mientras estaba minimizada), el cuadro de huella no puede abrirse ahi: antes se
   intentaba igual, fallaba en silencio y al volver la pantalla quedaba esperando a que se toque el boton.
   Ahora se espera a que la app vuelva al frente. Tope de pedidos automaticos por cada vez que se abre la
   app, para no quedar en un ciclo si el sensor no responde. */
const ESPERA_SENSOR_MS = 400;
const MAX_PEDIDOS_AUTO = 2;

const LockScreen: React.FC = () => {
  const { locked, renovando, unlock, sesionExpirada, confirmarExpiracion } = useAppLock();
  const navigate = useNavigate();
  const location = useLocation();
  const [verificando, setVerificando] = useState(false);
  const [aviso, setAviso] = useState('');

  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const verificandoRef = useRef(false);
  /* La app esta al frente. El propio cuadro de huella es otra pantalla nativa que tambien la "pausa":
     esas pausas (con un pedido en curso) no cuentan. */
  const alFrenteRef = useRef(typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const pedidosAutoRef = useRef(0);
  const canceladoRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intentarRef = useRef<(auto?: boolean) => Promise<void>>(async () => {});

  const irAlLogin = (mensaje = '') => {
    cerrarSesionLocal();
    unlock();
    navigate('/home', { replace: true });
    if (mensaje) setAviso(mensaje);
  };

  const programarAuto = (ms = ESPERA_SENSOR_MS) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (!lockedRef.current || verificandoRef.current || canceladoRef.current) return;
      if (document.visibilityState === 'hidden') alFrenteRef.current = false;
      if (!alFrenteRef.current || pedidosAutoRef.current >= MAX_PEDIDOS_AUTO) return;
      pedidosAutoRef.current++;
      intentarRef.current(true);
    }, ms);
  };

  const intentarHuella = async (auto = false) => {
    if (verificandoRef.current) return;
    if (!auto) canceladoRef.current = false;
    verificandoRef.current = true;
    setVerificando(true);
    try {
      const huella = await pedirCredencialesBiometricas();
      if (!huella.ok) {
        if (huellaCanceladaPorUsuario(huella)) canceladoRef.current = true;
        else if (huellaBloqueada(huella)) setAviso('El sensor de huella está bloqueado por intentos fallidos. Espera un momento o usa tu usuario y contraseña.');
        /* Error del sistema (sensor ocupado justo al desbloquear el telefono, app que se fue a segundo
           plano...): un reintento automatico mas, si la app sigue al frente. */
        else if (auto) programarAuto(700);
        return;
      }
      const r = await loginStaff(huella.usuario, huella.contrasena);
      if (r.success && r.data && puedeVender(r.data.perfil)) {
        unlock();
        /* Si el token ya se había caído, las pantallas mandaron al login
           por debajo del bloqueo: se vuelve al panel. */
        if (location.pathname.startsWith('/home')) navigate('/dashboard/vender', { replace: true });
      } else if (r.sinConexion) {
        /* Sin conexión: si el token aún sirve, la huella ya confirmó
           identidad; si no, se queda bloqueado para reintentar. */
        if (!renovando && obtenerStaffData()) unlock();
        else setAviso('Sin conexión. Revisa tu internet e inténtalo de nuevo.');
      } else {
        /* El servidor rechazó las credenciales guardadas (contraseña
           cambiada o cuenta sin permiso): hay que entrar a mano. */
        irAlLogin('No se pudo renovar tu sesión. Inicia sesión con tu usuario y contraseña.');
      }
    } finally {
      /* Se fue a segundo plano con el cuadro abierto: al volver se pide de nuevo. */
      if (document.visibilityState === 'hidden') alFrenteRef.current = false;
      verificandoRef.current = false;
      setVerificando(false);
    }
  };
  intentarRef.current = intentarHuella;

  /* Se bloqueo: se pide la huella sola (si la app esta al frente; si no, al volver). */
  useEffect(() => {
    if (locked) {
      pedidosAutoRef.current = 0;
      canceladoRef.current = false;
      programarAuto();
    } else if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, [locked]);

  /* La app vuelve al frente con la pantalla bloqueada: se vuelve a pedir la huella. */
  useEffect(() => {
    const cambio = (alFrente: boolean) => {
      if (verificandoRef.current) return; // es el propio cuadro de huella
      if (!alFrente) {
        alFrenteRef.current = false;
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
        return;
      }
      const volvio = !alFrenteRef.current;
      alFrenteRef.current = true;
      if (!volvio || !lockedRef.current) return;
      pedidosAutoRef.current = 0;
      canceladoRef.current = false;
      programarAuto();
    };
    const sub = CapApp.addListener('appStateChange', ({ isActive }) => cambio(isActive));
    const visibilidad = () => cambio(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', visibilidad);
    return () => {
      sub.then(h => h.remove());
      document.removeEventListener('visibilitychange', visibilidad);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  /* Teléfonos sin huella: pasó el tiempo elegido y se cerró la sesión. */
  useEffect(() => {
    if (!sesionExpirada) return;
    confirmarExpiracion();
    irAlLogin('Tu sesión se cerró por inactividad. Vuelve a iniciar sesión.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sesionExpirada]);

  const toast = (
    <IonToast
      isOpen={!!aviso}
      message={aviso}
      duration={3000}
      position="top"
      onDidDismiss={() => setAviso('')}
    />
  );

  if (!locked) return toast;

  return (
    <div className="lock-screen">
      <LogoMarca className="lock-logo" />
      <div className="lock-card">
        <IonIcon icon={lockClosedOutline} className="lock-icon" />
        <h2 className="lock-title">{renovando ? 'Tu sesión venció' : 'Sesión bloqueada'}</h2>
        <p className="lock-sub">{renovando ? 'Confirma con tu huella para seguir trabajando' : 'Usa tu huella para continuar'}</p>

        <IonButton expand="block" className="lock-btn-huella" onClick={() => intentarHuella()} disabled={verificando}>
          {verificando
            ? <><IonSpinner name="crescent" className="btn-spinner" /> Verificando…</>
            : <><IonIcon icon={fingerPrintOutline} slot="start" /> Ingresar con huella</>
          }
        </IonButton>

        {/* Cierra la sesión (no solo oculta el bloqueo) para que el botón
            atrás no devuelva al contenido. La huella queda guardada. */}
        <IonButton expand="block" fill="clear" className="lock-btn-clave" onClick={() => irAlLogin()}>
          Usar usuario y contraseña
        </IonButton>
      </div>
      {toast}
    </div>
  );
};

export default LockScreen;
