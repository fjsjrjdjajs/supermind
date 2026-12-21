WEB_DIR = ./web
API_DIR = .
DEV_WEB_PORT ?= 5173
DEV_WEB_HOST ?= 127.0.0.1
DEV_COMPOSE_FILE = deploy/docker-compose.dev.yml
DEV_POSTGRES_SERVICE = postgres
DEV_API_SERVICE = supermind
DEV_POSTGRES_DB = supermind
DEV_POSTGRES_USER = root

.PHONY: all build-web build-all-web start-api dev dev-api dev-api-rebuild dev-web reset-setup test

all: build-all-web
	@$(MAKE) start-api

build-web:
	@echo "Сборка веб-интерфейса..."
	@cd $(WEB_DIR) && bun install --frozen-lockfile
	@cd $(WEB_DIR) && bun run build

build-all-web: build-web

start-api:
	@test -f $(WEB_DIR)/dist/index.html || $(MAKE) build-web
	@echo "Запуск сервера SuperMind..."
	@cd $(API_DIR) && GOWORK=off go run .

dev-api:
	@echo "Запуск сервера, PostgreSQL и Redis в Docker..."
	@docker compose -f $(DEV_COMPOSE_FILE) up -d --wait

dev-api-rebuild:
	@echo "Пересборка и запуск сервера в Docker..."
	@docker compose -f $(DEV_COMPOSE_FILE) up -d --wait --build $(DEV_API_SERVICE)

dev-web:
	@echo "Запуск веб-интерфейса для разработки..."
	@cd $(WEB_DIR) && bun install --frozen-lockfile
	@cd $(WEB_DIR) && bun run dev -- --host $(DEV_WEB_HOST) --port $(DEV_WEB_PORT)

dev: dev-api dev-web

# Для главного пакета нужен web/dist. Остальные пакеты можно тестировать до сборки интерфейса.
test:
	@echo "Проверка основного модуля Go..."
	@root_module=$$(GOWORK=off go list -m); \
		root_packages=$$(GOWORK=off go list -e ./... | grep -vxF "$$root_module"); \
		GOWORK=off go test $$root_packages
	@echo "Проверка модуля relaykit..."
	@cd relaykit && GOWORK=off go test ./...
	@echo "Проверка модуля tokenkit..."
	@cd tokenkit && GOWORK=off go test ./...

reset-setup:
	@if [ "$$CONFIRM_RESET_SETUP" != yes ]; then \
		echo "Сброс удалит данные первой настройки, администраторов с ролью 100 и настройку деморежима. Проверьте тестовую базу и задайте CONFIRM_RESET_SETUP=yes." >&2; exit 1; \
	fi
	@if [ -n "$$SQLITE_PATH" ] && [ -z "$$DEV_SQLITE_PATH" ]; then \
		echo "Для сброса SQLite явно передайте DEV_SQLITE_PATH вместо SQLITE_PATH. База не изменена." >&2; exit 1; \
	fi
	@if [ -n "$$DEV_SQLITE_PATH" ]; then \
		db_path="$${DEV_SQLITE_PATH%%\?*}"; \
		test -f "$$db_path" || { echo "Не найден файл тестовой базы SQLite." >&2; exit 1; }; \
		sqlite3 -bail "$$db_path" \
			"BEGIN; DELETE FROM setups; DELETE FROM users WHERE role = 100; DELETE FROM options WHERE key = 'DemoSiteEnabled'; COMMIT;" || exit 1; \
		echo "Перезапустите локальный сервер, чтобы открыть мастер настройки."; \
	else \
		pg_id=$$(docker compose -f $(DEV_COMPOSE_FILE) ps -q --status running $(DEV_POSTGRES_SERVICE)) || exit 1; \
		api_id=$$(docker compose -f $(DEV_COMPOSE_FILE) ps -q --status running $(DEV_API_SERVICE)) || exit 1; \
		if [ -z "$$pg_id" ] || [ -z "$$api_id" ] || \
			[ "$$(docker inspect --type container -f '{{.Name}}' "$$pg_id")" != /supermind-dev-pg ] || \
			[ "$$(docker inspect --type container -f '{{.Name}}' "$$api_id")" != /supermind-dev ]; then \
			echo "Не удалось подтвердить оба контейнера разработки. База не изменена." >&2; exit 1; \
		fi; \
		echo "Сброс первой настройки в тестовой PostgreSQL..."; \
		docker exec -i "$$pg_id" \
			psql -v ON_ERROR_STOP=1 --single-transaction -U $(DEV_POSTGRES_USER) -d $(DEV_POSTGRES_DB) \
			-c 'DELETE FROM setups;' \
			-c 'DELETE FROM users WHERE role = 100;' \
			-c "DELETE FROM options WHERE key = 'DemoSiteEnabled';" || exit 1; \
		docker restart "$$api_id"; \
	fi
