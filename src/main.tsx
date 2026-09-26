import './render/fontFaces'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { EngineGate } from './components/Setup/EngineSetup'
import { installTestHooks } from './dev/testHooks'
import './index.css'

installTestHooks()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EngineGate>
      <App />
    </EngineGate>
  </StrictMode>,
)
