import { useCallback, useEffect, useState } from 'react';
import {
  IonMenu, IonHeader, IonToolbar, IonTitle, IonContent, IonList, IonItem, IonIcon, IonLabel, IonListHeader, IonButtons, IonMenuButton, IonBadge,
} from '@ionic/react';
import {
  menuOutline, pricetagOutline, statsChartOutline, shieldCheckmarkOutline, peopleOutline, cashOutline, cardOutline, returnDownBackOutline,
  helpBuoyOutline, mailOutline, analyticsOutline, keyOutline, searchOutline, timeOutline, personCircleOutline,
  chatbubblesOutline,
} from 'ionicons/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import { obtenerStaffData } from '../utils/staffAuth';
import { actualizarMisPaginas, EVENTO_PAGINAS, paginasVisibles, type PaginaApp } from '../utils/permisosPaginas';
import { consultarChatsPendientes, iniciarSondeoChats, usePendientesChats } from '../utils/chatsPendientes';
import { EVENTO_ABRIR_CHATS, hayChatPorAbrir, iniciarPushStaff } from '../utils/pushStaff';
import marcaTickets from '../images/MARCA_TICKETS.png';
import './MenuPaginas.css';

export const ID_MENU = 'menu-paginas';
export const ID_CONTENIDO = 'contenido-app';

const ICONOS: Record<string, string> = {
  pricetag: pricetagOutline, stats: statsChartOutline, shield: shieldCheckmarkOutline, people: peopleOutline, cash: cashOutline, card: cardOutline,
  return: returnDownBackOutline, help: helpBuoyOutline, chat: chatbubblesOutline, mail: mailOutline, analytics: analyticsOutline, key: keyOutline,
};

/* Estas tres siempre están (son pestañas de abajo) */
const FIJAS = [
  { nombre: 'Buscar cliente', ruta: '/dashboard/buscar', icono: searchOutline },
  { nombre: 'Mis ventas', ruta: '/dashboard/misventas', icono: timeOutline },
  { nombre: 'Mi perfil', ruta: '/dashboard/perfil', icono: personCircleOutline },
];

/* Botón de las 3 rayitas (arriba a la izquierda) que abre el menú.
   Es el IonMenuButton de Ionic: abre el menú con el MISMO controlador que usa <IonMenu>. Antes se llamaba a menuController importado de
   '@ionic/core', que es OTRA copia del controlador (la de @ionic/react viene de '@ionic/core/components'): no encontraba el menú y el botón
   no hacía nada (se notó al pasar la app a Android). */
export const BotonMenu: React.FC = () => {
  const chats = usePendientesChats();
  return (
    <IonButtons slot="start" className="boton-menu-wrap">
      <IonMenuButton menu={ID_MENU} autoHide={false} className="boton-menu" aria-label={chats > 0 ? `Abrir el menú (${chats} chats por atender)` : 'Abrir el menú'} />
      {chats > 0 && <span className="boton-menu-punto" aria-hidden="true">{chats > 9 ? '9+' : chats}</span>}
    </IonButtons>
  );
};

/* Cierra el menú desde el propio elemento (no depende de ningún controlador global ni del id del DOM) */
let elementoMenu: HTMLIonMenuElement | null = null;
const cerrarMenu = async () => {
  if (elementoMenu && typeof elementoMenu.close === 'function') await elementoMenu.close();
};

/* Menú lateral con TODAS las páginas que el usuario tiene habilitadas (según "Permisos de páginas"). Se actualiza solo:
   al abrirlo, al volver a la app y cada 5 minutos — si le habilitan o quitan una página, el menú cambia sin cerrar sesión. */
const MenuPaginas: React.FC = () => {
  const navigate = useNavigate();
  const ubicacion = useLocation();
  const staff = obtenerStaffData();
  const [paginas, setPaginas] = useState<PaginaApp[]>(() => paginasVisibles());
  const chatsPendientes = usePendientesChats();

  const recalcular = useCallback(() => setPaginas(paginasVisibles()), []);

  useEffect(() => {
    const alCambiar = () => recalcular();
    window.addEventListener(EVENTO_PAGINAS, alCambiar);
    const alVolver = () => { if (document.visibilityState === 'visible') actualizarMisPaginas(); };
    document.addEventListener('visibilitychange', alVolver);
    actualizarMisPaginas();
    const cada = window.setInterval(actualizarMisPaginas, 5 * 60 * 1000);
    return () => {
      window.removeEventListener(EVENTO_PAGINAS, alCambiar);
      document.removeEventListener('visibilitychange', alVolver);
      window.clearInterval(cada);
    };
  }, [recalcular, staff?.id]);

  // Si cambia de usuario (cerró sesión y entró otro), se vuelve a leer
  useEffect(() => { recalcular(); actualizarMisPaginas(); }, [staff?.id, recalcular]);

  // Contador de chats por atender (sondeo compartido con el botón de las 3 rayitas)
  useEffect(() => iniciarSondeoChats(), []);
  useEffect(() => { consultarChatsPendientes(); }, [staff?.id, paginas]);

  // Notificaciones del teléfono cuando un cliente escribe (solo con la página Chats); al tocarlas se abre Chats
  useEffect(() => { iniciarPushStaff(); }, [staff?.id, paginas]);
  useEffect(() => {
    const abrir = () => { if (hayChatPorAbrir()) navigate('/chats'); };
    window.addEventListener(EVENTO_ABRIR_CHATS, abrir);
    abrir();
    return () => window.removeEventListener(EVENTO_ABRIR_CHATS, abrir);
  }, [navigate]);

  const ir = async (ruta: string) => {
    await cerrarMenu();
    navigate(ruta);
  };

  const activa = (ruta: string) => ubicacion.pathname === ruta || (ruta.length > 12 && ubicacion.pathname.startsWith(ruta));
  const principal = paginas.filter((p) => p.seccion === 'Principal');
  const admin = paginas.filter((p) => p.seccion === 'Administración');
  const fila = (nombre: string, ruta: string, icono: string) => (
    <IonItem key={ruta} button detail={false} lines="none" className={`menu-item ${activa(ruta) ? 'menu-item-activo' : ''}`} onClick={() => ir(ruta)}>
      <IonIcon slot="start" icon={icono} />
      <IonLabel>{nombre}</IonLabel>
      {ruta === '/chats' && chatsPendientes > 0 && <IonBadge slot="end" color="danger" className="menu-badge" aria-label={`${chatsPendientes} por atender`}>{chatsPendientes > 99 ? '99+' : chatsPendientes}</IonBadge>}
    </IonItem>
  );

  return (
    <IonMenu ref={(c) => { elementoMenu = ((c as unknown as { el?: HTMLIonMenuElement } | null)?.el ?? (c as unknown as HTMLIonMenuElement | null)); }} menuId={ID_MENU} contentId={ID_CONTENIDO} type="overlay" disabled={!staff} swipeGesture={false} className="menu-paginas"
      onIonWillOpen={() => { recalcular(); actualizarMisPaginas(); }}>
      <IonHeader>
        <IonToolbar className="menu-toolbar">
          <img src={marcaTickets} alt="T-ickets" className="menu-logo" />
          <IonTitle size="small">Menú</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="menu-content">
        {staff && (
          <div className="menu-usuario">
            <div className="menu-usuario-nombre">{String(staff.name || staff.username || 'Usuario')}</div>
            <div className="menu-usuario-perfil">{String(staff.perfil || '').replace('_', ' ')}</div>
          </div>
        )}
        <IonList lines="none" className="menu-lista">
          <IonListHeader>Principal</IonListHeader>
          {principal.map((p) => fila(p.nombre, p.ruta, ICONOS[p.icono] || menuOutline))}
          {FIJAS.map((f) => fila(f.nombre, f.ruta, f.icono))}
          {admin.length > 0 && <IonListHeader>Administración</IonListHeader>}
          {admin.map((p) => fila(p.nombre, p.ruta, ICONOS[p.icono] || menuOutline))}
        </IonList>
      </IonContent>
    </IonMenu>
  );
};

export default MenuPaginas;
