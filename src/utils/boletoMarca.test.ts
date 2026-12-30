import { describe, expect, it } from 'vitest';
import { datosBoletoValidos, enlaceBoletoMarca } from './boletoMarca';

const b64 = (o: object) => btoa(unescape(encodeURIComponent(JSON.stringify(o))));
const DATOS = b64({ nombreConcierto: 'Expoferia Ñandú', localidad: 'General', id: 5 });
const LINK = `https://api.t-ickets.com/ticket_pdf/${DATOS}`;

describe('boleto con la marca de la ticketera', () => {
  it('Mushuc: el mismo boleto en su pagina /boleto/<datos>', () => {
    expect(enlaceBoletoMarca(LINK, 'mushuc')).toBe(`https://conciertos.mushucticket.com/boleto/${DATOS}`);
    expect(enlaceBoletoMarca(`${LINK}?x=1`, 'mushuc')).toBe(`https://conciertos.mushucticket.com/boleto/${DATOS}`);
  });

  it('Tickets (o sin sesion): el enlace de siempre', () => {
    expect(enlaceBoletoMarca(LINK, 'tickets')).toBe(LINK);
    expect(enlaceBoletoMarca(LINK, null)).toBe(LINK);
  });

  it('enlace raro o con datos que no se leen: se deja el de Tickets', () => {
    expect(enlaceBoletoMarca('https://api.t-ickets.com/otro/abc', 'mushuc')).toBe('https://api.t-ickets.com/otro/abc');
    expect(enlaceBoletoMarca('https://api.t-ickets.com/ticket_pdf/%%%no-es-base64', 'mushuc')).toBe('https://api.t-ickets.com/ticket_pdf/%%%no-es-base64');
    expect(enlaceBoletoMarca('', 'mushuc')).toBe('');
  });

  it('lee base64 url-safe, sin relleno y con %', () => {
    const urlSafe = DATOS.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(datosBoletoValidos(urlSafe)).toBe(true);
    expect(datosBoletoValidos(encodeURIComponent(DATOS))).toBe(true);
    expect(datosBoletoValidos(btoa('no es json'))).toBe(false);
  });
});
