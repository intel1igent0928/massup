import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5188,
    strictPort: true,
    host: true,
    // Запросы /api из Mini App уходят на наш сервер (порт 3000).
    proxy: { '/api': 'http://localhost:3000' },
  },
});
