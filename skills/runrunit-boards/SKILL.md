---
name: runrunit-boards
description: Use esta skill sempre que o usuário mencionar Runrun.it, RunRunIt, "meus boards", "minhas tasks do Runrun", mover card entre etapas/estágios, criar task no Runrun.it, comentar em task do Runrun.it, ou pedir para listar/consultar boards, stages ou tasks dessa ferramenta. Cubra tanto pedidos explícitos ("cria uma task no Runrun") quanto implícitos ("põe isso no board", "muda esse card de etapa", "manda um comentário pro board"). Sempre use esta skill em vez de tentar chamar a API do Runrun.it do zero.
---

# Runrun.it — Manipulação de Boards via API

Skill para listar, consultar e manipular boards, stages, tasks e comentários no
Runrun.it usando a API REST oficial (v1.0), através do script
`scripts/runrunit.py`.

## Pré-requisitos (autenticação)

A API do Runrun.it exige dois headers em toda chamada: `App-Key` e
`User-Token`. Ambos ficam em **Configurações → Integrações e apps → API e
Webhooks** dentro do Runrun.it. (Acesso à API é recurso premium, disponível
só em certos planos pagos.)

Antes de usar qualquer comando desta skill, confirme que as variáveis de
ambiente abaixo estão definidas na sessão atual:

```bash
export RUNRUNIT_APP_KEY="..."
export RUNRUNIT_USER_TOKEN="..."
```

Se não estiverem definidas, **peça ao usuário as credenciais** (ou confirme
que ele já as configurou) antes de tentar qualquer chamada — nunca invente
ou reutilize chaves de uma sessão anterior sem confirmar que ainda são
válidas. Nunca imprima ou logue o valor completo das credenciais na
conversa.

## Como usar o script

Todos os comandos ficam em `scripts/runrunit.py` e imprimem a resposta da
API em JSON no stdout. Rode com `python3` (usa só biblioteca padrão, sem
dependências extras).

```bash
python3 scripts/runrunit.py <comando> [argumentos]
```

### Listar as etapas (stages) de um board

```bash
python3 scripts/runrunit.py stages <board_id>
```

Retorna id, nome, `stage_group` (`opened`/`closed`) e posição de cada
etapa. Use isso primeiro quando o usuário quiser mover uma task — você
precisa do `board_stage_id` de destino.

### Listar tasks

```bash
python3 scripts/runrunit.py tasks [--board_id ID] [--project_id ID] [--limit N]
```

### Ver detalhes de uma task

```bash
python3 scripts/runrunit.py task <task_id>
```

### Criar uma task

```bash
python3 scripts/runrunit.py create-task --project-id ID --title "Título da task" \
  --type-id ID [--responsible-id ID] [--desired-date 2026-08-01T18:00:00-03:00]
```

`project_id`, `title` e `type_id` são obrigatórios pela API. Se o usuário
não souber o `project_id` ou `type_id`, use `tasks --project_id ...` ou
peça pra ele checar no Runrun.it — a skill não adivinha esses IDs.

### Comentar numa task

```bash
python3 scripts/runrunit.py comment <task_id> "texto do comentário"
```

### Listar comentários de uma task

```bash
python3 scripts/runrunit.py comments <task_id>
```

### Mover uma task para outra etapa

```bash
python3 scripts/runrunit.py move-task <task_id> <board_stage_id>
```

O endpoint de mover task foi **confirmado em teste real** (2026-07-17):
`POST /tasks/:id/move` com body `{"board_stage_id": X}` retorna 200 e move o
card. Observação: o `PUT /tasks/:id` com `{"task": {"board_stage_id": X}}`
retorna 200 mas **ignora silenciosamente** o campo — não use para mover.

## Referência rápida de endpoints confirmados

| Ação | Método | Rota |
|---|---|---|
| Listar stages de um board | GET | `/boards/:board_id/stages` |
| Listar tasks | GET | `/tasks` |
| Detalhe de uma task | GET | `/tasks/:id` |
| Criar task | POST | `/tasks` (body `{"task": {...}}`) |
| Listar comentários de uma task | GET | `/tasks/:task_id/comments` |
| Criar comentário em task | POST | `/comments` (body `{"task_id": X, "text": "..."}`) |
| Mover task de stage | POST | `/tasks/:id/move` (body `{"board_stage_id": X}`) — confirmado em teste real |

Documentação completa: https://runrun.it/api/documentation (limite de 100
requisições/minuto; suporte em help@runrun.it).

## Boas práticas ao usar esta skill

- Sempre rode `stages <board_id>` antes de mover uma task, para confirmar
  o `board_stage_id` certo em vez de assumir um número.
- Ao criar tasks ou comentar, confirme com o usuário o `project_id` /
  `task_id` corretos se não estiverem óbvios na conversa — não adivinhe.
- Ao criar uma task já em um board, inclua `board_id` e `board_stage_id` no objeto `task` do `POST /tasks` (confirmado em teste real; o script aceita apenas os campos básicos — para board, faça a chamada com esses campos extras).
- Para descobrir projetos e tipos de task, a API tem `GET /projects` e `GET /task_types` (leitura simples com os mesmos headers).
- Erros da API vêm no campo `error` do JSON retornado (ex.: 401 =
  credenciais erradas, 429 = rate limit estourado, esperar 1 minuto).
- Nunca exiba `App-Key`/`User-Token` completos de volta pro usuário.
