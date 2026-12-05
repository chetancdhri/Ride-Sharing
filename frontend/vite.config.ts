import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// One origin for the browser: each API prefix is routed to the service that owns it,
// exactly like nginx does in the container image (see nginx.conf). No CORS needed.
const host = process.env.API_HOST ?? 'localhost';
const svc = (port: number) => ({ target: `http://${host}:${port}`, changeOrigin: true });
const actuator = (name: string, port: number) => ({
  ...svc(port),
  rewrite: (p: string) => p.replace(new RegExp(`^/svc/${name}`), ''),
});

// PHONE=1 (./run.sh phone): serve on the local network over HTTPS with a self-signed certificate, because
// phone browsers only give a page GPS access on a secure (https) origin. localhost works without it.
const phone = process.env.PHONE === '1';

// Three separate portals, one build: traveller app at /, partner (driver) app at /driver/, admin at /admin/.
export default defineConfig({
  plugins: phone ? [react(), basicSsl()] : [react()],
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
    host: phone ? true : undefined,
    proxy: {
      '/api/v1/auth': svc(8080),
      '/api/v1/trips': svc(8080),
      '/api/v1/drivers': svc(8081),
      '/api/v1/pricing': svc(8082),
      '/api/v1/routes': svc(8082),
      '/api/v1/places': svc(8082),
      // Demo only: the fleet simulator's endpoint for bringing drivers to a pickup that has none.
      '/sim': { ...svc(8090), rewrite: (p: string) => p.replace(/^\/sim/, '') },
      '/svc/trip': actuator('trip', 8080),
      '/svc/location': actuator('location', 8081),
      '/svc/pricing': actuator('pricing', 8082),
      '/svc/matching': actuator('matching', 8083),
    },
  },
});
