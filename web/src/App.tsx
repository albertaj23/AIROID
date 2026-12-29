import { useState } from 'react';
import { BrowserRouter } from 'react-router';
import { AppProviders } from './app/AppProviders';
import { AppRoutes } from './app/AppRoutes';
import { Decor } from './components/ambient/Decor';
import { SmoothScroll } from './components/shell/SmoothScroll';
import { createServices } from './app/services';
import './styles.css';
import './styles/scroll.css';

export function App() {
  const [services] = useState(() => createServices());
  return (
    <AppProviders services={services}>
      <Decor />
      <SmoothScroll />
      <div className="app-root">
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </div>
    </AppProviders>
  );
}
