import React from 'react';
import { createRoot } from 'react-dom/client';
import { EmbedApp } from './EmbedApp';
createRoot(document.getElementById('root')!).render(<React.StrictMode><EmbedApp /></React.StrictMode>);
