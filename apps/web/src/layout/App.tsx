'use client';

import { ProvedorDicas } from '@/componentes/ui/dica';
import { AppProvider } from '@/estado/AppContexto';
import { Shell } from './Shell';

export function App() {
  return (
    <AppProvider>
      <ProvedorDicas delayDuration={400}>
        <Shell />
      </ProvedorDicas>
    </AppProvider>
  );
}
