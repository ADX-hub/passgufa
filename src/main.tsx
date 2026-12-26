import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/figtree'
import './index.css'
import App from './App.tsx'
import { watchForUpdates } from './ui/appUpdate.ts'
import { watchBackButton } from './ui/backButton.ts'

watchBackButton()
void watchForUpdates()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
