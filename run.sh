#!/usr/bin/env bash
# Safar: one command to run the whole platform locally, no Docker or Homebrew needed.
#
#   ./run.sh           install what is missing, start Redis + Kafka + 4 services + web portals + driver simulator
#   ./run.sh stop      stop everything this script started (including Redis and Kafka)
#   ./run.sh status    show what is running
#
# Works on macOS (Intel and Apple Silicon) and Linux. Tools it cannot find on your PATH (Java 21, Maven,
# Node, Redis, Kafka) are downloaded once into ~/.safar (override with SAFAR_HOME). Nothing needs sudo.
# Options (environment variables): NO_SIM=1 to skip the driver simulator, SKIP_BUILD=1 to reuse built jars.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
TOOLS="${SAFAR_HOME:-$HOME/.safar}"
RUN="$ROOT/.run"
LOGS="$RUN/logs"
SERVICES="location pricing matching trip"

JDK_VERSION=21
MAVEN_VERSION=3.9.9
NODE_VERSION=22.12.0
REDIS_VERSION=7.4.1
KAFKA_FALLBACK=3.9.1   # from archive.apache.org (permanent but slow) if the fast mirror is unreachable
KAFKA_DIR=""

say()  { printf '\033[1;33m▸ %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
port_of() { case "$1" in location) echo 8081;; pricing) echo 8082;; matching) echo 8083;; trip) echo 8080;; esac; }

case "$(uname -s)" in
  Darwin) OS=mac ;;
  Linux)  OS=linux ;;
  *) die "Unsupported OS $(uname -s): use macOS or Linux (on Windows, use WSL)." ;;
esac
case "$(uname -m)" in
  x86_64|amd64)  ARCH=x64 ;;
  arm64|aarch64) ARCH=arm64 ;;
  *) die "Unsupported CPU $(uname -m)" ;;
esac

download() { # url dest
  say "Downloading $(basename "$2")"
  curl -fL --retry 3 --progress-bar -o "$2.part" "$1" || die "Download failed: $1"
  mv "$2.part" "$2"
}

# ---------------------------------------------------------------- tools
java_major() { "$1" -version 2>&1 | awk -F'"' '/version/ {split($2, v, "."); print (v[1] == "1" ? v[2] : v[1]); exit}'; }

ensure_java() {
  if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/java" ] && [ "$(java_major "$JAVA_HOME/bin/java")" -ge 21 ]; then return; fi
  if command -v java >/dev/null && [ "$(java_major java)" -ge 21 ] 2>/dev/null; then
    if [ "$OS" = mac ] && /usr/libexec/java_home -v 21+ >/dev/null 2>&1; then
      JAVA_HOME="$(/usr/libexec/java_home -v 21+)"
    else
      JAVA_HOME="$(cd "$(dirname "$(readlink -f "$(command -v java)" 2>/dev/null || command -v java)")/.." && pwd)"
    fi
    export JAVA_HOME; return
  fi
  local home
  home="$(ls -d "$TOOLS"/jdk-21*/Contents/Home "$TOOLS"/jdk-21* 2>/dev/null | head -1 || true)"
  if [ -z "$home" ] || [ ! -x "$home/bin/java" ]; then
    local a=$ARCH; [ "$a" = arm64 ] && a=aarch64
    download "https://api.adoptium.net/v3/binary/latest/$JDK_VERSION/ga/$OS/$a/jdk/hotspot/normal/eclipse" "$TOOLS/jdk.tar.gz"
    tar xzf "$TOOLS/jdk.tar.gz" -C "$TOOLS" && rm "$TOOLS/jdk.tar.gz"
    home="$(ls -d "$TOOLS"/jdk-21*/Contents/Home "$TOOLS"/jdk-21* 2>/dev/null | head -1)"
  fi
  [ -d "$home/Contents/Home" ] && home="$home/Contents/Home"
  export JAVA_HOME="$home"
}

ensure_maven() {
  if command -v mvn >/dev/null; then MVN=mvn; return; fi
  MVN="$TOOLS/apache-maven-$MAVEN_VERSION/bin/mvn"
  if [ ! -x "$MVN" ]; then
    download "https://archive.apache.org/dist/maven/maven-3/$MAVEN_VERSION/binaries/apache-maven-$MAVEN_VERSION-bin.tar.gz" "$TOOLS/maven.tar.gz"
    tar xzf "$TOOLS/maven.tar.gz" -C "$TOOLS" && rm "$TOOLS/maven.tar.gz"
  fi
}

ensure_node() {
  if command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ]; then return; fi
  local os=$OS; [ "$os" = mac ] && os=darwin
  local dir="$TOOLS/node-v$NODE_VERSION-$os-$ARCH"
  if [ ! -x "$dir/bin/node" ]; then
    download "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-$os-$ARCH.tar.gz" "$TOOLS/node.tar.gz"
    tar xzf "$TOOLS/node.tar.gz" -C "$TOOLS" && rm "$TOOLS/node.tar.gz"
  fi
  export PATH="$dir/bin:$PATH"
}

ensure_redis() {
  if command -v redis-server >/dev/null; then REDIS_SERVER=redis-server; REDIS_CLI=redis-cli; return; fi
  local dir="$TOOLS/redis-$REDIS_VERSION"
  REDIS_SERVER="$dir/src/redis-server"; REDIS_CLI="$dir/src/redis-cli"
  [ -x "$REDIS_SERVER" ] && return
  if [ "$OS" = mac ] && ! xcode-select -p >/dev/null 2>&1; then
    die "Redis must be compiled once and needs Apple's command-line tools. Run:  xcode-select --install   then run ./run.sh again."
  fi
  if ! command -v make >/dev/null || ! command -v cc >/dev/null; then
    [ "$OS" = mac ] && die "Redis must be compiled once and needs Apple's command-line tools. Run:  xcode-select --install   then run ./run.sh again."
    die "Redis must be compiled once and needs make and a C compiler (e.g. sudo apt install build-essential)."
  fi
  download "https://github.com/redis/redis/archive/refs/tags/$REDIS_VERSION.tar.gz" "$TOOLS/redis.tar.gz"
  tar xzf "$TOOLS/redis.tar.gz" -C "$TOOLS" && rm "$TOOLS/redis.tar.gz"
  say "Compiling Redis (one time, about a minute)"
  (cd "$dir" && make -j4 BUILD_TLS=no >"$TOOLS/redis-build.log" 2>&1) || die "Redis build failed, see $TOOLS/redis-build.log"
}

ensure_kafka() {
  KAFKA_DIR="$(ls -d "$TOOLS"/kafka_2.13-* 2>/dev/null | grep -v '\.tgz$' | sort | tail -1 || true)"
  if [ -n "$KAFKA_DIR" ] && [ -x "$KAFKA_DIR/bin/kafka-server-start.sh" ]; then return; fi
  # The Apache mirror only keeps current releases, so ask it which ones it has and take the newest.
  local v
  v="$(curl -fsL --max-time 20 https://downloads.apache.org/kafka/ 2>/dev/null \
       | grep -o 'href="[0-9][0-9.]*/"' | tr -d 'href="/' | sort -t. -k1,1n -k2,2n -k3,3n | tail -1 || true)"
  if [ -n "$v" ] && curl -fsI --max-time 20 "https://downloads.apache.org/kafka/$v/kafka_2.13-$v.tgz" >/dev/null 2>&1; then
    download "https://downloads.apache.org/kafka/$v/kafka_2.13-$v.tgz" "$TOOLS/kafka.tgz"
  else
    v=$KAFKA_FALLBACK
    download "https://archive.apache.org/dist/kafka/$v/kafka_2.13-$v.tgz" "$TOOLS/kafka.tgz"
  fi
  tar xzf "$TOOLS/kafka.tgz" -C "$TOOLS" && rm "$TOOLS/kafka.tgz"
  KAFKA_DIR="$TOOLS/kafka_2.13-$v"
}

# ---------------------------------------------------------------- infrastructure
start_redis() {
  if port_open 6379; then ok "Redis already running on 6379"; return; fi
  mkdir -p "$TOOLS/redis-data"
  # appendonly: trips are stored in Redis, so they survive a restart of Redis too.
  "$REDIS_SERVER" --port 6379 --daemonize yes --dir "$TOOLS/redis-data" --appendonly yes \
    --pidfile "$RUN/redis.pid" --logfile "$LOGS/redis.log" >/dev/null
  for _ in $(seq 1 50); do port_open 6379 && break; sleep 0.2; done
  port_open 6379 || die "Redis did not start, see $LOGS/redis.log"
  touch "$RUN/started-redis"; ok "Redis started"
}

start_kafka() {
  if port_open 9092; then ok "Kafka already running on 9092"; return; fi
  local cfg="$TOOLS/kafka-server.properties" base="$KAFKA_DIR/config/server.properties" standalone="--standalone"
  # Kafka 3.x keeps its KRaft config in config/kraft/; Kafka 4.x is KRaft-only and formats with --standalone.
  if [ -f "$KAFKA_DIR/config/kraft/server.properties" ]; then base="$KAFKA_DIR/config/kraft/server.properties"; standalone=""; fi
  sed "s#^log.dirs=.*#log.dirs=$TOOLS/kafka-data#" "$base" > "$cfg"
  if [ ! -f "$TOOLS/kafka-data/meta.properties" ]; then
    "$KAFKA_DIR/bin/kafka-storage.sh" format $standalone -t "$("$KAFKA_DIR/bin/kafka-storage.sh" random-uuid)" -c "$cfg" >/dev/null
  fi
  KAFKA_HEAP_OPTS="-Xms256m -Xmx512m" LOG_DIR="$LOGS/kafka" "$KAFKA_DIR/bin/kafka-server-start.sh" -daemon "$cfg"
  say "Waiting for Kafka"
  for _ in $(seq 1 120); do port_open 9092 && break; sleep 0.5; done
  port_open 9092 || die "Kafka did not start, see $LOGS/kafka/server.log"
  touch "$RUN/started-kafka"; ok "Kafka started"
}

# ---------------------------------------------------------------- app
build() {
  local jar="$ROOT/trip-service/target/trip-service-1.0.0-SNAPSHOT.jar"
  if [ "${SKIP_BUILD:-}" = 1 ] && [ -f "$jar" ]; then return; fi
  say "Building the services (first time downloads dependencies, a few minutes)"
  (cd "$ROOT" && "$MVN" -q -DskipTests install) || die "Maven build failed"
  ok "Services built"
}

start_services() {
  for s in $SERVICES; do
    local port; port=$(port_of "$s")
    if port_open "$port"; then ok "$s-service already running on $port"; continue; fi
    "$JAVA_HOME/bin/java" -Xmx384m -jar "$ROOT/$s-service/target/$s-service-1.0.0-SNAPSHOT.jar" \
      > "$LOGS/$s-service.log" 2>&1 &
    echo $! > "$RUN/$s.pid"
  done
  say "Waiting for the services to come up"
  for s in $SERVICES; do
    local port; port=$(port_of "$s")
    for _ in $(seq 1 120); do
      curl -sf "http://127.0.0.1:$port/actuator/health" >/dev/null 2>&1 && break
      if [ -f "$RUN/$s.pid" ] && ! kill -0 "$(cat "$RUN/$s.pid")" 2>/dev/null; then
        tail -20 "$LOGS/$s-service.log"; die "$s-service crashed, full log: $LOGS/$s-service.log"
      fi
      sleep 1
    done
    curl -sf "http://127.0.0.1:$port/actuator/health" >/dev/null || die "$s-service not healthy, see $LOGS/$s-service.log"
    ok "$s-service up on $port"
  done
}

frontend_deps() {
  cd "$ROOT/frontend"
  if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    say "Installing web dependencies"
    npm install --no-audit --no-fund --loglevel=error
  fi
}

stop_all() {
  for s in $SERVICES; do
    if [ -f "$RUN/$s.pid" ]; then kill "$(cat "$RUN/$s.pid")" 2>/dev/null || true; rm -f "$RUN/$s.pid"; fi
  done
  if [ -f "$RUN/started-kafka" ]; then
    [ -n "$KAFKA_DIR" ] || KAFKA_DIR="$(ls -d "$TOOLS"/kafka_2.13-* 2>/dev/null | sort | tail -1)"
    "$KAFKA_DIR/bin/kafka-server-stop.sh" >/dev/null 2>&1 || true; rm -f "$RUN/started-kafka"
  fi
  if [ -f "$RUN/started-redis" ]; then
    if [ -f "$RUN/redis.pid" ]; then kill "$(cat "$RUN/redis.pid")" 2>/dev/null || true; fi
    rm -f "$RUN/started-redis"
  fi
  ok "Stopped"
}

status() {
  for p in "Redis 6379" "Kafka 9092" "trip-service 8080" "location-service 8081" "pricing-service 8082" "matching-service 8083" "web 5173"; do
    set -- $p
    if port_open "$2"; then ok "$1 (:$2)"; else printf '  %s (:%s) not running\n' "$1" "$2"; fi
  done
}

mkdir -p "$TOOLS" "$LOGS"
case "${1:-start}" in
  stop)   stop_all; exit 0 ;;
  status) status; exit 0 ;;
  start)  ;;
  *) die "Usage: ./run.sh [start|stop|status]" ;;
esac

command -v curl >/dev/null || die "curl is required"
ensure_java; ensure_maven; ensure_node; ensure_redis; ensure_kafka
export PATH="$JAVA_HOME/bin:$PATH"
ok "Java $(java_major "$JAVA_HOME/bin/java"), Node $(node -v), Redis $("$REDIS_SERVER" --version | awk '{print $3}' | tr -d v=), $(basename "$KAFKA_DIR")"

start_redis
start_kafka
build
start_services
frontend_deps

cleanup() {
  echo
  say "Shutting down (Redis and Kafka keep your data in $TOOLS)"
  stop_all
}
trap cleanup EXIT

cat <<EOF

  Safar is running. Open in your browser:
    Traveller app  http://localhost:5173/
    Driver app     http://localhost:5173/driver/
    Admin          http://localhost:5173/admin/
  Logs: $LOGS   ·   Press Ctrl-C to stop everything.

EOF
cd "$ROOT/frontend"
if [ "${NO_SIM:-}" = 1 ]; then npm run dev:web; else npm run dev; fi
