import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import './stil.css'

// Unverschlüsselt aufgerufen: sofort auf die sichere Adresse wechseln.
if (location.protocol === 'http:' && location.hostname !== 'localhost') location.replace(location.href.replace(/^http:/, 'https:'))

createRoot(document.getElementById('app')!).render(<App />)
