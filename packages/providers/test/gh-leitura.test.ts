import { describe, expect, it } from 'vitest';
import { classificarGh, MSG_GH_SO_LEITURA } from '../src/index.js';

/**
 * O `gh` do agente só lê (v0.15): o daemon só roda o que `classificarGh` aceita. Tudo o que é ambíguo é
 * recusado (falha fechada), e o repositório citado volta para o daemon conferir com os da tarefa.
 */
describe('classificarGh', () => {
  it.each<[string, string[]]>([
    ['pr view com json', ['pr', 'view', '12', '--json', 'title,body']],
    ['pr list com -R', ['pr', 'list', '-R', 'org/app', '--state', 'open']],
    ['pr diff', ['pr', 'diff', '3']],
    ['pr checks', ['pr', 'checks', '3']],
    ['pr status', ['pr', 'status']],
    ['issue view com comentários', ['issue', 'view', '5', '--comments']],
    ['issue list por rótulo', ['issue', 'list', '--label', 'bug']],
    ['run view com log das falhas', ['run', 'view', '99', '--log-failed']],
    ['run list', ['run', 'list']],
    ['run list por workflow (-w é --workflow)', ['run', 'list', '-w', 'ci.yml']],
    ['repo view', ['repo', 'view', 'org/app']],
    ['pr list estruturado', ['pr', 'list', '-R', 'org/app', '--state', 'merged', '--label', 'bug', '--author', 'eu', '--base', 'main', '-L', '20', '--json', 'number']],
    ['issue list estruturado', ['issue', 'list', '--assignee', 'eu', '--state', 'all', '--limit', '5']],
    ['pr checks sem vigiar', ['pr', 'checks', '3', '--required']],
    ['jq sem ambiente', ['pr', 'view', '3', '--json', 'title', '--jq', '.title']],
    ['api de comentários da PR', ['api', 'repos/org/app/pulls/3/comments']],
    ['api com barra inicial', ['api', '/repos/org/app/pulls']],
    ['api com -X GET, paginação e jq', ['api', '-X', 'GET', 'repos/org/app/issues', '--paginate', '--jq', '.[].title']],
    ['api com -X get minúsculo', ['api', '-X', 'get', 'repos/org/app/issues']],
    ['api com --method=GET', ['api', '--method=GET', 'repos/org/app/issues']],
    ['api com -XGET colado', ['api', '-XGET', 'repos/org/app/issues']],
    ['api com -X GET e campos (viram query)', ['api', '-X', 'GET', 'repos/org/app/issues', '-f', 'state=open', '-F', 'per_page=100']],
    ['api com Accept', ['api', 'repos/org/app/pulls/3', '-H', 'Accept: application/vnd.github.diff']],
    ['api com flags de leitura', ['api', 'repos/org/app/pulls', '-i', '--silent', '--cache', '1h', '-q', '.[0]', '-t', '{{.}}']],
    ['api com placeholders', ['api', 'repos/{owner}/{repo}/pulls']],
    ['api com query string', ['api', 'repos/org/app/issues?state=all&per_page=5']],
    ['-R antes do subcomando', ['pr', '-R', 'org/app', 'view', '3']],
    ['--repo= colado', ['pr', 'view', '3', '--repo=org/app']],
    ['-R colado', ['pr', 'view', '3', '-Rorg/app']],
    ['-R com host github.com', ['pr', 'view', '3', '-R', 'github.com/org/app']],
    ['URL da PR do mesmo repositório que o -R', ['pr', 'view', 'https://github.com/org/app/pull/3', '-R', 'org/app']],
    ['branch com barra', ['pr', 'view', 'feature/login']],
  ])('lê: %s', (_nome, argv) => {
    expect(classificarGh(argv)).toMatchObject({ leitura: true });
  });

  it.each<[string, string[]]>([
    ['pr create', ['pr', 'create']],
    ['pr comment', ['pr', 'comment', '3', '-b', 'x']],
    ['pr merge', ['pr', 'merge']],
    ['pr ready', ['pr', 'ready']],
    ['pr edit', ['pr', 'edit']],
    ['pr checkout', ['pr', 'checkout', '3']],
    ['issue create', ['issue', 'create']],
    ['issue close', ['issue', 'close', '5']],
    ['issue comment', ['issue', 'comment']],
    ['api -X POST', ['api', '-X', 'POST', 'repos/org/app/issues']],
    ['api -X Post', ['api', '-X', 'Post', 'repos/org/app/issues']],
    ['api --method=PATCH', ['api', '--method=PATCH', 'repos/org/app/issues/1']],
    ['api --method PUT', ['api', '--method', 'PUT', 'repos/org/app/issues/1/lock']],
    ['api -XDELETE', ['api', '-XDELETE', 'repos/org/app']],
    ['api -X=DELETE', ['api', '-X=DELETE', 'repos/org/app']],
    ['api -X sem valor', ['api', 'repos/org/app', '-X']],
    ['api -f sem -X GET vira POST', ['api', 'repos/org/app/issues', '-f', 'title=x']],
    ['api --raw-field= sem -X GET', ['api', 'repos/org/app/issues', '--raw-field=title=x']],
    ['api --field sem -X GET', ['api', 'repos/org/app/issues', '--field', 'title=x']],
    ['api -X GET seguido de -X POST', ['api', '-X', 'GET', '-X', 'POST', 'repos/org/app/issues']],
    ['api --input', ['api', '--input', 'corpo.json', 'repos/org/app/issues']],
    ['api -F com arquivo mesmo em GET', ['api', '-X', 'GET', 'repos/org/app/issues', '-F', 'q=@/etc/passwd']],
    ['api override de método por cabeçalho', ['api', 'repos/org/app/issues', '-H', 'X-HTTP-Method-Override: POST']],
    ['api cabeçalho Authorization', ['api', 'repos/org/app', '-H', 'Authorization: token x']],
    ['api --hostname', ['api', '--hostname', 'ghe.empresa.com', 'repos/org/app']],
    ['api --verbose', ['api', '--verbose', 'repos/org/app']],
    ['api flag desconhecida', ['api', '--preview', 'x', 'repos/org/app']],
    ['api bools curtos combinados', ['api', '-iX', 'POST', 'repos/org/app/issues']],
    ['api URL absoluta', ['api', 'https://api.github.com/repos/org/app']],
    ['api caminho fora de repos', ['api', 'user']],
    ['api caminho com ..', ['api', 'repos/org/app/../../outra/coisa/pulls']],
    ['api caminho codificado', ['api', 'repos/org/app/%2e%2e/x']],
    ['api repos sem nome', ['api', 'repos/org']],
    ['api placeholder misturado', ['api', 'repos/{owner}/outro/pulls']],
    ['api sem caminho', ['api']],
    ['api com dois caminhos', ['api', 'repos/org/app', 'repos/outra/coisa']],
    ['api graphql mutation', ['api', 'graphql', '-f', 'query=mutation { addStar(input: {starrableId: "x"}) { clientMutationId } }']],
    ['api graphql mutation nomeada', ['api', 'graphql', '-f', 'query=mutation Estrela { x }']],
    ['api graphql query de arquivo', ['api', 'graphql', '-F', 'query=@arq.graphql']],
    ['api graphql sem query', ['api', 'graphql', '-F', 'n=1']],
    ['api graphql --input', ['api', 'graphql', '--input', 'q.json']],
    ['api graphql de consulta', ['api', 'graphql', '-f', 'query=query { viewer { login } }']],
    ['api graphql com variável', ['api', 'graphql', '-F', 'n=3', '-f', 'query=query($n: Int!) { viewer { repositories(first: $n) { totalCount } } }']],
    ['api /graphql', ['api', '/graphql', '-f', 'query=query { viewer { login } }']],
    ['jq env no api', ['api', 'repos/org/app', '--jq', 'env.GH_TOKEN']],
    ['jq $ENV no api', ['api', 'repos/org/app', '-q', '$ENV.GH_TOKEN']],
    ['jq --jq=env', ['api', 'repos/org/app', '--jq=env']],
    ['jq -q colado', ['api', 'repos/org/app', '-q$ENV']],
    ['jq env no pr view', ['pr', 'view', '3', '--json', 'title', '--jq', 'env']],
    ['jq $ENV no pr list', ['pr', 'list', '--json', 'number', '-q', '$ENV']],
    ['jq env no run view', ['run', 'view', '9', '--json', 'jobs', '-q', '[env][0]']],
    ['-q em curtos combinados', ['pr', 'view', '3', '--json', 'title', '-cq', 'env']],
    ['search prs', ['search', 'prs', 'is:open']],
    ['search prs com -R', ['search', 'prs', 'is:open', '-R', 'org/app']],
    ['search com OR', ['search', 'issues', 'x OR repo:outra/coisa', '-R', 'org/app']],
    ['search code', ['search', 'code', 'GH_TOKEN', '--repo', 'org/app']],
    ['pr list --search', ['pr', 'list', '--search', 'is:draft']],
    ['pr list --search com repo:', ['pr', 'list', '--search', 'repo:outra/coisa is:open']],
    ['issue list -S', ['issue', 'list', '-S', 'org:outra']],
    ['issue list --search=', ['issue', 'list', '--search=user:alguem']],
    ['pr list -S colado', ['pr', 'list', '-Sowner:alguem']],
    ['issue list -S em curtos combinados', ['issue', 'list', '-xS', 'x']],
    ['pr checks --watch', ['pr', 'checks', '3', '--watch']],
    ['pr checks --watch=true', ['pr', 'checks', '3', '--watch=true']],
    ['pr checks --interval', ['pr', 'checks', '3', '--interval', '5']],
    ['pr checks -i colado', ['pr', 'checks', '3', '-i5']],
    ['alias set', ['alias', 'set', 'x', 'pr merge']],
    ['auth token', ['auth', 'token']],
    ['auth login', ['auth', 'login']],
    ['extension install', ['extension', 'install', 'x']],
    ['secret set', ['secret', 'set', 'X']],
    ['workflow run', ['workflow', 'run', 'ci.yml']],
    ['repo clone', ['repo', 'clone', 'org/app']],
    ['config set', ['config', 'set', 'editor', 'vim']],
    ['argv vazio', []],
    ['grupo desconhecido', ['foo', 'bar']],
    ['subcomando desconhecido', ['pr', 'foo']],
    ['grupo sem subcomando', ['pr']],
    ['flag desconhecida antes do subcomando', ['pr', '--bogus', 'view', 'create']],
    ['-- antes do subcomando', ['pr', '--', 'create']],
    ['flag antes do grupo', ['--help', 'pr', 'view']],
    ['--web', ['pr', 'view', '3', '--web']],
    ['-w em pr view', ['pr', 'view', '3', '-w']],
    ['--hostname em pr', ['pr', 'view', '3', '--hostname', 'x']],
    ['-R com host de fora', ['pr', 'view', '3', '-R', 'ghe.empresa.com/org/app']],
    ['-R sem dono', ['pr', 'view', '3', '-R', 'app']],
    ['-R sem valor', ['pr', 'view', '3', '-R']],
    ['-R vazio', ['pr', 'view', '3', '--repo=']],
    ['dois -R diferentes', ['pr', 'view', '3', '-R', 'org/app', '-R', 'outra/coisa']],
    ['-R escondido em curtos combinados', ['pr', 'view', '3', '-cR', 'outra/coisa']],
    ['URL de PR de outro repositório que o -R', ['pr', 'view', 'https://github.com/outra/coisa/pull/3', '-R', 'org/app']],
    ['URL que não é de PR nem issue', ['pr', 'view', 'https://example.com/x']],
    ['repo view sem dono', ['repo', 'view', 'app']],
  ])('recusa: %s', (_nome, argv) => {
    const resultado = classificarGh(argv);
    expect(resultado.leitura).toBe(false);
    if (!resultado.leitura) expect(resultado.motivo).toBeTruthy();
  });

  it.each<[string[], string | null]>([
    [['pr', 'view', '3', '-R', 'org/app'], 'org/app'],
    [['pr', 'view', '3', '--repo=org/app'], 'org/app'],
    [['pr', 'view', '3', '-R', 'github.com/org/app'], 'org/app'],
    [['pr', 'view', '3'], null],
    [['api', 'repos/org/app/pulls'], 'org/app'],
    [['api', '/repos/org/app'], 'org/app'],
    [['api', 'repos/{owner}/{repo}/pulls'], null],
    [['repo', 'view', 'org/app'], 'org/app'],
    [['repo', 'view', 'https://github.com/org/app'], 'org/app'],
    [['repo', 'view'], null],
    [['issue', 'view', 'https://github.com/org/app/issues/5'], 'org/app'],
  ])('repositório de %j é %s', (argv, repo) => {
    expect(classificarGh(argv)).toEqual({ leitura: true, repo });
  });

  it.each<[string[], string]>([
    [['api', '-X', 'POST', 'repos/org/app/issues'], 'só faz GET'],
    [['api', 'repos/org/app/issues', '-f', 'title=x'], 'viram POST'],
    [['api', '-X', 'GET', 'repos/org/app/issues', '-F', 'q=@/etc/passwd'], 'não lê arquivos'],
    [['api', 'repos/org/app', '--jq', 'env.GH_TOKEN'], 'não lê o ambiente'],
    [['pr', 'list', '--json', 'number', '-q', '$ENV'], 'não lê o ambiente'],
    [['api', 'graphql', '-f', 'query=query { viewer { login } }'], 'gh api repos/{dono}/{repo}/... para ler'],
    [['search', 'prs', 'is:open', '-R', 'org/app'], 'Busca em texto livre não é aceita'],
    [['pr', 'list', '-S', 'is:open', '-R', 'org/app'], 'Busca em texto livre não é aceita'],
    [['pr', 'checks', '3', '--watch'], 'sem --watch'],
    [['pr', 'view', '3', '-cR', 'outra/coisa'], 'combinadas com -R'],
    [['pr', 'create'], 'não é de leitura'],
  ])('recusa %j pelo motivo certo', (argv, trecho) => {
    const resultado = classificarGh(argv);
    expect(resultado.leitura).toBe(false);
    if (!resultado.leitura) expect(resultado.motivo).toContain(trecho);
  });

  it('a mensagem aponta as ferramentas do Bayeux', () => {
    expect(MSG_GH_SO_LEITURA).toBe(
      'O gh do agente só lê PRs e issues. Mudanças no GitHub são do Bayeux: use entregar_para_revisao, mover_coluna ou atualizar_campos_issue.',
    );
  });
});
