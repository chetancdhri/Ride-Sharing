import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DemoBanner } from '../shared/DemoBanner';
import AdminApp from './AdminApp';
import '../shared/base.css';
import './admin.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AdminApp />
    <DemoBanner />
  </StrictMode>,
);
