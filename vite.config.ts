import { defineConfig, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  base: "/frontend_vqa_live/",
  server: {
    host: "::",
    port: 5173,
    allowedHosts: [
      "rich-concrete-perch.ngrok-free.app"
    ],
    proxy: {
      '/api/cqa': {
        target: 'http://127.0.0.1:3003',
        changeOrigin: true,
        router: async () => {
          try {
            const r3003 = await fetch('http://127.0.0.1:3003/api/health');
            if (r3003.ok) return 'http://127.0.0.1:3003';
          } catch {}
          try {
            const r3001 = await fetch('http://127.0.0.1:3001/api/health');
            if (r3001.ok) return 'http://127.0.0.1:3001';
          } catch {}
          return 'http://127.0.0.1:3002';
        }
      },
      '/api': 'http://localhost:5989',
    },
  },
  preview: {
    port: 5173,
    allowedHosts: [
      "vqa-live-fbapf3gudhdwgyes.southindia-01.azurewebsites.net",
      "localhost"
    ],
    proxy: {
      '/api/cqa': {
        target: 'http://127.0.0.1:3003',
        changeOrigin: true,
        router: async () => {
          try {
            const r3003 = await fetch('http://127.0.0.1:3003/api/health');
            if (r3003.ok) return 'http://127.0.0.1:3003';
          } catch {}
          try {
            const r3001 = await fetch('http://127.0.0.1:3001/api/health');
            if (r3001.ok) return 'http://127.0.0.1:3001';
          } catch {}
          return 'http://127.0.0.1:3002';
        }
      },
      '/api': 'http://localhost:5989',
    },
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    {
      name: 'redirect-missing-slash',
      configureServer(server: ViteDevServer) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/frontend_vqa_live') {
            res.writeHead(301, { Location: '/frontend_vqa_live/' });
            res.end();
          } else {
            next();
          }
        });
      },
      configurePreviewServer(server: import("vite").PreviewServer) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/frontend_vqa_live') {
            res.writeHead(301, { Location: '/frontend_vqa_live/' });
            res.end();
          } else {
            next();
          }
        });
      }
    }
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
