import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({
  plugins: [tailwindcss(), sveltekit({
    adapter: adapter({ pages: 'ui/build', assets: 'ui/build' }),
    files: { routes: 'ui/src/routes', assets: 'ui/static', appTemplate: 'ui/src/app.html' },
  })],
  server: { host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true,
      configure(proxy) { proxy.on('proxyReq', (proxyReq, req) => {
        if (['http://127.0.0.1:5173', 'http://localhost:5173'].includes(req.headers.origin)) proxyReq.setHeader('origin', 'http://127.0.0.1:3000');
      }); } } } },
});
