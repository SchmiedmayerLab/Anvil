//
// This source file is part of the Anvil project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors
//
// SPDX-License-Identifier: MIT
//

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'anvil-core/styles.css';
import './app.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
