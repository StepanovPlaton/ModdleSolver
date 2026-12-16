WSL_DISTRO ?= Ubuntu

ifeq ($(OS),Windows_NT)
RUN := wsl.exe -d $(WSL_DISTRO) -- bash
else
RUN := bash
endif

.PHONY: help up reset down destroy status logs

help:
	@echo "Moodle Solver local stand"
	@echo ""
	@echo "  make up        Start the stand (idempotent) and seed test data"
	@echo "  make reset     Recreate the test course and questions"
	@echo "  make down      Stop containers, keep data"
	@echo "  make destroy   Remove containers, volumes, runtime, sources and images"
	@echo "  make status    Show containers, URL and credentials"
	@echo "  make logs      Show container logs (use ARGS=-f to follow)"
	@echo ""
	@echo "Windows: runs through WSL (WSL_DISTRO=$(WSL_DISTRO))"

up:
	$(RUN) scripts/moodle.sh up

reset:
	$(RUN) scripts/moodle.sh reset

down:
	$(RUN) scripts/moodle.sh down

destroy:
	$(RUN) scripts/moodle.sh destroy

status:
	$(RUN) scripts/moodle.sh status

logs:
	$(RUN) scripts/moodle.sh logs $(ARGS)
