import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function strictProductionCspPlugin(): Plugin {
  return {
    name: 'strict-prod-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html
        .replace("script-src 'self' 'unsafe-inline'", "script-src 'self'")
        .replace(' ws://localhost:* ws://127.0.0.1:*', '');
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), strictProductionCspPlugin()],
  server: {
    port: 5173,
    host: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom'],
          'firebase-vendor': [
            'firebase/app',
            'firebase/auth',
            'firebase/firestore',
            'firebase/functions',
          ],
          'lucide-vendor': ['lucide-react'],
        },
      },
    },
  },
});
