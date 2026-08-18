#!/usr/bin/env bash
# =========================================================================
# Backup do PostgreSQL.
#
# USO:
#   npm run backup
#   BACKUP_DIR=/caminho/backups BACKUP_RETENTION=14 npm run backup
#
# Requer o utilitário `pg_dump` instalado (pacote postgresql-client).
# Usa a mesma DATABASE_URL da aplicação — nenhuma credencial fica aqui.
#
# IMPORTANTE — ONDE GUARDAR:
#   Backup guardado apenas na mesma máquina não protege contra perda da
#   máquina/conta. Copie os arquivos para fora (S3, Backblaze, Drive).
#   O Render também mantém backups próprios do PostgreSQL nos planos
#   pagos, mas ter uma cópia SUA é o que protege contra perder acesso à
#   conta.
#
#   Os arquivos contêm dados pessoais de clientes e hashes de senha —
#   guarde com acesso restrito. Já estão no .gitignore.
# =========================================================================
set -euo pipefail

# Carrega o .env local, se existir (em produção as variáveis já vêm do ambiente).
if [ -f .env ]; then
  set -a; . ./.env; set +a
fi

: "${DATABASE_URL:?ERRO: DATABASE_URL não definida}"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION="${BACKUP_RETENTION:-7}"

if ! command -v pg_dump > /dev/null 2>&1; then
  echo "ERRO: pg_dump não encontrado. Instale o postgresql-client:"
  echo "  Ubuntu/Debian: sudo apt-get install postgresql-client"
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP=$(date +%Y-%m-%dT%H-%M-%S)
ARQUIVO="$BACKUP_DIR/comando-$STAMP.dump"

echo "Gerando backup..."
# -Fc = formato comprimido do PostgreSQL, restaurável com pg_restore.
pg_dump "$DATABASE_URL" -Fc -f "$ARQUIVO"

# Validação: um backup que ninguém abriu não é backup, é um arquivo.
# pg_restore -l lista o conteúdo sem restaurar nada — se o dump estiver
# corrompido ou truncado, falha aqui.
if ! pg_restore -l "$ARQUIVO" > /dev/null 2>&1; then
  echo "FALHA: o backup foi gerado mas não passou na validação."
  echo "Arquivo mantido para análise: $ARQUIVO"
  exit 1
fi

TABELAS=$(pg_restore -l "$ARQUIVO" | grep -c "TABLE DATA" || true)
TAMANHO=$(du -h "$ARQUIVO" | cut -f1)
echo "Backup criado e validado: $ARQUIVO ($TAMANHO, $TABELAS tabela(s) com dados)"

# Retenção — só depois de o novo backup ter sido validado. Nunca
# apagamos backups antigos antes de ter certeza de que o novo presta.
TOTAL=$(ls -1 "$BACKUP_DIR"/comando-*.dump 2>/dev/null | wc -l)
if [ "$TOTAL" -gt "$RETENTION" ]; then
  ls -1t "$BACKUP_DIR"/comando-*.dump | tail -n +$((RETENTION + 1)) | while read -r antigo; do
    rm -f "$antigo"
    echo "  removido (retenção $RETENTION): $(basename "$antigo")"
  done
fi
