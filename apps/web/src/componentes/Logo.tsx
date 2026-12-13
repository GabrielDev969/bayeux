/**
 * Marca do Bayeux: o ícone do app na versão do tema (a outra fica escondida pelo CSS, sem esperar o JS).
 * Arquivos em public/marca, gerados por apps/desktop/scripts/gerar-icones.py.
 */
export function Logo({ tamanho = 20 }: { tamanho?: number }) {
  return (
    <span className="logo-bayeux inline-flex shrink-0" style={{ width: tamanho, height: tamanho }} aria-hidden="true">
      <img src="/marca/icone-escuro.png" alt="" width={tamanho} height={tamanho} className="logo-escuro" />
      <img src="/marca/icone-claro.png" alt="" width={tamanho} height={tamanho} className="logo-claro" />
    </span>
  );
}
