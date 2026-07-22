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
  "accounts": {
    "pessoal":  { "label": "Pessoal",   "configDir": "~/.claude" },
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
  autocomplete, clique em "Procurar pasta…" para navegar pelas pastas do
  disco, ou digite o caminho direto. Deixe em branco para usar a pasta onde
  o servidor foi iniciado.
- **Conta**: fica em "auto" (decide pela rota configurada) ou você pode
  forçar uma conta específica.
- **Tarefa**: o texto pedido ao Claude. Enter envia, Shift+Enter quebra
  linha.

O dashboard detecta a conta pela pasta, dispara `claude -p "..." --output-format
stream-json` usando o `CLAUDE_CONFIG_DIR` daquela conta, e transmite os
eventos (texto do agente, tool calls, resultados) ao vivo no painel
correspondente — sem precisar de logout/login manual.

Como cada disparo é um processo separado, dá pra mandar tarefas pra mais
de uma conta e elas rodam em paralelo, cada uma no seu painel.

## Skills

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
