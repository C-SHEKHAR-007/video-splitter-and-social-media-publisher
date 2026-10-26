import './render/fontFaces'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { EngineGate } from './components/Setup/EngineSetup'
import { installTestHooks } from './dev/testHooks'
import { startTheme } from './store/themeStore'
import './index.css'

startTheme()
installTestHooks()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EngineGate>
      <App />
    </EngineGate>
  </StrictMode>,
)
