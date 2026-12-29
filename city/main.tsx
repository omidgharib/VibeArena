import React from 'react'
import { createRoot } from 'react-dom/client'
import { City } from './City.tsx'
import './theme.css'

createRoot(document.getElementById('root')!).render(<City/>)
