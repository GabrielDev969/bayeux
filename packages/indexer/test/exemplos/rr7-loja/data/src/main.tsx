import { createBrowserRouter } from 'react-router-dom';
import Inicio from './paginas/Inicio';
import Carrinho from './paginas/Carrinho';

const rotas = [
  { index: true, Component: Inicio },
  {
    path: 'carrinho',
    element: <Carrinho />,
    children: [{ path: 'finalizar', lazy: () => import('./paginas/Finalizar') }],
  },
];

export const roteador = createBrowserRouter([{ path: '/', children: rotas }]);
