// Verificação manual do modo plano com o Claude Code real (gasta alguns centavos com o Haiku).
// Uso: node scripts/verificar-modo-plano.mjs <pasta-vazia>
import { definirFerramentas } from '@bayeux/mcp-server';
import { ClaudeCodeProvider } from '../dist/index.js';

const pasta = process.argv[2];
const status = [];
const ctx = {
  atualizarStatus: async (s) => (status.push(s), 'ok'),
  concluirEtapa: async () => 'ok',
  pedirAjuda: async () => 'ok',
  registrarMemoria: async () => 'ok',
};
const p = new ClaudeCodeProvider();
const { id } = await p.iniciarSessao({
  cwd: pasta,
  pastaTarefa: '.bayeux/tarefas/T-001',
  promptSistema: 'Chame atualizar_status com estudando antes de planejar.',
  ferramentas: definirFerramentas(ctx),
  regrasPermissao: [],
  modo: 'plano',
  modelo: 'haiku',
});
const vistos = [];
for await (const e of p.enviar(id, 'Planeje criar um arquivo ola.txt com "oi". Seja breve: apresente o plano e espere a aprovação.')) {
  if (e.tipo === 'delta') continue;
  vistos.push(e.tipo === 'pergunta' ? `pergunta:${e.conteudo.tipo}` : e.tipo === 'modo' ? `modo:${e.modo}` : e.tipo === 'ferramenta' ? `ferramenta:${e.nome}` : e.tipo);
  if (e.tipo === 'pergunta') {
    const r = e.conteudo.tipo === 'plano' ? { tipo: 'permissao', decisao: 'permitir', motivo: '' } : { tipo: 'permissao', decisao: 'negar', motivo: 'teste' };
    await p.responderPergunta(id, e.id, r);
  }
  if (e.tipo === 'fim') console.log('fim:', e.resultado, e.mensagem ?? '');
}
console.log(vistos.join('\n'));
console.log('status MCP:', status.join(','));
console.log('custo:', await p.custo(id));
