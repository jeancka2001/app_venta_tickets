import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import axios from 'axios';
import { obtenerStaffData, staffAuthHeaders } from './staffAuth';
import { puedoVer } from './permisosPaginas';

/* Notificaciones en el teléfono cuando un cliente escribe en el chat. Solo se registra a quien tiene la página Chats; el
   servidor vuelve a comprobar el permiso cada vez que envía.

   Necesita android/app/google-services.json (Firebase, paquete ec.ticketsEC.ventas): sin ese archivo, pedir el registro
   CIERRA la app en Android, así que vite.config.ts apaga todo (__PUSH_LISTO__) hasta que exista y se vuelva a compilar. */
declare const __PUSH_LISTO__: boolean;

const URL_PUSH = 'https://api.t-ickets.com/ms_login/api/v1/push';
const KEY_TOKEN = 'fcmTokenStaff';
export const EVENTO_ABRIR_CHATS = 'tkv-abrir-chats';

const disponible = () => typeof __PUSH_LISTO__ !== 'undefined' && __PUSH_LISTO__ && Capacitor.isNativePlatform();
const cabeceras = () => ({ headers: { ...staffAuthHeaders(), 'Content-Type': 'application/json' }, timeout: 15000 });

let escuchando = false;
let registradoPara = 0; // usuario ya ligado a este teléfono en esta sesión de la app
let abrirPendiente = false;

export const hayChatPorAbrir = () => { const v = abrirPendiente; abrirPendiente = false; return v; };

const enviarToken = async (token: string) => {
  const staff = obtenerStaffData();
  if (!staff) return;
  try {
    const { data } = await axios.post(`${URL_PUSH}/dispositivo`, { token, app: 'ventas' }, cabeceras());
    if (data?.success) registradoPara = staff.id;
  } catch { /* sin conexión: se reintenta en la siguiente revisión */ }
};

/* Se puede llamar muchas veces: solo trabaja cuando hay un usuario con Chats que aún no está registrado */
export const iniciarPushStaff = async (): Promise<void> => {
  if (!disponible()) return;
  const staff = obtenerStaffData();
  if (!staff || !puedoVer('chats') || registradoPara === staff.id) return;
  try {
    let estado = await PushNotifications.checkPermissions();
    if (estado.receive === 'prompt' || estado.receive === 'prompt-with-rationale') estado = await PushNotifications.requestPermissions();
    if (estado.receive !== 'granted') return;
    if (!escuchando) {
      escuchando = true;
      await PushNotifications.addListener('registration', (t) => {
        try { localStorage.setItem(KEY_TOKEN, t.value); } catch { /* sin storage */ }
        enviarToken(t.value);
      });
      await PushNotifications.addListener('registrationError', (e) => console.warn('[push] error al registrar', e));
      await PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
        if (a.notification.data?.tipo !== 'chat') return;
        abrirPendiente = true;
        window.dispatchEvent(new CustomEvent(EVENTO_ABRIR_CHATS));
      });
    }
    await PushNotifications.register();
  } catch (e) {
    console.warn('[push] no se pudo iniciar', e);
  }
};

/* Al cerrar sesión este teléfono deja de recibir los avisos */
export const bajaPushStaff = async (): Promise<void> => {
  registradoPara = 0;
  let token: string | null = null;
  try { token = localStorage.getItem(KEY_TOKEN); } catch { /* sin storage */ }
  if (!token) return;
  try { await axios.post(`${URL_PUSH}/dispositivo/baja`, { token }, cabeceras()); } catch { /* sin conexión */ }
};
