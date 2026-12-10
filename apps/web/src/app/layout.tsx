import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Bayeux',
  description: 'Projetos prontos para desenvolver com IA.',
};

/** Aplica o tema salvo antes da primeira pintura, para não piscar. */
const scriptTema = `(function(){try{var t=localStorage.getItem('bayeux.tema')||'sistema';if(t==='sistema'){t=matchMedia('(prefers-color-scheme: dark)').matches?'escuro':'claro'}document.documentElement.dataset.tema=t}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" data-tema="claro" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: scriptTema }} />
      </head>
      <body className="overflow-hidden text-sm">{children}</body>
    </html>
  );
}
