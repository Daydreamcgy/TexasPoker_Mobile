import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import ServerInfoPage from './ServerInfoPage'
import './index.css'

const isCapacitorLocal =
  typeof window !== 'undefined' &&
  window.location.hostname === 'localhost' &&
  window.location.protocol === 'http:'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isCapacitorLocal ? <ServerInfoPage /> : <App />}
  </StrictMode>,
)
