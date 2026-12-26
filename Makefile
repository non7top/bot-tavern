# Every target runs in a disposable container; nothing needs node or npm on the host.
export DOCKER_UID ?= $(shell id -u)
export DOCKER_GID ?= $(shell id -g)
# Shown next to the version in the app and the hub, so a build can be traced to its commit.
export BOT_TAVERN_BUILD_REF ?= $(shell git describe --always --dirty --abbrev=8 2>/dev/null || echo unknown)

# Pass RUN_FLAGS=-T when there is no terminal (CI, scripts).
RUN_FLAGS ?=
COMPOSE := docker compose
RUN := $(COMPOSE) run --rm $(RUN_FLAGS)

.PHONY: help image image-win install lock npm lint typecheck test check build pack-hub smoke-hub pack-app stop destroy

help: ## Show this help
	@grep -hE '^[a-z][a-z-]*:.*?## ' $(MAKEFILE_LIST) \
		| awk -F':.*?## ' '{printf "  \033[36m%-10s\033[0m %s\n", $$1, $$2}'

image: ## Build the dev image
	$(COMPOSE) build dev

image-win: ## Build the image that makes the Windows installer (Wine)
	$(COMPOSE) build win

install: ## Install dependencies into the node_modules volume
	$(RUN) dev npm ci

lock: ## Update package-lock.json after changing a package.json
	$(RUN) dev npm install

npm: ## Run npm with ARGS="..." in the container
	$(RUN) dev npm $(ARGS)

lint: ## Run biome
	$(RUN) dev npm run lint

typecheck: ## Run tsc --noEmit in every workspace
	$(RUN) dev npm run typecheck

test: ## Run vitest in every workspace
	$(RUN) dev npm test

check: lint typecheck test ## Lint, type-check and test

build: ## Compile every workspace
	$(RUN) dev npm run build

pack-hub: ## Build the single-file hub tarball into pack/ (VERSION=x.y.z overrides the root version)
	$(RUN) dev npm run pack:hub $(if $(VERSION),-- --version $(VERSION))

smoke-hub: ## Run the packed hub through npx in a clean container (VERSION=x.y.z, after pack-hub)
	$(if $(VERSION),,$(error VERSION=x.y.z is required))
	docker run --rm --user $(DOCKER_UID):$(DOCKER_GID) \
		--label local.repo=bot-tavern --label local.purpose="npx smoke test of the hub tarball" --label local.lifecycle=disposable \
		--tmpfs /tmp:exec,mode=1777 -e TMPDIR=/tmp -e npm_config_cache=/tmp/npm \
		-v $(CURDIR)/pack:/pack:ro -v $(CURDIR)/scripts:/scripts:ro \
		node:26-bookworm sh /scripts/smoke-hub.sh /pack/bot-tavern-hub-$(VERSION).tgz

pack-core: ## Build the single-file standalone Core tarball into pack/ (VERSION=x.y.z overrides the root version)
	$(RUN) dev npm run pack:core $(if $(VERSION),-- --version $(VERSION))

smoke-core: ## Run the packed Core through npx in a clean container (VERSION=x.y.z, after pack-core)
	$(if $(VERSION),,$(error VERSION=x.y.z is required))
	docker run --rm --user $(DOCKER_UID):$(DOCKER_GID) \
		--label local.repo=bot-tavern --label local.purpose="npx smoke test of the core tarball" --label local.lifecycle=disposable \
		--tmpfs /tmp:exec,mode=1777 -e TMPDIR=/tmp -e npm_config_cache=/tmp/npm \
		-v $(CURDIR)/pack:/pack:ro -v $(CURDIR)/scripts:/scripts:ro \
		node:26-bookworm sh /scripts/smoke-core.sh /pack/bot-tavern-core-$(VERSION).tgz

pack-app: ## Build the Windows installer and portable exe into app/release/ (VERSION=x.y.z sets the app version)
	$(COMPOSE) run --rm $(RUN_FLAGS) win npm run pack:app $(if $(VERSION),-- -c.extraMetadata.version=$(VERSION))

stop: ## Stop and remove the containers
	$(COMPOSE) down

destroy: ## Remove containers, built images and cache volumes
	$(COMPOSE) down -v --rmi local
