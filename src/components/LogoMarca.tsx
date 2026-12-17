import React from 'react';
import { useMarca } from '../utils/marcaApp';

/* Logo de la ticketera del usuario (T-ickets o Mushuc Ticket) */
const LogoMarca: React.FC<{ className?: string }> = ({ className }) => {
  const marca = useMarca();
  return <img src={marca.logo} alt={marca.nombre} className={className} />;
};

export default LogoMarca;
