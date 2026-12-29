# Used by the scripts in this folder: find_compose puts "podman-compose" or "docker compose" into COMPOSE, or says what is missing.

has() { command -v "$1" >/dev/null 2>&1; }

fail() { printf '%s\n' "$@" >&2; exit 1; }

# How to install something here: install_hint <dnf> <apt> <pacman> <zypper>
install_hint() {
	if has dnf; then echo "  sudo dnf install $1"
	elif has apt; then echo "  sudo apt install $2"
	elif has pacman; then echo "  sudo pacman -S $3"
	elif has zypper; then echo "  sudo zypper install $4"
	else echo "  (the package manager of your system, see \"Other OS\" in README.md)"
	fi
}

# Podman first, because it needs no extra rights. Docker if Podman is not complete.
find_compose() {
	local problem=()
	if has podman; then
		if ! has podman-compose; then
			problem=("Podman is installed, but podman-compose is missing. Install it with:" "$(install_hint podman-compose podman-compose podman-compose podman-compose)")
		elif [[ "$(podman-compose --help 2>&1)" != *--profile* ]]; then
			problem=("Your podman-compose is too old. Version 1.1 or newer is needed. Update it, or use Docker.")
		else
			COMPOSE=(podman-compose)
			return
		fi
	fi
	if has docker; then
		local answer
		if ! docker compose version >/dev/null 2>&1; then
			problem+=("Docker is installed, but Docker Compose 2 or newer is missing. See \"Other OS\" in README.md.")
		elif answer=$(docker info 2>&1); then
			COMPOSE=(docker compose)
			return
		elif [ "$(uname)" = Darwin ]; then
			problem+=("Docker is not running. Start Docker Desktop, wait until it is ready, then run this again.")
		elif [[ "$answer" == *"permission denied"* ]]; then
			problem+=("Your user may not use Docker. Allow it with this command, then restart the PC:" "  sudo usermod -aG docker \$USER")
		else
			problem+=("Docker is not running. Start it with this command, then run this again:" "  sudo systemctl start docker")
		fi
	fi
	if [ ${#problem[@]} -eq 0 ]; then
		if [ "$(uname)" = Darwin ]; then
			problem=("Docker Desktop is missing. See \"macOS\" in README.md.")
		elif has apt; then
			problem=("Docker is missing. See \"Ubuntu, Linux Mint and Debian\" in README.md.")
		else
			problem=("Podman and podman-compose are missing. Install them with:" "$(install_hint 'podman podman-compose' '' 'podman podman-compose' 'podman podman-compose')")
		fi
	fi
	fail "${problem[@]}"
}
