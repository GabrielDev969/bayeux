/* eslint-disable @typescript-eslint/no-require-imports -- script CommonJS do electron-builder */
// Roda depois de o electron-builder montar o app e antes de assiná-lo.
// A cópia dos extraResources perde o bit de execução do spawn-helper do node-pty (o terminal
// do login das contas). Sem ele, o terminal não abre; corrigir em tempo de execução mexeria
// num arquivo dentro do app assinado.
const { chmodSync, existsSync, readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');

exports.default = async function depoisDeEmpacotar(contexto) {
  const app = readdirSync(contexto.appOutDir).find((nome) => nome.endsWith('.app'));
  const recursos = app ? join(contexto.appOutDir, app, 'Contents', 'Resources') : join(contexto.appOutDir, 'resources');
  const prebuilds = join(recursos, 'daemon', 'node_modules', 'node-pty', 'prebuilds');
  if (!existsSync(prebuilds)) throw new Error(`node-pty não está no pacote: ${prebuilds}`);
  let corrigidos = 0;
  for (const plataforma of readdirSync(prebuilds)) {
    const helper = join(prebuilds, plataforma, 'spawn-helper');
    if (!existsSync(helper)) continue;
    chmodSync(helper, statSync(helper).mode | 0o755);
    corrigidos++;
  }
  if (corrigidos === 0 && process.platform !== 'win32') throw new Error('spawn-helper do node-pty não encontrado no pacote.');
};
