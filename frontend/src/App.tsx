import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import RiderPage from './pages/RiderPage';
import DriverPage from './pages/DriverPage';
import OpsPage from './pages/OpsPage';
import { simulator, useSimulator } from './sim/simulator';

export default function App() {
  const sim = useSimulator();
  return (
    <div className="app">
      <nav className="topbar">
        <div className="brand"><span className="brand-mark">◉</span> Rideshare</div>
        <div className="tabs">
          <NavLink to="/" end>Ride &amp; order</NavLink>
          <NavLink to="/driver">Drive</NavLink>
          <NavLink to="/ops">Operations</NavLink>
        </div>
        <button className={`sim-chip ${sim.enabled ? 'on' : ''}`} onClick={() => simulator.setEnabled(!sim.enabled)}
                title="Simulated driver apps that ping their location and (on autopilot) complete trips">
          <span className="sim-dot" />Fleet sim {sim.enabled ? `on · ${sim.drivers.length} drivers` : 'off'}
        </button>
      </nav>
      <main>
        <Routes>
          <Route path="/" element={<RiderPage />} />
          <Route path="/driver" element={<DriverPage />} />
          <Route path="/ops" element={<OpsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
