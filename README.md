# claude-dashboard

Dashboard web local que centraliza o uso do Claude Code entre suas 3 contas
(pessoal, Beira Rio, Pace Tech), escolhendo automaticamente qual conta usar
com base na pasta/projeto informado — e acompanhando em tempo real o que
cada agente está fazendo (texto, tool calls, resultados).

## Pré-requisitos

1. As 3 contas já configuradas com `CLAUDE_CONFIG_DIR` separados (veja o
   script `setup-claude-multiconta.sh`) e cada uma já logada pelo menos uma
   vez (`/login` dentro de cada `CLAUDE_CONFIG_DIR`).
2. Node.js >= 18 instalado.
3. O comando `claude` disponível no PATH (Claude Code CLI instalado).

## Instalação

```bash
npm install
```

## Configuração das rotas

Copie o exemplo e ajuste para os caminhos reais dos seus projetos:

```bash
cp config.example.json config.json
```

Edite `config.json`:

```json
{
  "port": 4173,
  "claudeBin": "",
  "accounts": {
    "pessoal":  { "label": "Pessoal",   "configDir": "" },
    "beirario": { "label": "Beira Rio", "configDir": "~/.claude-beirario" },
    "pacetech": { "label": "Pace Tech", "configDir": "~/.claude-pacetech" }
  },
  "routes": [
    { "match": "beirario", "account": "beirario" },
    { "match": "pacetech", "account": "pacetech" }
  ],
  "default": "pessoal",
  "projects": [
    { "name": "Beira Rio - Integrações", "path": "~/dev/beirario-integracoes" }
  ]
}
```

- `match` é uma substring do **caminho da pasta** do projeto (case-insensitive).
- A primeira rota que bater é usada. Se nenhuma bater, usa `default`.
- `projects` são os **favoritos** que aparecem no dashboard — também dá pra
  cadastrar/remover favoritos direto pela interface, sem editar o JSON.
- **`configDir` vazio (`""`) = conta pessoal padrão.** Importante: *não* use
  `"~/.claude"` para a conta pessoal. O login pessoal fica em `~/.claude.json`
  (na HOME), e definir `CLAUDE_CONFIG_DIR=~/.claude` faz o Claude procurar o
  login em `~/.claude/.claude.json` — outro arquivo — resultando em
  "Not logged in". Deixando vazio, o dashboard não sobrescreve a variável e o
  login padrão é usado. As contas de trabalho, essas sim, apontam para seus
  próprios diretórios.
- `claudeBin` é opcional: se vazio, o dashboard localiza o binário `claude`
  sozinho (PATH, `~/.local/bin`, `~/.claude/local`, Homebrew, `/usr/local/bin`).
  Preencha com o caminho completo só se a detecção automática falhar — o
  caminho detectado aparece no terminal ao iniciar.

## Uso

```bash
npm start
```

Sobe um servidor local em `http://localhost:4173` (porta configurável em
`config.json`) e abre o navegador automaticamente. A página mostra um painel
por conta (status idle/running, última tarefa, atividade atual e log em
tempo real).

Na barra de comando, embaixo:

- **Pasta do projeto**: escolha um favorito ou um caminho recente pelo
  autocomplete, clique em **"📂 Procurar pasta…"** para abrir o seletor
  nativo do Finder (macOS) e escolher a pasta visualmente, ou digite o
  caminho direto. Deixe em branco para usar a pasta onde o servidor foi
  iniciado. O botão **"★ Salvar nos favoritos"** guarda a pasta atual da
  barra como favorito (pergunta o nome).
- **Conta**: fica em "auto" (decide pela rota configurada) ou você pode
  forçar uma conta específica.
- **Permissão**: modo de permissão do agente naquela tarefa (veja abaixo).
- **Tarefa**: o texto pedido ao Claude. Enter envia, Shift+Enter quebra
  linha.

O dashboard detecta a conta pela pasta, dispara `claude -p "..." --output-format
stream-json` usando o `CLAUDE_CONFIG_DIR` daquela conta, e transmite os
eventos (texto do agente, tool calls, resultados) ao vivo no painel
correspondente — sem precisar de logout/login manual.

Cada conta executa uma tarefa por vez (uma segunda tarefa na mesma conta
enquanto a primeira roda é recusada). Se uma tarefa travar ou você quiser
abortá-la, use o botão **"■ parar"** no cabeçalho do painel. Como contas
diferentes são processos separados, dá pra mandar tarefas pra mais de uma
conta e elas rodam em paralelo, cada uma no seu painel.

## Segurança

O servidor executa um agente com permissão de mexer nos seus arquivos —
quem consegue falar com ele consegue rodar comandos na sua máquina. Duas
proteções por isso:

- Ele escuta **apenas em `127.0.0.1`**, nunca na rede.
- Toda requisição precisa vir com `Host` de localhost e, se tiver `Origin`,
  ela também precisa ser localhost. Sem isso, um site malicioso poderia
  apontar o próprio domínio para `127.0.0.1` (**DNS rebinding**) e, do ponto
  de vista do navegador, virar "mesma origem" — driblando o CORS e acionando
  tarefas na sua máquina. Requisições fora desse padrão levam `403`.

Ainda assim, vale ter em mente: **qualquer processo rodando na sua máquina
consegue chamar a API** enquanto o dashboard está no ar. Não há autenticação.
Se isso te incomodar, suba o dashboard só quando for usar.

Sobre o modo de permissão: `bypassPermissions` remove todas as barreiras do
agente. Prefira `acceptEdits` no dia a dia.

## Continuidade de conversa (memória)

Cada **pasta de projeto** mantém sua própria conversa contínua. O dashboard
guarda o `session_id` devolvido pelo Claude Code em `data/threads.json` e
passa `--resume` nas mensagens seguintes — então dá pra conversar de verdade
("faz X" → "agora ajusta aquilo") sem repetir o contexto a cada mensagem.

A linha acima do campo de tarefa mostra o estado: *"conversa: continuando ·
3 msgs · US$0,42 · Pessoal"*. O botão **"↺ nova conversa"** descarta a thread
daquela pasta, e a próxima mensagem começa do zero.

Duas observações:

- A thread é **por pasta**, então falar do projeto A não polui o contexto do
  projeto B.
- A sessão pertence à conta que a criou. Se você trocar a conta de uma pasta
  que já tem conversa, o dashboard começa uma sessão nova em vez de tentar
  retomar (retomar sessão de outra conta falharia).

## Modos de permissão

No modo `-p` (não interativo) o agente **não consegue te pedir aprovação**: ou
a ação já está autorizada, ou a tarefa morre sem fazer nada. Por isso o modo
é escolhido antes de enviar:

- **`acceptEdits`** (padrão) — aceita edições de arquivo e comandos comuns.
  É o que resolve a maioria dos bloqueios sem abrir tudo.
- **`plan`** — o agente só planeja, não executa nada.
- **`bypassPermissions`** — ⚠ ignora *todas* as checagens. O agente executa
  qualquer comando sem barreira. Use só quando souber exatamente o que está
  pedindo.

O padrão fica em `"permissionMode"` no `config.json`.

## Pastas liberadas para os agentes

Por padrão o agente só enxerga a pasta do projeto. Para liberar outras (ex.:
consultar um repositório vizinho), use a seção **"Pastas liberadas para os
agentes"** no rodapé do dashboard — elas viram `--add-dir` em toda tarefa e
ficam salvas em `"allowedDirs"` no `config.json`.

Isso substitui ter que editar `additionalDirectories` no
`~/.claude/settings.json` global — que, além de ser mais invasivo, não pode
ser feito pelo próprio agente no modo `-p`.

## Skills

São **22 skills** versionadas: 2 próprias (`pace-seller-outline`,
`runrunit-boards`) e 20 de terceiros trazidas do `honeycomb-hub` (React,
UI/UX, API design, Postgres, etc.). A procedência e as licenças de cada uma
estão em [`skills/PROCEDENCIA.md`](skills/PROCEDENCIA.md) — vale ler antes de
mexer, porque uma delas (`revenue-centric-design`) tem licença restritiva que
exige atribuição e proíbe uso em produtos de aposta.

As skills pessoais compartilhadas entre as contas vivem em
[`skills/`](skills/) neste repositório (versionadas no git). O
`~/.claude/skills` do seu usuário é um **symlink** apontando para essa
pasta — e `setup-claude-multiconta.sh` symlinka `~/.claude/skills` para as
outras contas normalmente, então todas as contas continuam enxergando as
mesmas skills. Para adicionar/editar uma skill, mexa direto em
`skills/<nome>/SKILL.md` aqui no repo.

## Limitações

- Cada tarefa roda em modo "print" (`-p`, não interativo) — ele executa e
  retorna o resultado, não mantém uma conversa aberta tipo REPL. Pra sessão
  interativa continua sendo melhor abrir `claude` (ou o alias da conta) direto
  no terminal.
- As quotas/limites de uso de cada conta continuam sendo os da própria
  assinatura — o dashboard só organiza o disparo, não "empresta" quota
  entre contas.
- O servidor só escuta em `127.0.0.1` (não é exposto na rede).
