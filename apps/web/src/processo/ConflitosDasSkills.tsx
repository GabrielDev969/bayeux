import { NOTA_CONFLITO, type ConflitosDaSkill } from '@bayeux/core';

/** Trechos das skills que o Bayeux faz no lugar delas, por skill e linha (a skill nunca é reescrita). */
export function ConflitosDasSkills({ conflitos }: { conflitos: ConflitosDaSkill[] }) {
  if (conflitos.length === 0) return null;
  return (
    <section aria-label="Trechos das skills que conflitam com o processo" className="flex flex-col gap-1.5">
      <h3 className="text-[12px] font-medium text-texto">Trechos das skills que o Bayeux faz no lugar delas</h3>
      {conflitos.map((c) => (
        <div key={c.skill} className="flex flex-col gap-0.5 rounded-md border border-borda bg-superficie-2 px-2.5 py-1.5">
          <p className="font-mono text-[12px] text-texto">{c.skill}</p>
          <ul className="flex flex-col gap-0.5">
            {c.trechos.map((t) => (
              <li key={`${t.linha}:${t.trecho}`} className="text-[12px] text-texto-2">
                <span className="font-mono">linha {t.linha}</span>: <code className="font-mono text-texto">{t.trecho}</code> — {NOTA_CONFLITO}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
