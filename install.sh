#!/usr/bin/env bash
# Odyssey quick installer & lifecycle manager (macOS + Linux, zero sudo).
#
# Quick install / update:
#   curl -fsSL https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
#   wget -qO- https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash
#
# After installation:
#   odyssey serve             Start the local workstation
#   odyssey update            Update Odyssey in-place (preserves .odyssey/ data)
#   odyssey worker setup      Build/update the isolated Docker security worker
#   odyssey uninstall         Remove Odyssey (keeps .odyssey/ data unless --purge)
#
# For strict offline signed distribution, use scripts/distribute-odyssey.py or
# scripts/install-odyssey.py.

set -euo pipefail

DEFAULT_REPO="https://github.com/DalmatianuSebikk/Odyssey.git"
DEFAULT_REF="main"
WORKER_IMAGE="odyssey/security-worker:local"
META_FILE=".odyssey-installer.env"
WORKER_HASH_FILE=".odyssey-worker.sha256"

# --- Output helpers ----------------------------------------------------------

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_DIM=$'\033[2m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'
  C_CYAN=$'\033[36m'
else
  C_RESET=""
  C_BOLD=""
  C_DIM=""
  C_GREEN=""
  C_YELLOW=""
  C_RED=""
  C_CYAN=""
fi

info() { printf '%s[odyssey]%s %s\n' "$C_CYAN" "$C_RESET" "$*"; }
ok()   { printf '%s[ok]%s      %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() { printf '%s[warn]%s    %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
die()  { printf '%s[error]%s   %s\n' "$C_RED" "$C_RESET" "$*" >&2; exit 1; }

# --- Platform & portable helpers ---------------------------------------------

detect_os() {
  case "$(uname -s)" in
    Darwin) printf 'macos' ;;
    Linux)  printf 'linux' ;;
    *)      die "Unsupported OS: $(uname -s). Odyssey supports macOS and Linux." ;;
  esac
}

detect_arch() {
  case "$(uname -m)" in
    arm64|aarch64) printf 'arm64' ;;
    x86_64|amd64)  printf 'amd64' ;;
    *)             die "Unsupported CPU architecture: $(uname -m)." ;;
  esac
}

sha256_file() {
  local file="$1"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$file" | awk '{print $NF}'
  else
    die "Need shasum, sha256sum, or openssl to compute checksums."
  fi
}

shell_quote() {
  # POSIX single-quote escaping safe for sourcing in sh/bash.
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

expand_tilde() {
  case "$1" in
    "~")   printf '%s' "$HOME" ;;
    "~/"*) printf '%s/%s' "$HOME" "${1#\~/}" ;;
    *)     printf '%s' "$1" ;;
  esac
}

resolve_path() {
  local raw="$1"
  local create_parent="${2:-0}"
  raw="$(expand_tilde "$raw")"
  while [ "$raw" != "/" ] && [ "${raw%/}" != "$raw" ]; do
    raw="${raw%/}"
  done
  if [ "$raw" = "/" ]; then
    printf '/'
    return 0
  fi
  local dir base
  dir="$(dirname -- "$raw")"
  base="$(basename -- "$raw")"
  if [ "$create_parent" = "1" ]; then
    mkdir -p -- "$dir"
  fi
  if [ -d "$dir" ]; then
    printf '%s/%s' "$(cd -- "$dir" && pwd -P)" "$base"
  else
    printf '%s' "$raw"
  fi
}

download_to_file() {
  local url="$1"
  local dest="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$dest"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$dest" "$url"
  else
    die "Neither curl nor wget is installed. Install one of them and retry."
  fi
}

usage() {
  cat <<'EOF'
Odyssey installer & lifecycle manager

Usage:
  install.sh [install] [options]
  install.sh update [options]
  install.sh worker [setup|status] [--force]
  install.sh uninstall [--purge] [--yes]

Options:
  --prefix <dir>      Install directory (default: ~/.local/share/odyssey)
  --bin-dir <dir>     Launcher directory (default: ~/.local/bin)
  --repo <url>        Git repository URL (default: DalmatianuSebikk/Odyssey)
  --ref <branch|tag>  Git branch, tag, or ref to install (default: main)
  --source-dir <dir>  Build from a local Odyssey checkout (offline)
  --no-worker         Skip building the optional Docker security worker
  --no-path           Do not modify shell rc files (~/.zshrc, ~/.bashrc)
  --no-knowledge      Do not auto-enable built-in knowledge packs on first install
  --no-bun-install    Fail instead of installing Bun automatically if missing
  --force             Force rebuilding the Docker security worker image
  --purge             With uninstall: also remove ~/.local/share/odyssey/.odyssey data
  -y, --yes           Skip interactive confirmation prompts
  -h, --help          Show this help message

Environment variables:
  ODYSSEY_HOME, ODYSSEY_BIN_DIR, ODYSSEY_REPO, ODYSSEY_REF,
  ODYSSEY_NO_WORKER=1, ODYSSEY_NO_PATH=1, ODYSSEY_BUN=/path/to/bun
EOF
}

# --- Argument parsing --------------------------------------------------------

ACTION="install"
WORKER_SUBACTION="setup"

OPT_PREFIX="${ODYSSEY_HOME:-}"
OPT_BIN_DIR="${ODYSSEY_BIN_DIR:-}"
OPT_REPO="${ODYSSEY_REPO:-}"
OPT_REF="${ODYSSEY_REF:-}"
OPT_SOURCE_DIR=""
OPT_NO_WORKER="${ODYSSEY_NO_WORKER:-0}"
OPT_NO_PATH="${ODYSSEY_NO_PATH:-0}"
OPT_NO_KNOWLEDGE="0"
OPT_NO_BUN_INSTALL="0"
OPT_FORCE="0"
OPT_PURGE="0"
OPT_YES="0"
REPO_EXPLICIT="0"
REF_EXPLICIT="0"

if [ $# -gt 0 ]; then
  case "$1" in
    install|update|uninstall|worker)
      ACTION="$1"
      shift
      if [ "$ACTION" = "worker" ] && [ $# -gt 0 ]; then
        case "$1" in
          setup|build|status)
            WORKER_SUBACTION="$1"
            shift
            ;;
        esac
      fi
      ;;
  esac
fi

while [ $# -gt 0 ]; do
  case "$1" in
    --prefix)
      [ $# -ge 2 ] || die "--prefix requires a directory path."
      OPT_PREFIX="$2"
      shift 2
      ;;
    --bin-dir)
      [ $# -ge 2 ] || die "--bin-dir requires a directory path."
      OPT_BIN_DIR="$2"
      shift 2
      ;;
    --repo)
      [ $# -ge 2 ] || die "--repo requires a URL."
      OPT_REPO="$2"
      REPO_EXPLICIT="1"
      shift 2
      ;;
    --ref)
      [ $# -ge 2 ] || die "--ref requires a branch or tag."
      OPT_REF="$2"
      REF_EXPLICIT="1"
      shift 2
      ;;
    --source-dir)
      [ $# -ge 2 ] || die "--source-dir requires a directory path."
      OPT_SOURCE_DIR="$2"
      shift 2
      ;;
    --no-worker)
      OPT_NO_WORKER="1"
      shift
      ;;
    --no-path)
      OPT_NO_PATH="1"
      shift
      ;;
    --no-knowledge)
      OPT_NO_KNOWLEDGE="1"
      shift
      ;;
    --no-bun-install)
      OPT_NO_BUN_INSTALL="1"
      shift
      ;;
    --force)
      OPT_FORCE="1"
      shift
      ;;
    --purge)
      OPT_PURGE="1"
      shift
      ;;
    -y|--yes)
      OPT_YES="1"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    setup|build|status)
      if [ "$ACTION" = "worker" ]; then
        WORKER_SUBACTION="$1"
        shift
      else
        die "Unknown option: $1 (run with --help for usage)."
      fi
      ;;
    *)
      die "Unknown option: $1 (run with --help for usage)."
      ;;
  esac
done

# --- Resolve installation paths & load prior metadata ------------------------

DEFAULT_HOME="${XDG_DATA_HOME:-$HOME/.local/share}/odyssey"
INSTALL_HOME="${OPT_PREFIX:-$DEFAULT_HOME}"

validate_install_home_target() {
  local raw="$1"
  local create_parent="$2"
  [ -n "$raw" ] || die "Install directory cannot be empty."
  raw="$(expand_tilde "$raw")"
  while [ "$raw" != "/" ] && [ "${raw%/}" != "$raw" ]; do
    raw="${raw%/}"
  done
  if [ "$raw" = "/" ] || [ "$raw" = "$HOME" ]; then
    die "Refusing unsafe install directory: $raw"
  fi
  if [ -L "$raw" ]; then
    die "Refusing to use a symbolic link as install directory: $raw"
  fi
  local resolved
  resolved="$(resolve_path "$raw" "$create_parent")"
  if [ "$resolved" = "/" ] || [ "$resolved" = "$HOME" ]; then
    die "Refusing unsafe install directory: $resolved"
  fi
  if [ -L "$resolved" ]; then
    die "Refusing to use a symbolic link as install directory: $resolved"
  fi
  printf '%s' "$resolved"
}

CREATE_PARENT="0"
if [ "$ACTION" = "install" ] || [ "$ACTION" = "update" ]; then
  CREATE_PARENT="1"
fi
INSTALL_HOME="$(validate_install_home_target "$INSTALL_HOME" "$CREATE_PARENT")"

# Load existing installer metadata if present (used by update, worker, uninstall).
SAVED_BIN_DIR=""
SAVED_REPO=""
SAVED_REF=""
SAVED_SOURCE_MODE=""
SAVED_LOCAL_SOURCE_DIR=""
SAVED_BUN_BIN=""

if [ -f "$INSTALL_HOME/$META_FILE" ]; then
  # shellcheck disable=SC1090
  . "$INSTALL_HOME/$META_FILE"
fi

BIN_DIR="$(resolve_path "${OPT_BIN_DIR:-${SAVED_BIN_DIR:-$HOME/.local/bin}}" "$CREATE_PARENT")"
REPO_URL="${OPT_REPO:-${SAVED_REPO:-$DEFAULT_REPO}}"
REPO_REF="${OPT_REF:-${SAVED_REF:-$DEFAULT_REF}}"

# --- Safety check for unmanaged directories ----------------------------------

ensure_managed_or_empty_home() {
  if [ -e "$INSTALL_HOME" ] && [ ! -d "$INSTALL_HOME" ]; then
    die "Install path exists and is not a directory: $INSTALL_HOME"
  fi
  if [ -d "$INSTALL_HOME" ]; then
    local has_entries
    has_entries="$(ls -A "$INSTALL_HOME" 2>/dev/null || true)"
    if [ -n "$has_entries" ] \
      && [ "$has_entries" != ".odyssey" ] \
      && [ ! -f "$INSTALL_HOME/$META_FILE" ] \
      && [ ! -f "$INSTALL_HOME/.odyssey-install.json" ] \
      && [ ! -f "$INSTALL_HOME/odyssey.js" ]; then
      die "Directory is non-empty and not managed by Odyssey: $INSTALL_HOME. Choose a different --prefix."
    fi
  fi
}

# --- Docker worker helpers ---------------------------------------------------

find_worker_dockerfile_dir() {
  local candidate
  for candidate in \
    "${1:-}/scripts/security-worker" \
    "$INSTALL_HOME/manage/security-worker" \
    "$INSTALL_HOME/repo/scripts/security-worker"
  do
    if [ -n "$candidate" ] && [ -f "$candidate/Dockerfile" ]; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  return 1
}

run_worker_status() {
  local dockerfile_dir=""
  dockerfile_dir="$(find_worker_dockerfile_dir "" || true)"

  if ! command -v docker >/dev/null 2>&1; then
    warn "Docker CLI not found on PATH."
    printf '  Worker image: unavailable (install Docker Desktop or Docker Engine)\n'
    return 1
  fi
  if ! docker info >/dev/null 2>&1; then
    warn "Docker daemon is not running."
    printf '  Worker image: unavailable (start Docker, then run: odyssey worker setup)\n'
    return 1
  fi

  local image_id=""
  image_id="$(docker image inspect --format '{{.Id}}' "$WORKER_IMAGE" 2>/dev/null || true)"
  if [ -z "$image_id" ]; then
    info "Docker is running, but $WORKER_IMAGE is not built yet."
    printf '  Run: odyssey worker setup\n'
    return 0
  fi

  ok "Docker worker image installed: $WORKER_IMAGE"
  printf '  Image ID: %s\n' "$image_id"

  if [ -n "$dockerfile_dir" ] && [ -f "$INSTALL_HOME/$WORKER_HASH_FILE" ]; then
    local current_hash saved_hash
    current_hash="$(sha256_file "$dockerfile_dir/Dockerfile")"
    saved_hash="$(cat "$INSTALL_HOME/$WORKER_HASH_FILE" 2>/dev/null || true)"
    if [ "$current_hash" = "$saved_hash" ]; then
      printf '  Status:   up to date with current Dockerfile\n'
    else
      warn "Dockerfile changed since last build. Run: odyssey worker setup"
    fi
  fi
}

try_autostart_docker() {
  if [ "${ODYSSEY_NO_DOCKER_AUTOSTART:-0}" = "1" ]; then
    return 1
  fi
  local os_name
  os_name="$(detect_os)"
  local label=""
  if [ "$os_name" = "macos" ]; then
    if [ -d "/Applications/OrbStack.app" ] || [ -d "$HOME/Applications/OrbStack.app" ]; then
      label="OrbStack"
      open -g -a OrbStack >/dev/null 2>&1 || return 1
    elif [ -d "/Applications/Docker.app" ] || [ -d "$HOME/Applications/Docker.app" ]; then
      label="Docker Desktop"
      open -g -a Docker >/dev/null 2>&1 || return 1
    elif [ -d "/Applications/Rancher Desktop.app" ] || [ -d "$HOME/Applications/Rancher Desktop.app" ]; then
      label="Rancher Desktop"
      open -g -a "Rancher Desktop" >/dev/null 2>&1 || return 1
    else
      return 1
    fi
  elif [ "$os_name" = "linux" ]; then
    if command -v systemctl >/dev/null 2>&1 \
      && systemctl --user list-unit-files docker.service 2>/dev/null | grep -q "docker.service"; then
      label="Docker (rootless systemd)"
      systemctl --user start docker >/dev/null 2>&1 || return 1
    else
      return 1
    fi
  else
    return 1
  fi

  info "Docker is stopped — starting ${label}..."
  local waited=0
  while [ "$waited" -lt 30 ]; do
    if docker info >/dev/null 2>&1; then
      ok "${label} is ready."
      return 0
    fi
    sleep 2
    waited=$((waited + 2))
  done
  return 1
}

run_worker_setup() {
  local required="$1"   # "1" when user explicitly ran `odyssey worker setup`, "0" during install/update
  local src_hint="${2:-}"
  local arch dockerfile_dir
  arch="$(detect_arch)"

  if ! command -v docker >/dev/null 2>&1; then
    if [ "$required" = "1" ]; then
      die "Docker CLI not found. Install Docker Desktop (macOS) or Docker Engine (Linux), then retry."
    fi
    info "Docker not found — skipping isolated security worker (offline & chat work without it)."
    info "Install Docker later and run: odyssey worker setup"
    return 0
  fi

  if ! docker info >/dev/null 2>&1; then
    if ! try_autostart_docker; then
      if [ "$required" = "1" ]; then
        die "Docker daemon is not running. Start Docker and run: odyssey worker setup"
      fi
      info "Docker is not running — skipping isolated security worker build."
      info "Start Docker later and run: odyssey worker setup"
      return 0
    fi
  fi

  dockerfile_dir="$(find_worker_dockerfile_dir "$src_hint" || true)"
  if [ -z "$dockerfile_dir" ]; then
    if [ "$required" = "1" ]; then
      die "Worker Dockerfile not found under $INSTALL_HOME/manage/security-worker."
    fi
    warn "Worker Dockerfile not found; skipping worker build."
    return 0
  fi

  local current_hash saved_hash image_id
  current_hash="$(sha256_file "$dockerfile_dir/Dockerfile")"
  saved_hash="$(cat "$INSTALL_HOME/$WORKER_HASH_FILE" 2>/dev/null || true)"
  image_id="$(docker image inspect --format '{{.Id}}' "$WORKER_IMAGE" 2>/dev/null || true)"

  if [ "$OPT_FORCE" != "1" ] && [ -n "$image_id" ] && [ "$current_hash" = "$saved_hash" ]; then
    ok "Docker security worker is already up to date ($WORKER_IMAGE)"
    return 0
  fi

  info "Building Docker security worker ($WORKER_IMAGE, TARGETARCH=$arch)..."
  if docker build --build-arg "TARGETARCH=$arch" -t "$WORKER_IMAGE" "$dockerfile_dir"; then
    if [ -d "$INSTALL_HOME" ]; then
      printf '%s\n' "$current_hash" > "$INSTALL_HOME/$WORKER_HASH_FILE"
    fi
    ok "Docker security worker ready ($WORKER_IMAGE)"
  else
    if [ "$required" = "1" ]; then
      die "Docker worker build failed."
    fi
    warn "Docker worker build failed (Odyssey itself is installed). Retry later with: odyssey worker setup"
  fi
}

# --- Uninstall ---------------------------------------------------------------

run_uninstall() {
  if [ ! -d "$INSTALL_HOME" ] && [ ! -e "$BIN_DIR/odyssey" ]; then
    info "Odyssey is not installed at $INSTALL_HOME."
    return 0
  fi

  if [ "$OPT_PURGE" = "1" ] && [ "$OPT_YES" != "1" ]; then
    if [ -t 0 ] && [ -t 1 ]; then
      printf '%sThis will permanently delete Odyssey AND all data in %s/.odyssey.%s Continue? [y/N] ' \
        "$C_YELLOW" "$INSTALL_HOME" "$C_RESET"
      local reply=""
      IFS= read -r reply || reply=""
      case "$reply" in
        y|Y|yes|YES) ;;
        *)
          info "Uninstall cancelled."
          return 0
          ;;
      esac
    else
      die "Refusing --purge in non-interactive mode without --yes."
    fi
  fi

  if [ -e "$BIN_DIR/odyssey" ] || [ -L "$BIN_DIR/odyssey" ]; then
    rm -f "$BIN_DIR/odyssey"
    ok "Removed launcher: $BIN_DIR/odyssey"
  fi

  if [ -d "$INSTALL_HOME" ]; then
    if [ "$OPT_PURGE" = "1" ]; then
      rm -rf "$INSTALL_HOME"
      ok "Removed $INSTALL_HOME (including .odyssey data)"
    else
      local item
      for item in odyssey.js odyssey src knowledge fixtures evaluation manage repo LICENSE NOTICE "$META_FILE" "$WORKER_HASH_FILE" ".odyssey-install.json"; do
        rm -rf "$INSTALL_HOME/$item"
      done
      # Clean up any leftover staging/old directories.
      rm -rf "$INSTALL_HOME"/.odyssey-stage.* "$INSTALL_HOME"/.old-* 2>/dev/null || true
      if [ -d "$INSTALL_HOME/.odyssey" ]; then
        ok "Removed Odyssey application files."
        info "Preserved operator data at: $INSTALL_HOME/.odyssey"
        info "Re-install anytime to keep your missions, or run with --purge to delete data."
      else
        rmdir "$INSTALL_HOME" 2>/dev/null || true
        ok "Removed $INSTALL_HOME"
      fi
    fi
  fi

  if command -v docker >/dev/null 2>&1 && docker image inspect "$WORKER_IMAGE" >/dev/null 2>&1; then
    info "Optional: remove the Docker worker image with: docker rmi $WORKER_IMAGE"
  fi
}

# --- Handle worker & uninstall actions early ---------------------------------

if [ "$ACTION" = "worker" ]; then
  case "$WORKER_SUBACTION" in
    status)      run_worker_status ;;
    setup|build) run_worker_setup "1" "" ;;
    *)           die "Unknown worker subcommand: $WORKER_SUBACTION (use setup or status)." ;;
  esac
  exit 0
fi

if [ "$ACTION" = "uninstall" ]; then
  run_uninstall
  exit 0
fi

# --- Bun detection & auto-installation ---------------------------------------

ensure_bun() {
  local candidate=""
  for candidate in \
    "${ODYSSEY_BUN:-}" \
    "$(command -v bun 2>/dev/null || true)" \
    "$HOME/.bun/bin/bun" \
    "${SAVED_BUN_BIN:-}"
  do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      printf '%s' "$candidate"
      return 0
    fi
  done

  if [ "$OPT_NO_BUN_INSTALL" = "1" ]; then
    die "Bun is required but not installed. Install Bun from https://bun.sh and retry."
  fi

  if [ "$OS_NAME" = "linux" ] && ! command -v unzip >/dev/null 2>&1; then
    die "Bun's installer requires 'unzip'. Install it (e.g. 'sudo apt-get install -y unzip') and retry."
  fi

  info "Bun not found — installing Bun in user-space (~/.bun)..."
  local bun_installer
  bun_installer="$(mktemp "${TMPDIR:-/tmp}/odyssey-bun-install.XXXXXX")"
  download_to_file "https://bun.sh/install" "$bun_installer"
  bash "$bun_installer"
  rm -f "$bun_installer"

  if [ -x "$HOME/.bun/bin/bun" ]; then
    printf '%s' "$HOME/.bun/bin/bun"
    return 0
  fi
  if command -v bun >/dev/null 2>&1; then
    command -v bun
    return 0
  fi
  die "Bun installation finished, but 'bun' binary was not found at $HOME/.bun/bin/bun."
}

# --- Source resolution (local checkout vs remote git / tarball) --------------

SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
fi

is_odyssey_checkout() {
  local dir="$1"
  [ -n "$dir" ] \
    && [ -f "$dir/package.json" ] \
    && [ -f "$dir/src/cli/index.ts" ] \
    && [ -d "$dir/src/web/static" ] \
    && [ -d "$dir/knowledge" ] \
    && [ -d "$dir/fixtures" ]
}

SOURCE_MODE=""
SRC_DIR=""
LOCAL_SOURCE_DIR=""

acquire_source() {
  # 1. Explicit --source-dir always wins.
  if [ -n "$OPT_SOURCE_DIR" ]; then
    local resolved_src
    resolved_src="$(cd -- "$OPT_SOURCE_DIR" && pwd -P)"
    is_odyssey_checkout "$resolved_src" || die "Not a valid Odyssey source checkout: $resolved_src"
    SOURCE_MODE="local"
    SRC_DIR="$resolved_src"
    LOCAL_SOURCE_DIR="$resolved_src"
    info "Using local source checkout: $SRC_DIR"
    return 0
  fi

  # 2. Running ./install.sh directly from inside a local checkout (not from $INSTALL_HOME/manage).
  if [ "$ACTION" = "install" ] && [ "$REPO_EXPLICIT" != "1" ] && [ -n "$SCRIPT_DIR" ] \
    && [ "$SCRIPT_DIR" != "$INSTALL_HOME/manage" ] && is_odyssey_checkout "$SCRIPT_DIR"; then
    SOURCE_MODE="local"
    SRC_DIR="$SCRIPT_DIR"
    LOCAL_SOURCE_DIR="$SCRIPT_DIR"
    info "Installing from local checkout: $SRC_DIR"
    return 0
  fi

  # 3. `odyssey update` on a local-checkout install (unless user explicitly requested --repo or --ref).
  if [ "$ACTION" = "update" ] && [ "$REPO_EXPLICIT" != "1" ] && [ "$REF_EXPLICIT" != "1" ] \
    && [ "$SAVED_SOURCE_MODE" = "local" ] && [ -n "$SAVED_LOCAL_SOURCE_DIR" ] \
    && is_odyssey_checkout "$SAVED_LOCAL_SOURCE_DIR"; then
    SOURCE_MODE="local"
    SRC_DIR="$SAVED_LOCAL_SOURCE_DIR"
    LOCAL_SOURCE_DIR="$SAVED_LOCAL_SOURCE_DIR"
    info "Updating from local checkout: $SRC_DIR"
    return 0
  fi

  # 4. Remote source (git clone/pull or GitHub tarball fallback).
  SOURCE_MODE="remote"
  local repo_dir="$INSTALL_HOME/repo"

  if command -v git >/dev/null 2>&1; then
    if [ -d "$repo_dir/.git" ]; then
      info "Fetching latest Odyssey ($REPO_REF) from $REPO_URL..."
      git -C "$repo_dir" remote set-url origin "$REPO_URL"
      git -C "$repo_dir" fetch --depth 1 origin "$REPO_REF"
      git -C "$repo_dir" checkout -q --force FETCH_HEAD
    else
      rm -rf "$repo_dir"
      info "Cloning Odyssey ($REPO_REF) from $REPO_URL..."
      if ! git clone --depth 1 --branch "$REPO_REF" "$REPO_URL" "$repo_dir" 2>/dev/null; then
        # Fallback for commit SHAs or non-branch refs.
        mkdir -p "$repo_dir"
        git -C "$repo_dir" init -q
        git -C "$repo_dir" remote add origin "$REPO_URL"
        git -C "$repo_dir" fetch --depth 1 origin "$REPO_REF"
        git -C "$repo_dir" checkout -q --force FETCH_HEAD
      fi
    fi
    SRC_DIR="$repo_dir"
    return 0
  fi

  # Tarball fallback when git is unavailable (supports github.com URLs).
  local clean_repo="${REPO_URL%.git}"
  case "$clean_repo" in
    https://github.com/*/*) ;;
    *) die "git is not installed and tarball fallback only supports GitHub URLs ($REPO_URL). Install git and retry." ;;
  esac

  local tar_url="${clean_repo}/archive/${REPO_REF}.tar.gz"
  local tar_tmp extract_tmp
  tar_tmp="$(mktemp "${TMPDIR:-/tmp}/odyssey-src.XXXXXX.tar.gz")"
  extract_tmp="$(mktemp -d "${TMPDIR:-/tmp}/odyssey-extract.XXXXXX")"
  info "Downloading Odyssey archive ($REPO_REF) without git..."
  download_to_file "$tar_url" "$tar_tmp"
  tar -xzf "$tar_tmp" -C "$extract_tmp" --strip-components=1
  rm -f "$tar_tmp"
  rm -rf "$repo_dir"
  mv "$extract_tmp" "$repo_dir"
  SRC_DIR="$repo_dir"
}

# --- Atomic build & publish --------------------------------------------------

STAGE_DIR=""
cleanup() {
  if [ -n "$STAGE_DIR" ] && [ -d "$STAGE_DIR" ]; then
    rm -rf "$STAGE_DIR"
  fi
}
trap cleanup EXIT

swap_dir() {
  local name="$1"
  local src="$STAGE_DIR/$name"
  local dst="$INSTALL_HOME/$name"
  local backup="$INSTALL_HOME/.old-$name"
  rm -rf "$backup"
  if [ -e "$dst" ]; then
    mv "$dst" "$backup"
  fi
  mv "$src" "$dst"
  rm -rf "$backup"
}

build_and_publish() {
  local bun_bin="$1"
  STAGE_DIR="$(mktemp -d "$INSTALL_HOME/.odyssey-stage.XXXXXX")"
  chmod 700 "$STAGE_DIR"

  info "Building Odyssey bundle with Bun..."
  BUN_CONFIG_NO_INSTALL=1 "$bun_bin" --no-env-file build "$SRC_DIR/src/cli/index.ts" \
    --target=bun --outfile "$STAGE_DIR/odyssey.js" >/dev/null

  # Copy the exact built-in runtime assets expected by odyssey.js.
  mkdir -p \
    "$STAGE_DIR/src/web/static" \
    "$STAGE_DIR/knowledge" \
    "$STAGE_DIR/fixtures" \
    "$STAGE_DIR/evaluation/datasets" \
    "$STAGE_DIR/evaluation/assessment" \
    "$STAGE_DIR/manage"
  cp -R "$SRC_DIR/src/web/static/." "$STAGE_DIR/src/web/static/"
  cp -R "$SRC_DIR/knowledge/." "$STAGE_DIR/knowledge/"
  cp -R "$SRC_DIR/fixtures/." "$STAGE_DIR/fixtures/"
  cp "$SRC_DIR/evaluation/datasets/hal-knowledge-v1.json" "$STAGE_DIR/evaluation/datasets/hal-knowledge-v1.json"
  cp "$SRC_DIR/evaluation/assessment/offline-control-corpus-v1.json" "$STAGE_DIR/evaluation/assessment/offline-control-corpus-v1.json"
  cp "$SRC_DIR/LICENSE" "$STAGE_DIR/LICENSE"
  cp "$SRC_DIR/NOTICE" "$STAGE_DIR/NOTICE"

  # Store installer & worker Dockerfile inside manage/ so update/worker/uninstall work standalone.
  if [ -f "$SRC_DIR/install.sh" ]; then
    cp "$SRC_DIR/install.sh" "$STAGE_DIR/manage/install.sh"
  elif [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/install.sh" ]; then
    cp "$SCRIPT_DIR/install.sh" "$STAGE_DIR/manage/install.sh"
  fi
  if [ -f "$STAGE_DIR/manage/install.sh" ]; then
    chmod 700 "$STAGE_DIR/manage/install.sh"
  fi
  if [ -d "$SRC_DIR/scripts/security-worker" ]; then
    mkdir -p "$STAGE_DIR/manage/security-worker"
    cp -R "$SRC_DIR/scripts/security-worker/." "$STAGE_DIR/manage/security-worker/"
  fi

  # Pre-flight check on the staged bundle before swapping live files.
  local version_json
  version_json="$(cd "$STAGE_DIR" && BUN_CONFIG_NO_INSTALL=1 "$bun_bin" --no-env-file "$STAGE_DIR/odyssey.js" --version --json)" \
    || die "Built bundle failed smoke check."
  BUILT_VERSION="$(printf '%s' "$version_json" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
  [ -n "$BUILT_VERSION" ] || BUILT_VERSION="unknown"

  # Publish atomically without touching $INSTALL_HOME/.odyssey.
  mv -f "$STAGE_DIR/odyssey.js" "$INSTALL_HOME/odyssey.js"
  mv -f "$STAGE_DIR/LICENSE" "$INSTALL_HOME/LICENSE"
  mv -f "$STAGE_DIR/NOTICE" "$INSTALL_HOME/NOTICE"
  swap_dir "src"
  swap_dir "knowledge"
  swap_dir "fixtures"
  swap_dir "evaluation"
  swap_dir "manage"

  rm -rf "$STAGE_DIR"
  STAGE_DIR=""
}

write_launcher() {
  local bun_bin="$1"
  mkdir -p "$BIN_DIR"
  local launcher="$BIN_DIR/odyssey"
  local tmp_launcher
  tmp_launcher="$(mktemp "$BIN_DIR/.odyssey-launcher.XXXXXX")"
  cat > "$tmp_launcher" <<EOF
#!/bin/sh
set -eu

ODYSSEY_HOME=$(shell_quote "$INSTALL_HOME")
BUN_BIN=$(shell_quote "$bun_bin")

case "\${1:-}" in
  update)
    PASS_TO_CLI="0"
    for arg in "\$@"; do
      case "\$arg" in
        --check|--json) PASS_TO_CLI="1" ;;
      esac
    done
    if [ "\$PASS_TO_CLI" = "0" ]; then
      shift
      if [ ! -f "\$ODYSSEY_HOME/manage/install.sh" ]; then
        printf 'Odyssey lifecycle script missing. Re-run: curl -fsSL https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash\n' >&2
        exit 1
      fi
      exec bash "\$ODYSSEY_HOME/manage/install.sh" "update" --prefix "\$ODYSSEY_HOME" "\$@"
    fi
    ;;
  uninstall|worker)
    SUBCMD="\$1"
    shift
    if [ ! -f "\$ODYSSEY_HOME/manage/install.sh" ]; then
      printf 'Odyssey lifecycle script missing. Re-run: curl -fsSL https://raw.githubusercontent.com/DalmatianuSebikk/Odyssey/main/install.sh | bash\n' >&2
      exit 1
    fi
    exec bash "\$ODYSSEY_HOME/manage/install.sh" "\$SUBCMD" --prefix "\$ODYSSEY_HOME" "\$@"
    ;;
esac

if [ ! -x "\$BUN_BIN" ]; then
  BUN_BIN="\$(command -v bun 2>/dev/null || printf '%s' "\$HOME/.bun/bin/bun")"
fi
if [ ! -x "\$BUN_BIN" ]; then
  printf 'Odyssey error: Bun runtime not found. Re-run the installer or install Bun from https://bun.sh\n' >&2
  exit 1
fi

umask 077
cd -- "\$ODYSSEY_HOME"
export BUN_CONFIG_NO_INSTALL=1
export ODYSSEY_INSTALL_HOME="\$ODYSSEY_HOME"
exec "\$BUN_BIN" --no-env-file "\$ODYSSEY_HOME/odyssey.js" "\$@"
EOF
  chmod 700 "$tmp_launcher"
  mv -f "$tmp_launcher" "$launcher"
}

write_metadata() {
  local bun_bin="$1"
  local now built_commit
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  built_commit=""
  if [ -n "$SRC_DIR" ] && [ -d "$SRC_DIR/.git" ] && command -v git >/dev/null 2>&1; then
    built_commit="$(git -C "$SRC_DIR" rev-parse HEAD 2>/dev/null || true)"
  fi
  cat > "$INSTALL_HOME/$META_FILE" <<EOF
INSTALL_SCHEMA='odyssey.quick-install.v1'
SAVED_BIN_DIR=$(shell_quote "$BIN_DIR")
SAVED_REPO=$(shell_quote "$REPO_URL")
SAVED_REF=$(shell_quote "$REPO_REF")
SAVED_COMMIT=$(shell_quote "$built_commit")
SAVED_SOURCE_MODE=$(shell_quote "$SOURCE_MODE")
SAVED_LOCAL_SOURCE_DIR=$(shell_quote "$LOCAL_SOURCE_DIR")
SAVED_BUN_BIN=$(shell_quote "$bun_bin")
ODYSSEY_VERSION=$(shell_quote "$BUILT_VERSION")
INSTALLED_AT=$(shell_quote "$now")
EOF
  chmod 600 "$INSTALL_HOME/$META_FILE"
}

# --- PATH setup --------------------------------------------------------------

PATH_UPDATED_RC=""

configure_path() {
  if [ "$OPT_NO_PATH" = "1" ]; then
    return 0
  fi
  case ":$PATH:" in
    *":$BIN_DIR:"*) return 0 ;;
  esac

  local shell_name rc_file export_line
  shell_name="$(basename -- "${SHELL:-sh}")"
  case "$shell_name" in
    zsh)  rc_file="$HOME/.zshrc" ;;
    bash)
      if [ "$OS_NAME" = "macos" ] && [ -f "$HOME/.bash_profile" ] && [ ! -f "$HOME/.bashrc" ]; then
        rc_file="$HOME/.bash_profile"
      else
        rc_file="$HOME/.bashrc"
      fi
      ;;
    *)    rc_file="$HOME/.profile" ;;
  esac

  if [ "$BIN_DIR" = "$HOME/.local/bin" ]; then
    export_line='export PATH="$HOME/.local/bin:$PATH"'
  else
    export_line="export PATH=$(shell_quote "$BIN_DIR"):\$PATH"
  fi

  if [ -f "$rc_file" ] && grep -Fq "$BIN_DIR" "$rc_file" 2>/dev/null; then
    return 0
  fi
  if [ "$BIN_DIR" = "$HOME/.local/bin" ] && [ -f "$rc_file" ] && grep -Fq '$HOME/.local/bin' "$rc_file" 2>/dev/null; then
    return 0
  fi

  printf '\n# Odyssey CLI\n%s\n' "$export_line" >> "$rc_file"
  PATH_UPDATED_RC="$rc_file"
}

# --- Main install / update flow ----------------------------------------------

main() {
  OS_NAME="$(detect_os)"
  ARCH_NAME="$(detect_arch)"

  if [ "$(id -u)" -eq 0 ]; then
    warn "Running as root is not required; Odyssey installs in user-space ($INSTALL_HOME)."
  fi

  umask 077
  ensure_managed_or_empty_home

  local is_upgrade="0"
  if [ -d "$INSTALL_HOME/.odyssey" ] || [ -f "$INSTALL_HOME/odyssey.js" ]; then
    is_upgrade="1"
  fi

  mkdir -p "$INSTALL_HOME"
  chmod 700 "$INSTALL_HOME"

  info "Platform: ${OS_NAME}/${ARCH_NAME}"
  BUN_BIN="$(ensure_bun)"
  ok "Bun runtime: $BUN_BIN ($("$BUN_BIN" --version))"

  acquire_source
  build_and_publish "$BUN_BIN"

  mkdir -p "$INSTALL_HOME/.odyssey"
  chmod 700 "$INSTALL_HOME/.odyssey"

  write_launcher "$BUN_BIN"
  write_metadata "$BUN_BIN"

  info "Initializing Odyssey runtime..."
  if [ "$is_upgrade" = "0" ] && [ "$OPT_NO_KNOWLEDGE" != "1" ]; then
    "$BIN_DIR/odyssey" setup --enable-knowledge --runtime-dir "$INSTALL_HOME/.odyssey" --json >/dev/null
  else
    "$BIN_DIR/odyssey" setup --runtime-dir "$INSTALL_HOME/.odyssey" --json >/dev/null
  fi
  "$BIN_DIR/odyssey" doctor --runtime-dir "$INSTALL_HOME/.odyssey" --json >/dev/null
  ok "Runtime verified ($INSTALL_HOME/.odyssey)"

  if [ "$OPT_NO_WORKER" != "1" ]; then
    run_worker_setup "0" "$SRC_DIR"
  else
    info "Skipped Docker security worker (--no-worker)."
  fi

  configure_path

  printf '\n'
  if [ "$is_upgrade" = "1" ]; then
    printf '%sOdyssey v%s updated successfully.%s\n' "$C_BOLD$C_GREEN" "$BUILT_VERSION" "$C_RESET"
  else
    printf '%sOdyssey v%s installed successfully.%s\n' "$C_BOLD$C_GREEN" "$BUILT_VERSION" "$C_RESET"
  fi
  printf '  Launcher: %s\n' "$BIN_DIR/odyssey"
  printf '  Data:     %s\n' "$INSTALL_HOME/.odyssey"
  printf '\n'

  if [ -n "$PATH_UPDATED_RC" ]; then
    printf '  %sReload your shell PATH once:%s\n' "$C_YELLOW" "$C_RESET"
    printf '    source %s\n\n' "$PATH_UPDATED_RC"
  elif [ "$OPT_NO_PATH" != "1" ]; then
    case ":$PATH:" in
      *":$BIN_DIR:"*) ;;
      *)
        printf '  %sAdd Odyssey to your PATH:%s\n' "$C_YELLOW" "$C_RESET"
        printf '    export PATH="%s:$PATH"\n\n' "$BIN_DIR"
        ;;
    esac
  fi

  printf '  Next steps:\n'
  printf '    %sodyssey serve%s          Start the workstation UI\n' "$C_BOLD" "$C_RESET"
  printf '    %sodyssey update%s         Update Odyssey in-place\n' "$C_BOLD" "$C_RESET"
  printf '    %sodyssey worker setup%s   Build or refresh the Docker security worker\n' "$C_BOLD" "$C_RESET"
  printf '    %sodyssey uninstall%s      Remove Odyssey (preserves data by default)\n' "$C_BOLD" "$C_RESET"
}

main
