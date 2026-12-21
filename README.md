# SuperMind

SuperMind объединяет модели разных поставщиков за одним API. В веб-панели можно подключить каналы, выдать ключи, вести переписку, управлять пользователями и подписками, посмотреть статистику и журналы.

| Задача | С чего начать |
| --- | --- |
| Установить на сервер | [Docker Compose с PostgreSQL и Redis](#docker-compose) |
| Проверить на своём компьютере | [Сборка из исходников с SQLite](#сборка-из-исходников) |
| Настроить после запуска | [Первый вход](#первый-вход) и [доступ по HTTPS](#доступ-по-https) |
| Обновить работающий сервер | [Обновление и резервная копия](#обновление-и-резервная-копия) |
| Запустить без Docker | [Служба systemd](#служба-systemd) |
| Разрабатывать интерфейс или собрать приложение | [Разработка](#разработка) и [Electron](electron/README.md) |

Команды ниже рассчитаны на Bash в Linux. Начните в корне исходников, где находятся `go.mod`, `web/` и `docker-compose.yml`. Если у вас нет копии, склонируйте приватный репозиторий с доступом по SSH.

```bash
git clone git@github.com:fjsjrjdjajs/supermind.git
cd supermind
```

Собирайте SuperMind из этого репозитория. Готовые образы других проектов могут использовать несовместимые настройки и схему данных.

## Docker Compose

Для нового сервера нужны Docker, [Docker Compose 2.24 или новее](https://docs.docker.com/compose/how-tos/environment-variables/set-environment-variables/), OpenSSL и свободный порт 3000. Go, Node.js и Bun на хосте не требуются. Первая сборка загружает базовые образы, системные пакеты и зависимости. Если используете панель BaoTa, см. [инструкцию для BT](docs/installation/BT.md).

### Новая установка

**Выполните этот блок только один раз для пустой установки.** Если данные уже есть, перейдите к [обновлению](#обновление-и-резервная-копия). Настройки и данные храним отдельно от исходников. Команды создают новые файлы и останавливаются, если каталог установки или файл паролей уже существует.

```bash
docker compose version && (
  set -euC
  umask 077
  src=$(pwd -P)
  test -f "$src/Dockerfile"
  mkdir -p "$HOME/.config/supermind"
  mkdir "$HOME/supermind-prod"
  cd "$HOME/supermind-prod"
  cp "$src/docker-compose.yml" .
  sudo install -d -o 10001 -g 10001 -m 750 data logs
  pg=$(openssl rand -hex 32)
  redis=$(openssl rand -hex 32)
  session=$(openssl rand -hex 32)
  crypto=$(openssl rand -hex 32)
  printf 'SUPERMIND_BUILD_CONTEXT=%s\nSUPERMIND_PUBLISH=127.0.0.1:3000\nTZ=UTC\nPOSTGRES_PASSWORD=%s\nREDIS_PASSWORD=%s\n' \
    "$src" "$pg" "$redis" > "$HOME/.config/supermind/compose.env"
  printf 'SESSION_SECRET=%s\nCRYPTO_SECRET=%s\n' \
    "$session" "$crypto" > supermind.env
)
```

Если работаете от имени `root` без `sudo`, выполняйте команды `install` и `systemctl` напрямую. В обычной установке владелец каталогов `data` и `logs` должен совпадать с пользователем контейнера `10001:10001`.

### Запуск и проверка

В каждом новом терминале перейдите в каталог установки и определите функцию `sm_compose`. Для действующего сервера используйте его прежние пути и имя проекта.

```bash
cd "$HOME/supermind-prod"
sm_compose() {
  docker compose --env-file "$HOME/.config/supermind/compose.env" -f docker-compose.yml "$@"
}
sm_compose config --quiet && sm_compose build supermind && sm_compose up -d --wait
sm_compose ps
curl -fsS http://127.0.0.1:3000/api/status
```

У всех трёх служб должно появиться состояние `healthy`, а в ответе API — `"success":true`. Откройте [локальную панель](http://127.0.0.1:3000) и выполните [первый вход](#первый-вход). На удалённом сервере используйте HTTPS или откройте с рабочего компьютера SSH-туннель и оставьте терминал открытым.

```bash
ssh -N -L 3000:127.0.0.1:3000 user@server.example.org
```

Замените `user@server.example.org` на логин и адрес сервера. Для остановки без удаления данных выполните `sm_compose stop`. Для запуска после изменения настроек выполните `sm_compose up -d --wait`. Обычный `restart` не перечитывает переменные контейнера.

### Где задать параметры

| Файл | Кто его читает и что туда записать |
| --- | --- |
| `~/.config/supermind/compose.env` | Compose подставляет путь к исходникам `SUPERMIND_BUILD_CONTEXT`, публикацию порта `SUPERMIND_PUBLISH` и пароли `POSTGRES_PASSWORD` и `REDIS_PASSWORD`. Здесь же можно задать `TZ`, `NODE_NAME`, `ERROR_LOG_ENABLED` и `BATCH_UPDATE_ENABLED`. |
| `~/supermind-prod/supermind.env` | Compose передаёт переменные серверу. Здесь хранятся `SESSION_SECRET`, `CRYPTO_SECRET`, настройки HTTPS и другие параметры из [образца](.env.example). При отсутствии файла Compose запустит приложение без этих значений. |
| `.env` в рабочем каталоге процесса | При запуске без Docker сервер читает этот файл сам. Переменные, переданные процессу до запуска, имеют приоритет. |

В готовом Compose для контейнера заданы `HOST=0.0.0.0`, `PORT=3000`, `SQL_DSN`, `REDIS_CONN_STRING` и четыре настраиваемых значения из первой строки таблицы. Они имеют приоритет над `supermind.env`. Порт хоста можно изменить независимо, например `SUPERMIND_PUBLISH=127.0.0.1:8080`. В этом случае открывайте панель и проверяйте API на порту 8080. Без `SUPERMIND_PUBLISH` сохраняется прежняя публикация порта 3000 на всех интерфейсах.

Переменные оболочки имеют приоритет над [значениями из `--env-file`](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/). Уберите конфликтующие переменные перед запуском. Пароли входят в адреса подключения без кодирования, поэтому используйте шестнадцатеричные значения или символы `A–Z`, `a–z`, `0–9`, `-._~`. Не публикуйте вывод `docker compose config` без `--quiet` и журналы первой настройки. Храните оба файла с правами `0600` и включите их в защищённую резервную копию.

## Первый вход

1. Откройте `/setup`. Если задан `SETUP_TOKEN`, введите его в форме. Иначе сервер при запуске выводит в журнал одноразовую ссылку вида `/setup?setup_token=…`. Для Docker откройте `sm_compose logs --tail=100 supermind`, для systemd — `sudo journalctl -u supermind -n 100`. Используйте путь из журнала на адресе своей панели. До завершения настройки новый запуск меняет автоматически созданный токен.
2. Проверьте, какую базу данных обнаружил сервер, и нажмите **Следующий шаг**. Задайте имя администратора длиной от 1 до 12 символов и пароль от 8 до 128 символов. Сохраните пароль в менеджере паролей. Перейдите к проверке и нажмите **Инициализация системы**. После завершения настройки токен больше не действует.
3. Войдите в панель и раскройте **Администратор** в боковом меню. Укажите адрес сервера в системных настройках. В разделе **Каналы** добавьте подключение, выберите тип, адрес API, ключ поставщика, доступные модели и группы. Проверьте стоимость и доступ к модели до первого запроса.
4. В разделе **API-ключи** создайте отдельный ключ пользователя. Для совместимого с OpenAI клиента базовый адрес — `http://127.0.0.1:3000/v1` или `https://ваш-домен/v1`. Для проверки списка моделей используйте `GET /v1/models` с заголовком `Authorization: Bearer <ключ>`. Ключ поставщика остаётся в настройках канала.

## Доступ по HTTPS

Для выхода за пределы локального компьютера настройте обратный прокси с HTTPS. Передавайте ему запросы к панели и API на один сервер. Прокси должен сохранять исходный `Host` с портом, передавать адрес клиента в `X-Forwarded-For` и не буферизовать потоковые ответы. В адресе сервера в панели укажите тот же внешний адрес.

Добавьте в `supermind.env` для Compose или в окружение процесса для других установок следующие строки, заменив домен и адрес прокси.

```dotenv
SESSION_COOKIE_SECURE=true
SESSION_COOKIE_TRUSTED_URL=https://panel.example.org
ALLOWED_HOSTS=panel.example.org,127.0.0.1,localhost
TRUSTED_PROXIES=127.0.0.1
```

В `SESSION_COOKIE_TRUSTED_URL` допустимы только точные адреса HTTPS без путей и масок. Несколько адресов указываются через запятую. Для локального HTTP оставьте `SESSION_COOKIE_SECURE=false` и не задавайте `SESSION_COOKIE_TRUSTED_URL`. В `TRUSTED_PROXIES` укажите адрес **непосредственного прокси, видимый серверу**. В Docker это может быть адрес шлюза сети или контейнера. По умолчанию доверены только `127.0.0.0/8` и `::1`. Значение `none` отключает доверие. Подробнее в [руководстве по сеансам](docs/authentication.md).

## Обновление и резервная копия

Сначала определите текущий каталог установки, имя проекта Compose, путь к исходникам, том `pg_data` и каталоги `data` и `logs`. Сохраните прежние значения `-p`, дополнительные файлы `-f` и переопределения. Смена имени проекта может подключить новый пустой том. Если вместо привычной панели появился мастер настройки, остановите приложение и проверьте подключение к БД.

1. Подготовьте новую версию в отдельном каталоге исходников. Сохраните старые файлы Compose и настройки. Сравните их с новой конфигурацией. Замените `SUPERMIND_BUILD_CONTEXT` на путь к новой версии, **сохраните действующие пароли и секреты**. Если `CRYPTO_SECRET` раньше не задавался, использовался `SESSION_SECRET`. Изменение `SESSION_SECRET` завершает активные сеансы.
2. Проверьте `sm_compose config --quiet` и выполните `sm_compose build supermind` до остановки сайта. Если меняете ранее опубликованный порт, заранее проверьте настройки прокси.
3. Остановите запись на всех узлах. Сохраните резервные копии основной и отдельной журнальной БД, файлов и настроек. Пример для одной установки PostgreSQL из этого руководства приведён ниже. Перед обновлением убедитесь, что копия восстанавливается в отдельной БД.
4. При первом переходе на пользователя `10001:10001` после резервного копирования выполните `sudo chown -R 10001:10001 ./data ./logs` **только для этих каталогов установки**. Том PostgreSQL оставьте без изменений.
5. Выполните `sm_compose up -d --wait`, проверьте `sm_compose ps`, вход и ранее существовавшую запись. Повторите проверку после перезапуска. Для отката после изменения схемы восстановите совместимую копию базы, настройки, файлы и прежний образ при остановленных процессах записи.

```bash
sm_compose stop supermind && (
  set -euC
  umask 077
  backup=$(mktemp -d "$HOME/supermind-backup.XXXXXXXX")
  sm_compose exec -T postgres pg_dump -U root -d supermind -Fc > "$backup/supermind.dump"
  sm_compose exec -T postgres pg_restore -l < "$backup/supermind.dump" > "$backup/contents.txt"
  sudo tar -czf - data logs > "$backup/files.tar.gz"
  cp docker-compose.yml supermind.env "$HOME/.config/supermind/compose.env" "$backup/"
  printf 'Резервная копия в %s\n' "$backup"
)
```

Если запускали старую конфигурацию без `supermind.env`, сначала перенесите в него действующие настройки приложения. Не создавайте новые секреты взамен существующих. Не используйте `down -v` и не очищайте тома для обновления или смены пароля.

### Смена паролей PostgreSQL и Redis

Изменение `POSTGRES_PASSWORD` в файле не меняет пароль существующей роли. Сохраните прежние пароли для отката. Подготовьте новые значения в `compose.env`, остановите приложение, введите новый пароль роли дважды по запросу и пересоздайте службы с сохранением тома.

```bash
sm_compose stop supermind &&
sm_compose exec postgres psql -U root -d supermind -c '\password root' &&
sm_compose up -d --wait postgres redis &&
sm_compose exec postgres psql -h postgres -U root -d supermind -W -c 'SELECT 1' &&
sm_compose exec redis redis-cli --askpass PING
```

Дождитесь ответов `1` и `PONG`, затем выполните `sm_compose up -d --wait supermind`. При ошибке оставьте приложение остановленным, исправьте настройки или верните прежний пароль командой `\password root`, восстановите прежний файл и пересоздайте службы.

## Сборка из исходников

Проект использует Go 1.26.12 (см. [go.mod](go.mod)), Bun 1.4.4 (см. [web/package.json](web/package.json)) и Node.js 24 для инструментов и тестов интерфейса (см. [web/.node-version](web/.node-version)). Команды выполняются из корня репозитория. Веб-интерфейс встраивается в исполняемый файл, поэтому его нужно собрать первым.

```bash
(cd web && bun install --frozen-lockfile && bun run build) &&
GOWORK=off go build -o supermind .
```

Для новой локальной установки создайте файл `.env` в каталоге запуска. Чтобы дополнить существующие настройки, откройте файл вручную и сверяйтесь с [.env.example](.env.example). Весь образец закомментирован.

```bash
(
  set -euC
  umask 077
  session=$(openssl rand -hex 32)
  crypto=$(openssl rand -hex 32)
  printf 'HOST=127.0.0.1\nSESSION_SECRET=%s\nCRYPTO_SECRET=%s\n' "$session" "$crypto" > .env
) && ./supermind --port 3000
```

При пустом `SQL_DSN` создаётся SQLite в `./one-api.db`. Путь задаётся через `SQLITE_PATH`. Журналы пишутся в `./logs`, другой каталог задаёт `--log-dir`. Переменная `PORT` имеет приоритет над `--port`. Файл `.env` ищется в текущем рабочем каталоге процесса. Для первой настройки используйте [инструкцию выше](#первый-вход).

### Внешняя база данных и Redis

Для запуска из исходников или через systemd выберите **один** вариант `SQL_DSN`. Создайте базу и пользователя заранее. Примеры содержат условные адреса и пароли.

```dotenv
# PostgreSQL
SQL_DSN=postgresql://supermind:password@127.0.0.1:5432/supermind
# MySQL
# SQL_DSN=supermind:password@tcp(127.0.0.1:3306)/supermind?parseTime=true
# Отдельная база журналов, например ClickHouse
# LOG_SQL_DSN=clickhouse://default:password@127.0.0.1:9000/supermind_logs
# LOG_SQL_CLICKHOUSE_TTL_DAYS=30
# Общий кеш нескольких узлов
# REDIS_CONN_STRING=redis://:password@127.0.0.1:6379/0
```

Для основной базы поддерживаются SQLite, PostgreSQL и MySQL. При пустом `LOG_SQL_DSN` журналы пишутся в основную базу. ClickHouse подходит только для журналов. В Compose добавьте `LOG_SQL_DSN` в `supermind.env`.

Чтобы подключить внешнюю основную БД в новой установке Compose, перенесите `SQL_DSN` в `supermind.env`. В `docker-compose.yml` удалите строку `SQL_DSN` из `services.supermind.environment`, зависимость `services.supermind.depends_on.postgres` и описание службы `services.postgres`. В контейнере `127.0.0.1` указывает на сам контейнер. Используйте доступное из его сети имя сервера БД. Изменение адреса подключения не переносит данные.

## Служба systemd

Для **новой** установки соберите файл `supermind` и установите его вместе с [файлом службы](deploy/supermind.service). Для существующей установки сохраните фактические пути, базу, ключи и права доступа. Перенос в пустой каталог заново откроет мастер настройки.

```bash
sudo install -m 0755 supermind /usr/local/bin/supermind &&
sudo install -m 0644 deploy/supermind.service /etc/systemd/system/supermind.service &&
sudo install -d -m 0700 /etc/supermind &&
sudo sh -ec '
  set -C
  umask 077
  session=$(openssl rand -hex 32)
  crypto=$(openssl rand -hex 32)
  printf "HOST=127.0.0.1\nSESSION_SECRET=%s\nCRYPTO_SECRET=%s\n" "$session" "$crypto" > /etc/supermind/supermind.env
' &&
sudo systemctl daemon-reload &&
sudo systemctl enable --now supermind &&
sudo systemctl status supermind
```

Служба работает с временной системной учётной записью. Постоянные файлы находятся в `/var/lib/supermind`, журнал — в `/var/lib/supermind/logs`. После изменения `/etc/supermind/supermind.env` выполните `sudo systemctl restart supermind`. Для изменения самой службы сначала выполните `sudo systemctl daemon-reload`.

## Разработка

Для отдельного сервера Go и интерфейса с автоматической перезагрузкой нужны Docker Compose, GNU Make и зависимости веб-интерфейса. Команды запускаются в корне исходников. Рабочий и тестовый серверы должны использовать разные порты и имена проектов Compose.

### Если уже есть тестовые данные

Новые установки используют проект `supermind-dev` вместо `supermind`. До запуска найдите прежнее имя проекта и том. Даже после `docker compose down` том обычно остаётся, хотя контейнеры уже удалены.

```bash
docker volume ls --filter label=com.docker.compose.volume=dev_pg_data \
  --format '{{.Name}} {{.Label "com.docker.compose.project"}}'
docker ps -a --filter label=com.docker.compose.project=supermind --format '{{.Names}}'
```

Если сохранились контейнеры, сверьте их тома по `docker inspect supermind-dev-pg supermind-dev --format '{{.Name}} {{range .Mounts}}{{.Name}} {{end}}'`. Для прежнего проекта `supermind` используйте `export COMPOSE_PROJECT_NAME=supermind` **только в отдельном терминале и только если этот проект целиком тестовый**. При совпадении с рабочим проектом сначала разделите окружения. Верните прежние `DEV_POSTGRES_PASSWORD` и `DEV_REDIS_PASSWORD`, пропустите генерацию паролей и выполните `make dev`.

### Новая среда разработки

Сгенерируйте два разных пароля один раз. Сохраните их в менеджере паролей и используйте при последующих запусках с тем же томом `dev_pg_data`.

```bash
export DEV_POSTGRES_PASSWORD=$(openssl rand -hex 32)
export DEV_REDIS_PASSWORD=$(openssl rand -hex 32)
make dev
```

Откройте адрес Rsbuild из терминала, обычно `http://127.0.0.1:5173`. Порт 3000 обслуживает API и страницу-заглушку. Ссылку первой настройки берите из `docker compose -f deploy/docker-compose.dev.yml logs supermind`, используя путь `/setup?setup_token=…` на порту интерфейса. Не запускайте одновременно рабочий и тестовый серверы на одном порту или с одним именем проекта Compose.

Для разработки по HTTP проверка источника при обновлении сеанса и выходе отключена. Без постоянного `SESSION_SECRET` при перезапуске тестового сервера потребуется войти заново.

| Команда | Действие |
| --- | --- |
| `make build-web` | Установка по `web/bun.lock` и сборка `web/dist` |
| `make start-api` | Запуск всего пакета Go в текущем терминале. Интерфейс собирается, если его ещё нет |
| `make dev-api` | Запуск локального сервера, PostgreSQL и Redis из [конфигурации разработки](deploy/docker-compose.dev.yml) |
| `make dev-api-rebuild` | Пересборка сервера после изменения исходников Go |
| `make dev-web` | Запуск Rsbuild. Адрес и порт меняются через `DEV_WEB_HOST` и `DEV_WEB_PORT` |
| `docker compose -f deploy/docker-compose.dev.yml down` | Остановка окружения разработки с сохранением именованных томов |
| `make test` | Тесты пакетов сервера и отдельных модулей [RelayKit](relaykit/README.md) и [TokenKit](tokenkit/README.md) |
| `cd web && bun run typecheck && bun run lint && bun run test` | Проверки интерфейса |

По умолчанию Rsbuild пересылает запросы к `/api`, `/v1`, `/mj` и `/pg` на `http://localhost:3000`. Другой адрес задайте через `VITE_REACT_APP_SERVER_URL` в окружении `make dev-web` или в `web/.env.local`. Не помещайте секреты в настройки веб-сборки.

**Сброс первой настройки удаляет данные.** Используйте его только на временной базе. Команда `CONFIRM_RESET_SETUP=yes make reset-setup` удаляет запись настройки, пользователей с ролью 100 и значение `DemoSiteEnabled`. Для PostgreSQL должны быть запущены контейнеры `supermind-dev-pg` и `supermind-dev`. Для SQLite остановите локальный сервер, установите утилиту `sqlite3` и выполните `CONFIRM_RESET_SETUP=yes DEV_SQLITE_PATH=/путь/к/тестовой.db make reset-setup`. Перезапустите сервер после сброса. Одного `SQLITE_PATH` для удаления больше недостаточно. Автоматического перехода на `one-api.db` при ошибке Docker нет.

## Если что-то пошло не так

| Симптом | Что проверить |
| --- | --- |
| `pattern web/dist…: no matching files found` | Выполните `make build-web` и повторите сборку из корня. |
| Контейнер не может создать журнал или открыть файлы | Проверьте владельца и права `data` и `logs`, а также путь к каталогу установки. |
| Проверка состояния получает 421 | Включите `127.0.0.1` в `ALLOWED_HOSTS` и проверьте внешний домен панели. |
| При первой настройке или обновлении сеанса приходит 403 | Сверьте внешний адрес, заголовок `Host`, режим HTTPS и `SESSION_COOKIE_TRUSTED_URL`. |
| Вход сбрасывается при перезапуске | Сохраните `SESSION_SECRET`. Для нескольких узлов проверьте общую БД и одинаковые секреты. |
| Контейнер завершается во время долгого ответа | Согласуйте `SHUTDOWN_TIMEOUT_SECONDS` со значением `stop_grace_period` или `TimeoutStopSec`. У менеджера процесса должен оставаться запас времени. |

## Справочники

- [Переменные сервера](.env.example) и [аутентификация](docs/authentication.md)
- [Настройки каналов](docs/channel/other_setting.md) и [выражения тарифов](pkg/billingexpr/expr.md)
- [API управления](docs/openapi/api.json) и [API моделей](docs/openapi/relay.json) в формате OpenAPI
- [Плагины задач и поставщиков](docs/plugin-api/README.md)

## Правовая информация

Проект использует [GNU AGPL версии 3](https://opensource.org/license/agpl-3.0). При передаче копий приложите полный текст лицензии (разделы 4–6). Пользователям изменённой версии, взаимодействующим с ней по сети, нужно предложить бесплатный доступ к соответствующему исходному коду (раздел 13). Дополнительные условия по разделу 7 предусматривают сохранение указания авторства и видимой ссылки на [исходный проект](https://github.com/SuperMind/supermind) в соответствующих разделах интерфейса.

Frontend design and development by SuperMind contributors.

<details>
<summary>Уведомления об авторских правах One API и библиотеки обработки событий</summary>

В проекте использован код [One API](https://github.com/songquanpeng/one-api) и [обработчика событий Gin](https://github.com/gin-contrib/sse). Ниже сохранены исходные условия разрешения MIT.

```text
MIT License

Copyright (c) 2023 JustSong
Copyright (c) 2014 Manuel Martínez-Almeida

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>
