#!/usr/bin/env bash
# =========================================================================
# Restauração de um backup do PostgreSQL.
#
# USO:
#   npm run restore ./backups/comando-2026-08-18T02-00-00.dump
#
# ⚠️  ESTA OPERAÇÃO SUBSTITUI OS DADOS ATUAIS.
#   Antes de tocar no banco, o script:
#     1. valida o arquivo de backup;
#     2. gera um backup de segurança do estado ATUAL;
#     3. pede confirmação explícita digitada.
#
#   PARE A APLICAÇÃO antes de restaurar (no Render: suspenda o serviço).
#   Restaurar com a aplicação no ar deixa conexões ativas escrevendo
#   durante a restauração, com resultado imprevisível.
# =========================================================================
set -euo pipefail

if [ -f .env ]; then
  set -a; . ./.env; set +a
fi

: "${DATABASE_URL:?ERRO: DATABASE_URL não definida}"

ARQUIVO="${1:-}"
if [ -z "$ARQUIVO" ]; then
  echo "USO: npm run restore <caminho-do-backup.dump>"
  exit 1
fi

if [ ! -f "$ARQUIVO" ]; then
  echo "ERRO: arquivo não encontrado: $ARQUIVO"
  exit 1
fi

for cmd in pg_restore pg_dump; do
  if ! command -v "$cmd" > /dev/null 2>&1; then
    echo "ERRO: $cmd não encontrado. Instale o postgresql-client."
    exit 1
  fi
done

# 1. Valida o backup ANTES de mexer no banco atual.
echo "Validando backup: $ARQUIVO"
if ! pg_restore -l "$ARQUIVO" > /dev/null 2>&1; then
  echo "BACKUP INVÁLIDO — restauração abortada. O banco atual NÃO foi alterado."
  exit 1
fi
TABELAS=$(pg_restore -l "$ARQUIVO" | grep -c "TABLE DATA" || true)
echo "  válido — $TABELAS tabela(s) com dados"

# 2. Backup de segurança do estado atual (restaurar o arquivo errado é
#    um erro comum e caro; esta cópia permite desfazer).
SEGURANCA="./backups/pre-restore-$(date +%Y-%m-%dT%H-%M-%S).dump"
mkdir -p ./backups
echo "Salvando estado atual em: $SEGURANCA"
pg_dump "$DATABASE_URL" -Fc -f "$SEGURANCA"

# 3. Confirmação explícita.
echo ""
echo "Isto vai SUBSTITUIR os dados atuais do banco pelo conteúdo do backup."
printf "Digite RESTAURAR para confirmar: "
read -r RESPOSTA
if [ "$RESPOSTA" != "RESTAURAR" ]; then
  echo "Cancelado. Nada foi alterado."
  exit 1
fi

echo "Restaurando..."
# --clean --if-exists remove os objetos antigos antes de recriar.
# --no-owner evita erros de permissão quando o usuário do banco gerenciado
# é diferente do usuário que gerou o dump.
pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" "$ARQUIVO"

echo ""
echo "Restauração concluída."
echo "Suba a aplicação e CONFIRME O LOGIN antes de considerar finalizado —"
echo "contagem de tabelas não prova que o sistema voltou a funcionar."
echo "Backup do estado anterior: $SEGURANCA"
