# Procedência e licenças das skills

Este diretório é a **fonte única** das skills do Claude Code deste usuário:
`~/.claude/skills` é um symlink apontando para cá, e o
`setup-claude-multiconta.sh` replica esse symlink para as contas de trabalho.
Ou seja, tudo que está aqui fica ativo em todas as contas e projetos.

## Skills próprias

| Skill | Origem |
|---|---|
| `pace-seller-outline` | Escrita internamente. |
| `runrunit-boards` | Escrita internamente (inclui `scripts/runrunit.py`). |

## Skills de terceiros

As 20 skills abaixo foram copiadas de
`~/Desktop/Thiago/autohive/honeycomb-hub/.claude/skills/` (onde também estão
versionadas). **Esta pasta passou a ser a cópia ativa** — o runtime lê daqui
pelo symlink, não do honeycomb-hub. Ao atualizar uma skill, atualize aqui;
a cópia do honeycomb-hub não tem mais efeito sobre o runtime.

`api-design`, `codebase-design`, `design-to-code`, `domain-modeling`,
`grill-me`, `grill-with-docs`, `grilling`, `impeccable`,
`improve-codebase-architecture`, `postgres-patterns`, `react-doctor`,
`react-native-expert`, `react-native-unistyles-v3`, `react-patterns`,
`react-performance`, `react-testing`, `remotion-best-practices`,
`revenue-centric-design`, `ui-ux-pro-max`, `web-design-guidelines`

### Licenças

Os arquivos `LICENSE` originais foram preservados junto de cada skill e **não
devem ser removidos**. Resumo:

- **MIT** — `api-design`, `postgres-patterns` (`LICENSE.ECC` e
  `LICENSE.ANTIGRAVITY`), `react-native-expert`, `react-native-unistyles-v3`,
  `react-patterns`, `react-performance`, `react-testing`, `ui-ux-pro-max`.
  Titulares: Affaan Mustafa, Jacek Pudysz, Next Level Builder, entre outros.
  Redistribuição permitida mantendo o aviso de copyright.

- **`revenue-centric-design` — licença source-available, NÃO open-source.**
  Condições que continuam valendo nesta cópia:
  1. **Atribuição obrigatória** a Richard (@richardrx no X), autor das ideias
     originais, com link para a fonte.
  2. **Proibido** usar o material para projetar, construir, otimizar ou
     divulgar produtos de **apostas, cassino ou jogos de azar a dinheiro real**
     (incluindo loot boxes e real-money gaming).
  3. A licença deve ser **preservada na íntegra** em qualquer cópia ou
     derivado — é por isso que o arquivo `revenue-centric-design/LICENSE`
     precisa continuar aqui.

- `react-performance` é adaptado das React Best Practices da Vercel
  Engineering (https://github.com/vercel-labs/agent-skills).

### Nota sobre a skill `impeccable`

Ela inclui um sistema de hooks (`scripts/hook-admin.mjs`, `hook.mjs`) capaz de
registrar `PostToolUse` no `settings.json` e rodar automaticamente após
edições de arquivo. **Esses hooks NÃO foram ativados** — a skill está
disponível para uso sob demanda, mas nada executa sozinho. Se um dia quiser
ativá-los, é uma decisão consciente: passariam a rodar em todos os projetos.
