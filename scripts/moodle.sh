#!/usr/bin/env bash
#
# Moodle Solver local stand controller. Runs inside WSL, see Makefile.
#
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

PROJECT_NAME="${MOODLE_SOLVER_PROJECT:-moodle-solver}"
RUNTIME_DIR="${MOODLE_SOLVER_RUNTIME:-${HOME}/.local/share/moodle-solver}"
MOODLE_DIR="${RUNTIME_DIR}/moodle"
SEED_FILE="${RUNTIME_DIR}/seed.php"
COMPOSE_FILE="${RUNTIME_DIR}/docker-compose.yml"
ENV_FILE="${RUNTIME_DIR}/.env"

MOODLE_BRANCH="${MOODLE_SOLVER_MOODLE_BRANCH:-MOODLE_405_STABLE}"
THEME_BRANCH="${MOODLE_SOLVER_THEME_BRANCH:-MOODLE_405}"
MOODLE_REPO="${MOODLE_SOLVER_MOODLE_REPO:-https://github.com/moodle/moodle.git}"
THEME_REPO="${MOODLE_SOLVER_THEME_REPO:-https://github.com/gjbarnard/moodle-theme_adaptable.git}"

WEB_PORT="${MOODLE_SOLVER_PORT:-8000}"
WWWROOT="http://127.0.0.1:${WEB_PORT}"

MOODLE_PHP_IMAGE="${MOODLE_SOLVER_PHP_IMAGE:-moodlehq/moodle-php-apache:8.3-bookworm}"
POSTGRES_IMAGE="${MOODLE_SOLVER_POSTGRES_IMAGE:-postgres:16.16-alpine}"
REGISTRY_MIRROR="${MOODLE_SOLVER_REGISTRY_MIRROR:-mirror.gcr.io}"

DB_NAME="${MOODLE_SOLVER_DB_NAME:-moodle}"
DB_USER="${MOODLE_SOLVER_DB_USER:-moodle}"
DB_PASSWORD="${MOODLE_SOLVER_DB_PASSWORD:-moodle}"

ADMIN_USER="admin"
ADMIN_PASSWORD="${MOODLE_SOLVER_ADMIN_PASSWORD:-Admin123!}"
ADMIN_EMAIL="admin@example.com"
STUDENT_USER="student"
STUDENT_PASSWORD="${MOODLE_SOLVER_STUDENT_PASSWORD:-Student123!}"

COLOR_BLUE='\033[1;34m'
COLOR_YELLOW='\033[1;33m'
COLOR_RED='\033[1;31m'
COLOR_RESET='\033[0m'

log() { printf "${COLOR_BLUE}[moodle-solver]${COLOR_RESET} %s\n" "$*"; }
warn() { printf "${COLOR_YELLOW}[moodle-solver]${COLOR_RESET} %s\n" "$*" >&2; }
die() { printf "${COLOR_RED}[moodle-solver]${COLOR_RESET} %s\n" "$*" >&2; exit 1; }

on_error() {
  local code=$?
  printf "${COLOR_RED}[moodle-solver]${COLOR_RESET} Команда завершилась с ошибкой (код %s).\n" "$code" >&2
  printf "${COLOR_RED}[moodle-solver]${COLOR_RESET} Диагностика: make status; make logs\n" >&2
  exit "$code"
}
trap on_error ERR

compose() {
  docker compose --project-name "${PROJECT_NAME}" --env-file "${ENV_FILE}" --file "${COMPOSE_FILE}" "$@"
}

require_docker() {
  command -v docker >/dev/null 2>&1 || die "Docker не найден в WSL. Установите Docker Engine в дистрибутив WSL."
  docker info >/dev/null 2>&1 || die "Docker недоступен. Запустите Docker Engine в WSL и повторите команду."
  docker compose version >/dev/null 2>&1 || die "Плагин 'docker compose' не найден."
  command -v git >/dev/null 2>&1 || die "git не найден в WSL. Установите git: apt-get install git."
}

ensure_runtime() {
  mkdir -p "${RUNTIME_DIR}"
  cp -f "${SCRIPT_DIR}/docker-compose.yml" "${COMPOSE_FILE}"
  cp -f "${SCRIPT_DIR}/php.custom.ini" "${RUNTIME_DIR}/php.custom.ini"
  cp -f "${SCRIPT_DIR}/seed.php" "${SEED_FILE}"
  cat > "${ENV_FILE}" <<EOF
COMPOSE_PROJECT_NAME=${PROJECT_NAME}
MOODLE_DIR=${MOODLE_DIR}
MOODLE_PHP_IMAGE=${MOODLE_PHP_IMAGE}
POSTGRES_IMAGE=${POSTGRES_IMAGE}
WEB_PORT=${WEB_PORT}
DB_NAME=${DB_NAME}
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASSWORD}
EOF
}

port_is_ours() {
  compose ps --status running --services 2>/dev/null | grep -qx "webserver"
}

check_port() {
  if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]${WEB_PORT}$"; then
    if port_is_ours; then
      return 0
    fi
    die "Порт ${WEB_PORT} уже занят другим процессом. Освободите его или задайте MOODLE_SOLVER_PORT."
  fi
}

ensure_image() {
  local image="$1"
  local mirror="$2"
  if docker image inspect "${image}" >/dev/null 2>&1; then
    return 0
  fi
  log "Загружаю образ ${image}..."
  if timeout 120 docker pull -q "${image}" >/dev/null 2>&1; then
    return 0
  fi
  warn "Docker Hub недоступен, загружаю ${image} через зеркало ${REGISTRY_MIRROR}..."
  timeout 900 docker pull -q "${mirror}" >/dev/null 2>&1 ||
    die "Не удалось загрузить образ ${image} ни напрямую, ни через зеркало. Проверьте доступ к сети."
  docker tag "${mirror}" "${image}"
}

ensure_images() {
  ensure_image "${MOODLE_PHP_IMAGE}" "${REGISTRY_MIRROR}/moodlehq/moodle-php-apache:8.3-bookworm"
  ensure_image "${POSTGRES_IMAGE}" "${REGISTRY_MIRROR}/library/postgres:16.16-alpine"
}

ensure_moodle_source() {
  if [ -f "${MOODLE_DIR}/version.php" ]; then
    if [ -d "${MOODLE_DIR}/.git" ]; then
      log "Moodle уже установлен: $(git -C "${MOODLE_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'без git')."
    else
      log "Исходники Moodle уже на месте."
    fi
    return 0
  fi
  log "Клонирую Moodle ${MOODLE_BRANCH} (это может занять несколько минут)..."
  rm -rf "${MOODLE_DIR}"
  git clone --depth 1 --branch "${MOODLE_BRANCH}" "${MOODLE_REPO}" "${MOODLE_DIR}" ||
    die "Не удалось склонировать Moodle. Проверьте доступ к сети и повторите: make up"
}

ensure_theme() {
  local theme_dir="${MOODLE_DIR}/theme/adaptable"
  if [ -f "${theme_dir}/version.php" ]; then
    log "Тема Adaptable уже установлена."
    return 0
  fi
  log "Клонирую тему Adaptable (${THEME_BRANCH})..."
  mkdir -p "${MOODLE_DIR}/theme"
  git clone --depth 1 --branch "${THEME_BRANCH}" "${THEME_REPO}" "${theme_dir}" ||
    die "Не удалось склонировать тему Adaptable. Проверьте доступ к сети и повторите: make up"
}

write_config() {
  local cfg="${MOODLE_DIR}/config.php"
  if [ -f "${cfg}" ] && grep -qF "'${WWWROOT}'" "${cfg}" 2>/dev/null; then
    return 0
  fi
  [ -f "${cfg}" ] && warn "Параметры подключения изменились, пересоздаю config.php."
  sed \
    -e "s|@@DBHOST@@|db|g" \
    -e "s|@@DBNAME@@|${DB_NAME}|g" \
    -e "s|@@DBUSER@@|${DB_USER}|g" \
    -e "s|@@DBPASS@@|${DB_PASSWORD}|g" \
    -e "s|@@WWWROOT@@|${WWWROOT}|g" \
    "${SCRIPT_DIR}/config.template.php" > "${cfg}"
}

wait_for_db() {
  log "Ожидаю готовность базы данных..."
  local i
  for i in $(seq 1 60); do
    if compose exec -T db pg_isready -U "${DB_USER}" -d "${DB_NAME}" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  die "База данных не стала доступной за отведённое время."
}

wait_for_http() {
  log "Ожидаю готовность веб-сервера..."
  local i code
  for i in $(seq 1 60); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "${WWWROOT}/login/index.php" || true)"
    if [ -n "${code}" ] && [ "${code}" != "000" ]; then
      return 0
    fi
    sleep 2
  done
  die "Веб-сервер не ответил за отведённое время."
}

fix_permissions() {
  compose exec -T -u root webserver chown -R www-data:www-data /var/www/moodledata >/dev/null 2>&1 || true
}

is_installed() {
  local count
  count="$(compose exec -T db psql -U "${DB_USER}" -d "${DB_NAME}" -tAc \
    "select count(*) from information_schema.tables where table_schema='public' and table_name='mdl_config'" 2>/dev/null | tr -d '[:space:]' || true)"
  [ "${count}" = "1" ]
}

moodle_php() {
  compose exec -T -u www-data -w /var/www/html webserver php "$@"
}

cmd_up() {
  require_docker
  ensure_runtime
  check_port
  ensure_images
  ensure_moodle_source
  ensure_theme
  write_config

  log "Запускаю контейнеры (Docker project: ${PROJECT_NAME})..."
  compose up -d --pull missing

  wait_for_db
  wait_for_http
  fix_permissions

  if ! is_installed; then
    log "Устанавливаю Moodle 4.5 LTS (первый запуск)..."
    moodle_php admin/cli/install_database.php --agree-license \
      --adminuser="${ADMIN_USER}" --adminpass="${ADMIN_PASSWORD}" \
      --adminemail="${ADMIN_EMAIL}" --fullname="Moodle Solver" --shortname="moodle-solver"
    fix_permissions
  else
    log "Moodle уже установлен."
  fi

  log "Регистрирую и включаю тему Adaptable..."
  moodle_php admin/cli/upgrade.php --non-interactive
  moodle_php admin/cli/cfg.php --name=theme --set=adaptable >/dev/null
  moodle_php admin/cli/purge_caches.php

  fix_permissions
  log "Наполняю стенд тестовыми данными (идемпотентно)..."
  moodle_php /opt/moodle-solver/seed.php

  print_summary
}

cmd_reset() {
  require_docker
  [ -f "${ENV_FILE}" ] || die "Стенд ещё не создан. Сначала выполните: make up"
  compose up -d
  wait_for_db
  wait_for_http
  is_installed || die "Moodle не установлен. Выполните: make up"
  fix_permissions
  log "Сбрасываю тестовый курс и вопросы к исходному состоянию..."
  moodle_php /opt/moodle-solver/seed.php --reset
  print_summary
}

cmd_down() {
  require_docker
  [ -f "${COMPOSE_FILE}" ] || { warn "Стенд не создан."; return 0; }
  log "Останавливаю контейнеры (данные сохраняются)..."
  compose down --remove-orphans
}

cmd_destroy() {
  require_docker
  log "Полностью удаляю стенд: контейнеры, volume, runtime-каталог, исходники и образы..."
  if [ -f "${COMPOSE_FILE}" ]; then
    compose down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  docker volume rm -f "${PROJECT_NAME}_moodledata" "${PROJECT_NAME}_dbdata" >/dev/null 2>&1 || true
  docker network rm "${PROJECT_NAME}_default" >/dev/null 2>&1 || true
  docker image rm -f \
    "${MOODLE_PHP_IMAGE}" "${POSTGRES_IMAGE}" \
    "${REGISTRY_MIRROR}/moodlehq/moodle-php-apache:8.3-bookworm" \
    "${REGISTRY_MIRROR}/library/postgres:16.16-alpine" >/dev/null 2>&1 || true
  rm -rf "${RUNTIME_DIR}"
  log "Стенд полностью удалён."
}

cmd_status() {
  require_docker
  if [ ! -f "${COMPOSE_FILE}" ]; then
    warn "Стенд не создан. Выполните: make up"
    return 0
  fi
  compose ps || true
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' "${WWWROOT}/login/index.php" || true)"
  printf 'URL: %s (HTTP %s)\n' "${WWWROOT}" "${code:-000}"
  if is_installed; then
    printf 'Состояние: Moodle установлен, тема Adaptable включена.\n'
    printf 'Администратор: %s / %s\n' "${ADMIN_USER}" "${ADMIN_PASSWORD}"
    printf 'Студент: %s / %s\n' "${STUDENT_USER}" "${STUDENT_PASSWORD}"
  else
    printf 'Состояние: Moodle не установлен или база недоступна.\n'
  fi
}

cmd_logs() {
  require_docker
  [ -f "${COMPOSE_FILE}" ] || die "Стенд не создан. Выполните: make up"
  local follow=""
  if [ "${1:-}" = "-f" ] || [ "${1:-}" = "--follow" ]; then
    follow="-f"
  fi
  compose logs --tail=200 ${follow}
}

print_summary() {
  printf '\n'
  log "Стенд готов."
  printf '  URL:          %s\n' "${WWWROOT}"
  printf '  Админ:        %s / %s\n' "${ADMIN_USER}" "${ADMIN_PASSWORD}"
  printf '  Студент:      %s / %s\n' "${STUDENT_USER}" "${STUDENT_PASSWORD}"
  printf '  Runtime:      %s\n' "${RUNTIME_DIR}"
  printf '\n'
}

usage() {
  cat <<EOF
Moodle Solver — локальный стенд Moodle 4.5 LTS с темой Adaptable.

Использование: make <команда>

Команды:
  up        Поднять стенд (идемпотентно) и наполнить тестовыми данными.
  reset     Сбросить тестовый курс и вопросы к исходному состоянию.
  down      Остановить контейнеры, сохранив данные.
  destroy   Полностью удалить стенд: контейнеры, volume, runtime, исходники, образы.
  status    Показать состояние контейнеров, URL и учётные данные.
  logs      Показать логи контейнеров (ARGS=-f для режима follow).

Переменные окружения:
  MOODLE_SOLVER_PORT            порт веб-сервера (по умолчанию 8000)
  MOODLE_SOLVER_RUNTIME         runtime-каталог в WSL
  MOODLE_SOLVER_WSL_DISTRO      дистрибутив WSL (по умолчанию Ubuntu)
  MOODLE_SOLVER_REGISTRY_MIRROR зеркало Docker Hub (по умолчанию mirror.gcr.io)
EOF
}

main() {
  local command="${1:-}"
  shift || true
  case "${command}" in
    up) cmd_up "$@" ;;
    reset) cmd_reset "$@" ;;
    down) cmd_down "$@" ;;
    destroy) cmd_destroy "$@" ;;
    status) cmd_status "$@" ;;
    logs) cmd_logs "$@" ;;
    ""|-h|--help|help) usage ;;
    *) usage; die "Неизвестная команда: ${command}" ;;
  esac
}

main "$@"
