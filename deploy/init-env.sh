#!/bin/sh
# Создаёт .env для docker-compose.yml: домен и случайные ключи, сгенерированные прямо на сервере.
# Использование: deploy/init-env.sh <домен или IP сервера>
# Для IP домен берётся вида 1-2-3-4.sslip.io — он указывает на этот IP, и Caddy получает на него сертификат.
set -eu
cd "$(dirname "$0")/.."
if [ -f .env ]; then
  echo ".env уже есть — не трогаю (ключи менять нельзя: кадровые файлы зашифрованы HR_FILES_KEY)"
  exit 0
fi
TARGET=${1:?Укажите домен или IP сервера: deploy/init-env.sh 1.2.3.4}
case "$TARGET" in
  *[!0-9.]*) DOMAIN="$TARGET" ;;
  *) DOMAIN="$(echo "$TARGET" | tr . -).sslip.io" ;;
esac
umask 077
{
  echo "ERP_DOMAIN=$DOMAIN"
  echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
  echo "PAYROLL_HASH_KEY=$(openssl rand -hex 32)"
  echo "HR_FILES_KEY=$(openssl rand -base64 32)"
} > .env
echo "Создан .env для https://$DOMAIN"
echo "Сохраните копию .env в надёжном месте: без HR_FILES_KEY кадровые файлы не открыть."
