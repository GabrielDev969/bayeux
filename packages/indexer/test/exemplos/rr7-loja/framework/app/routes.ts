import { index, layout, prefix, route, type RouteConfig } from '@react-router/dev/routes';

export default [
  index('routes/home.tsx'),
  route('produtos', 'routes/produtos.tsx', [route(':id', 'routes/produto.tsx')]),
  layout('routes/layout.tsx', [route('sobre', 'routes/sobre.tsx')]),
  ...prefix('conta', [route('pedidos', 'routes/pedidos.tsx')]),
  route(variavel, 'routes/dinamica.tsx'),
] satisfies RouteConfig;
