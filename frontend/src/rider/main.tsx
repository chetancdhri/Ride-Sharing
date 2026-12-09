import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DemoBanner } from '../shared/DemoBanner';
import RiderApp from './RiderApp';
import '../shared/base.css';
import './rider.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RiderApp />
    <DemoBanner />
  </StrictMode>,
);
