import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import DriverApp from './DriverApp';
import '../shared/base.css';
import './driver.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DriverApp />
  </StrictMode>,
);
