import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// One origin for the browser: each API prefix is routed to the service that owns it,
// exactly like nginx does in the container image (see nginx.conf). No CORS needed.
const host = process.env.API_HOST ?? 'localhost';
const svc = (port: number) => ({ target: `http://${host}:${port}`, changeOrigin: true });
const actuator = (name: string, port: number) => ({
  ...svc(port),
  rewrite: (p: string) => p.replace(new RegExp(`^/svc/${name}`), ''),
});

// Three separate portals, one build: traveller app at /, partner (driver) app at /driver/, admin at /admin/.
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        traveller: resolve(__dirname, 'index.html'),
        driver: resolve(__dirname, 'driver/index.html'),
        admin: resolve(__dirname, 'admin/index.html'),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api/v1/trips': svc(8080),
      '/api/v1/drivers': svc(8081),
      '/api/v1/pricing': svc(8082),
      '/svc/trip': actuator('trip', 8080),
      '/svc/location': actuator('location', 8081),
      '/svc/pricing': actuator('pricing', 8082),
      '/svc/matching': actuator('matching', 8083),
    },
  },
});
