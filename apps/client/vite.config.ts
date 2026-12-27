import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The server a worktree runs for itself listens where VO_SERVER_PORT says (8787 when nothing is said),
// so several checkouts can run side by side. Read from the environment of the process only.
const port = Number(process.env.VO_SERVER_PORT) || 8787;
const server = `http://127.0.0.1:${port}`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // A dev tunnel, to try the office inside Teams from a local machine.
    allowedHosts: ['.devtunnels.ms'],
    proxy: {
      '/api': server,
      // Pages and checks the server answers itself, outside the API.
      '/privacy': server,
      '/terms': server,
      '/healthz': server,
      '/readyz': server,
      '/ws': { target: `ws://127.0.0.1:${port}`, ws: true },
    },
  },
});
