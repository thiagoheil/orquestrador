#!/bin/bash
#
# setup-claude-multiconta.sh
#
# Configura 3 "contas" do Claude Code (pessoal, beirario, pacetech) usando
# CLAUDE_CONFIG_DIR, compartilhando skills/commands/CLAUDE.md/settings do
# ~/.claude principal via symlink, mas mantendo credenciais de login separadas
# por conta.
#
# Uso:
#   chmod +x setup-claude-multiconta.sh
#   ./setup-claude-multiconta.sh
#
# Depois de rodar, adicione os aliases sugeridos no final ao seu ~/.zshrc
# (ou ~/.bashrc) e faça o login uma vez em cada conta nova.

set -e

MAIN_DIR="$HOME/.claude"
WORK_DIRS=("$HOME/.claude-beirario" "$HOME/.claude-pacetech")

# Itens do ~/.claude principal que devem ser compartilhados entre as contas.
# Ajuste esta lista se tiver outros arquivos/pastas que queira compartilhar
# (ex: .claude.json com MCP servers, etc.)
SHARE_ITEMS=("skills" "commands" "CLAUDE.md" "settings.json" "projects")

if [ ! -d "$MAIN_DIR" ]; then
  echo "Não encontrei $MAIN_DIR. Rode 'claude' pelo menos uma vez com sua conta pessoal antes de continuar."
  exit 1
fi

echo "Diretório principal: $MAIN_DIR"
echo

for dir in "${WORK_DIRS[@]}"; do
  echo "==> Configurando $dir"
  mkdir -p "$dir"

  for item in "${SHARE_ITEMS[@]}"; do
    src="$MAIN_DIR/$item"
    dst="$dir/$item"

    if [ ! -e "$src" ]; then
      echo "    (pulando '$item': não existe em $MAIN_DIR)"
      continue
    fi

    if [ -L "$dst" ]; then
      echo "    '$item' já é um symlink, recriando..."
      rm "$dst"
    elif [ -e "$dst" ]; then
      echo "    '$item' já existe em $dir e NÃO é symlink — pulando para não sobrescrever."
      echo "    (mova/remova manualmente $dst se quiser linkar)"
      continue
    fi

    ln -s "$src" "$dst"
    echo "    linkado: $item -> $src"
  done
  echo
done

echo "Pronto. Agora adicione isto ao seu ~/.zshrc (ou ~/.bashrc):"
echo
cat <<'EOF'
# --- Claude Code multi-conta ---
alias claude-beirario='CLAUDE_CONFIG_DIR=$HOME/.claude-beirario claude'
alias claude-pacetech='CLAUDE_CONFIG_DIR=$HOME/.claude-pacetech claude'
# conta pessoal continua usando o comando "claude" normal
# --- fim Claude Code multi-conta ---
EOF
echo
echo "Depois rode 'source ~/.zshrc' (ou reabra o terminal) e faça o primeiro login em cada conta nova:"
echo "  claude-beirario   -> /login com <e-mail da conta beirario>"
echo "  claude-pacetech   -> /login com <e-mail da conta pacetech>"
echo
echo "A partir daí, cada alias já abre logado direto na conta certa, todos lendo"
echo "as mesmas skills/commands/CLAUDE.md do seu ~/.claude principal."
