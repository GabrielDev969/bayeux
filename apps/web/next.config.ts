import type { NextConfig } from 'next';

/**
 * Exportação estática (D-001): sem rotas de API, server actions ou renderização no servidor.
 * Toda a lógica e os dados vêm do daemon.
 */
const config: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  transpilePackages: ['@bayeux/core'],
  devIndicators: false,
};

export default config;
