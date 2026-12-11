import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/app.css'
import '@web/library/styles/appshell.css'
import '@web/library/styles/ui.css'
import '@web/library/styles/charts.css'
import '@web/library/styles/treegraph.css'
import '@web/library/styles/sortabletable.css'
import '@web/library/styles/mdeditor.css'
import '@web/library/styles/themes/dnd.css'
import { App } from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
