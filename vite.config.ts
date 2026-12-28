import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    base: env['VITE_BASE_PATH'] ?? '/',
    plugins: [tailwindcss()],
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'maplibre-vendor',
                test: /[\\/]node_modules[\\/]maplibre-gl[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    worker: {
      format: 'es',
    },
    server: {
      host: true,
      allowedHosts: true,
      port: 5173,
      strictPort: true,
    },
  };
});
