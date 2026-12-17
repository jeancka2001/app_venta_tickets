/* Ticketera del ultimo usuario que entro (tickets / mushuc), para el logo y los colores de la app
   (ver utils/marcaApp.ts). Se guarda aparte del token para que la pantalla de bloqueo siga con la
   marca del usuario aunque su sesion ya haya vencido; se borra al cerrar sesion a proposito. */
export const STAFF_PLATAFORMA_KEY = 'staffPlataforma';

/* Aviso de que la sesion cambio (entro o salio alguien): la marca de la app se actualiza al momento. */
export const EVENTO_SESION_STAFF = 'staff-sesion';
