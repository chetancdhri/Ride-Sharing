import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DemoBanner } from '../shared/DemoBanner';
import DriverApp from './DriverApp';
import '../shared/base.css';
import './driver.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DriverApp />
    <DemoBanner />
  </StrictMode>,
);
