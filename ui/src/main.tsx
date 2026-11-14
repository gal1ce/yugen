import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { watch_presses } from './lib/pressed'

// on a touch screen nothing is selectable but what says so: see the
// (pointer: coarse) body in index.css for why it is done here and not there
if (window.matchMedia('(pointer: coarse)').matches)
    document.addEventListener('selectstart', (e) => {
        const at = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement
        if (!at?.closest('input, textarea, [contenteditable], .select-text')) e.preventDefault()
    })

watch_presses()

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <App />
    </StrictMode>,
)
