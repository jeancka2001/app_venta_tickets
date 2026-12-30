import { useCallback, useEffect, useState } from 'react';
import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonPage, IonSpinner, IonTitle, IonToast, IonToolbar } from '@ionic/react';
import { chevronBackOutline } from 'ionicons/icons';
import { useNavigate, useParams } from 'react-router-dom';
import { localidadesDelEvento } from '../utils/panelesAdmin';
import { EditarAsientos, type LocalidadEvento } from './AdminLocalidadesEditor';
import './Paneles.css';

/* Vender > "Agregar o quitar sillas y mesas" (pagina evento_sillas, con el evento asignado): /venta/:codigoEvento/sillas.
   Elige la localidad y abre el mismo editor de asientos del admin, pero sin cambiar el tipo ni los boletos por precio.
   Los asientos vendidos, reservados o impresos nunca se quitan (lo verifica el backend). */
const TIPOS: Record<string, string> = { correlativo: 'Correlativo', fila: 'Por filas', mesa: 'Por mesas' };

const SillasEvento: React.FC = () => {
  const { codigoEvento = '' } = useParams<{ codigoEvento: string }>();
  const navigate = useNavigate();
  const [locs, setLocs] = useState<LocalidadEvento[] | null>(null);
  const [error, setError] = useState('');
  const [abierta, setAbierta] = useState<number | null>(null);
  const [toast, setToast] = useState<{ texto: string; ok: boolean } | null>(null);

  const cargar = useCallback(async () => {
    const r = await localidadesDelEvento(codigoEvento);
    if (r.success) { setLocs(r.data || []); setError(''); } else setError(r.message || 'No se pudieron cargar las localidades');
  }, [codigoEvento]);
  useEffect(() => { cargar(); }, [cargar]);

  const actual = abierta != null ? (locs || []).find((l) => l.id_localidades === abierta) : undefined;

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar className="venta-toolbar">
          <IonButtons slot="start">
            <IonButton onClick={() => (actual ? setAbierta(null) : navigate(-1))}><IonIcon icon={chevronBackOutline} slot="icon-only" /></IonButton>
          </IonButtons>
          <IonTitle size="small">Agregar o quitar sillas</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <div className="pn-contenedor">
          {error && <div className="pn-error">{error}</div>}
          {!locs && !error && <div className="pn-cargando"><IonSpinner name="crescent" /></div>}
          {actual ? (
            <EditarAsientos codigoEvento={codigoEvento} loc={actual} soloSillas toast={(texto, ok = true) => setToast({ texto, ok })}
              onCerrar={() => setAbierta(null)} onCambio={cargar} />
          ) : (locs || []).map((l) => (
            <div key={l.id_localidades} className="pn-card pn-card-click" onClick={() => setAbierta(l.id_localidades)}>
              <div className="pn-lista-top"><span className="pn-lista-nombre">{l.localidad}</span><span className="pn-badge pn-b-info">{TIPOS[l.tipo] || l.tipo}</span></div>
              <div className="pn-lista-pie">{l.asientos} asientos · {l.ocupados} vendidos o reservados · {l.asientos - l.ocupados} libres</div>
            </div>
          ))}
          {locs && !locs.length && <div className="pn-vacio">Este evento no tiene localidades.</div>}
        </div>
        <IonToast isOpen={!!toast} message={toast?.texto} duration={3500} color={toast && !toast.ok ? 'danger' : undefined} onDidDismiss={() => setToast(null)} />
      </IonContent>
    </IonPage>
  );
};

export default SillasEvento;
