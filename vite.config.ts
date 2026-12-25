import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { api } from './server/api.ts'
import { alsRequest, sendeAntwort } from './server/http.ts'

/** "npm run dev": komplette App ohne Google, Claude oder Server. Alles liegt nur im Arbeitsspeicher. */
function demo(): Plugin {
  return {
    name: 'demo-server',
    apply: 'serve',
    async configureServer(server) {
      const { simulierteUmgebung } = await import('./dev/simulation.ts')
      const { u } = simulierteUmgebung(1500)
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next()
        const anfrage = await alsRequest(req, `http://${req.headers.host}`)
        if (!anfrage) return next(new Error('Anfrage zu groß'))
        const antwort = await api(u, anfrage)
        // Statt zu Google geht es direkt zurück, angemeldet als Anna.
        const ziel = antwort.headers.get('location')
        if (ziel?.startsWith('https://accounts.google.com')) {
          const p = new URL(ziel).searchParams
          const code = Buffer.from(`anna@example.com|${p.get('scope')}`).toString('base64url')
          antwort.headers.set('Location', `/api/oauth/callback?${new URLSearchParams({ code, state: p.get('state')! })}`)
        }
        await sendeAntwort(res, antwort)
      })
    },
  }
}

/** Der Hinweis in index.html ist nur zu sehen, wenn ein Webserver den Quellordner statt der gebauten App ausliefert. */
const ohneHinweis: Plugin = {
  name: 'ohne-hinweis',
  transformIndexHtml: (html) => html.replace(/<!--hinweis-->[\s\S]*<!--\/hinweis-->/, '<p>Wird geladen …</p>'),
}

export default defineConfig({
  plugins: [react(), demo(), ohneHinweis],
  // Manche Webserver kennen die Endung .mjs nicht, der Browser verweigert dann den PDF-Teil.
  build: { rollupOptions: { output: {
    assetFileNames: (d) => (d.names[0]?.endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]'),
  } } },
})
