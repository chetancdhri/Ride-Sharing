#!/usr/bin/env bash
# Safar: one command to run the whole platform locally, no Docker or Homebrew needed.
#
#   ./run.sh           install what is missing, start Redis + Kafka + 4 services + web portals
#   ./run.sh stop      stop everything this script started (including Redis and Kafka)
#   ./run.sh status    show what is running
#   ./run.sh doctor    collect a diagnostic report (ports, versions, errors) to paste when asking for help
#
# Works on macOS (Intel and Apple Silicon) and Linux. Tools it cannot find on your PATH (Java 21, Maven,
# Node, Redis, Kafka) are downloaded once into ~/.safar (override with SAFAR_HOME). Nothing needs sudo.
# Options (environment variables): SKIP_BUILD=1 to reuse built jars, SIM=1 for demo mode (simulated drivers).
# Normally only registered partners (signed up in the Partner app) drive; demo drivers are removed at start.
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
warn() { printf '\033[1;35m! %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
pid_on_port() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1; }
cmd_full() { ps -ww -o command= -p "$1" 2>/dev/null; }
cmd_of() { cmd_full "$1" | cut -c1-160; }   # for messages

DOCKER_PATTERN='com\.docker|docker-proxy|vpnkit|Docker\.app|containerd|colima|limactl|OrbStack|rancher'
is_docker() { cmd_full "${1:-0}" | grep -Eq "$DOCKER_PATTERN"; }

docker_help() {
  cat <<EOF
   Those ports are published by Docker: most likely this project's own 'docker compose up' is still running.
   Pick one:
     * Use ./run.sh: stop the containers, then run ./run.sh again:
           docker compose down
       (run it in this folder, or in Docker Desktop: Containers -> stop "ride-sharing")
     * Use Docker instead:
           docker compose down && docker compose up --build
       then open http://localhost:3000  (driver app: /driver/, admin: /admin/)
EOF
}

# The app's own ports must be free (or held by an older copy of this project, which is replaced).
# Docker publishing them means the compose stack is running: say so up front, with what to do.
check_docker_conflicts() {
  local busy="" p pid
  for p in 9090 8080 8081 8082 8083 5173; do
    port_open "$p" || continue
    pid="$(pid_on_port "$p")"
    if [ -n "$pid" ] && is_docker "$pid"; then busy="$busy $p"; fi
  done
  [ -z "$busy" ] && return 0
  die "Ports$busy are in use by Docker.
$(docker_help)"
}

# Runs a command, giving up after N seconds (macOS has no 'timeout' command).
with_timeout() {
  local t=$1 i=0 p; shift
  "$@" >/dev/null 2>&1 & p=$!
  while kill -0 "$p" 2>/dev/null; do
    if [ $i -ge $((t * 2)) ]; then kill "$p" 2>/dev/null; return 1; fi
    sleep 0.5; i=$((i + 1))
  done
  wait "$p"
}

# A port is busy. If our own kind of process holds it (an older run of this project), stop it so the fresh
# build is what runs: old services do not understand the current API and answer 400 Bad Request.
# Anything else holding the port is someone else's program: say which, and stop.
free_port() { # port pattern label
  port_open "$1" || return 0
  local pid cmd
  pid="$(pid_on_port "$1")"
  cmd="$( [ -n "$pid" ] && cmd_full "$pid" )"
  if [ -n "$pid" ] && printf '%s' "$cmd" | grep -Eq "$2"; then
    say "Stopping an old $3 on port $1 (pid $pid) so the new version can start"
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 30); do port_open "$1" || return 0; sleep 0.5; done
    kill -9 "$pid" 2>/dev/null || true; sleep 1
    port_open "$1" && die "Could not stop pid $pid on port $1. Run:  kill -9 $pid   and try again."
    return 0
  fi
  if [ -n "$pid" ] && is_docker "$pid"; then die "Port $1 is needed for $3 but Docker is using it.
$(docker_help)"; fi
  die "Port $1 is needed for $3 but another program is using it:
     $(printf '%s' "${cmd:-unknown program (pid ${pid:-?})}" | cut -c1-160)
   Quit that program (or run:  kill ${pid:-<pid>}) and run ./run.sh again."
}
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

is_java21() { [ -n "$1" ] && [ -x "$1/bin/java" ] && [ -x "$1/bin/javac" ] && [ "$(java_major "$1/bin/java")" = 21 ]; }

# Exactly Java 21 (the version the project is built and tested with), even if a newer one is installed too:
# your JAVA_HOME if it is 21, else an installed 21, else a private copy downloaded into ~/.safar.
ensure_java() {
  if is_java21 "${JAVA_HOME:-}"; then export JAVA_HOME; return; fi
  local h=""
  if [ "$OS" = mac ]; then h="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"; fi
  if ! is_java21 "$h" && command -v java >/dev/null; then
    h="$(cd "$(dirname "$(readlink -f "$(command -v java)" 2>/dev/null || command -v java)")/.." && pwd)"
  fi
  if is_java21 "$h"; then export JAVA_HOME="$h"; return; fi
  local home
  home="$(dirname "$(dirname "$(find "$TOOLS/jdk21" -maxdepth 5 -type f -path '*/bin/java' 2>/dev/null | head -1)")")"
  if [ ! -x "$home/bin/java" ]; then
    local a=$ARCH a2=$ARCH os2=$OS
    [ "$a" = arm64 ] && a=aarch64 && a2=aarch64
    [ "$OS" = mac ] && os2=macos
    rm -rf "$TOOLS/jdk21" && mkdir -p "$TOOLS/jdk21"
    # Eclipse Temurin first, Amazon Corretto if that site is unreachable: both are free OpenJDK 21 builds.
    if ! (download "https://api.adoptium.net/v3/binary/latest/$JDK_VERSION/ga/$OS/$a/jdk/hotspot/normal/eclipse" "$TOOLS/jdk.tar.gz"); then
      download "https://corretto.aws/downloads/latest/amazon-corretto-$JDK_VERSION-$a2-$os2-jdk.tar.gz" "$TOOLS/jdk.tar.gz"
    fi
    tar xzf "$TOOLS/jdk.tar.gz" -C "$TOOLS/jdk21" && rm "$TOOLS/jdk.tar.gz"
    home="$(dirname "$(dirname "$(find "$TOOLS/jdk21" -maxdepth 5 -type f -path '*/bin/java' | head -1)")")"
    [ -x "$home/bin/java" ] || die "Java download did not contain a JDK; delete $TOOLS/jdk21 and try again."
  fi
  export JAVA_HOME="$home"
}

ensure_maven() {
  # Always this project's own Maven, never one already installed (e.g. Homebrew's): those can run on another
  # Java or read personal settings, and then build files that Java 21 cannot load ("wrong version 69.0").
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
  if port_open 6379; then
    if "$REDIS_CLI" -p 6379 ping 2>/dev/null | grep -q PONG; then ok "Redis already running on 6379"; return; fi
    free_port 6379 "redis-server" "Redis"
  fi
  mkdir -p "$TOOLS/redis-data"
  # appendonly: trips are stored in Redis, so they survive a restart of Redis too.
  "$REDIS_SERVER" --port 6379 --daemonize yes --dir "$TOOLS/redis-data" --appendonly yes \
    --pidfile "$RUN/redis.pid" --logfile "$LOGS/redis.log" >/dev/null
  for _ in $(seq 1 50); do port_open 6379 && break; sleep 0.2; done
  port_open 6379 || die "Redis did not start, see $LOGS/redis.log"
  touch "$RUN/started-redis"; ok "Redis started"
}

start_kafka() {
  if port_open 9092; then
    if printf '%s' "$(cmd_full "$(pid_on_port 9092)")" | grep -q "kafka"; then ok "Kafka already running on 9092"; return; fi
    # Something else answers on 9092 (e.g. a Kafka container): fine, if it really is a working Kafka broker.
    if with_timeout 20 "$KAFKA_DIR/bin/kafka-broker-api-versions.sh" --bootstrap-server localhost:9092; then
      if is_docker "$(pid_on_port 9092)"; then ok "Kafka already running on 9092 (in Docker)"; else ok "Kafka already running on 9092"; fi
      return
    fi
    free_port 9092 "kafka\\.Kafka" "Kafka"
  fi
  free_port 9093 "kafka\\.Kafka" "Kafka controller"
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
  if command -v git >/dev/null && [ -d "$ROOT/.git" ] && ! (cd "$ROOT" && git diff --quiet -- pom.xml '*/pom.xml' 2>/dev/null); then
    warn "Your copy of the build files (pom.xml) has local edits. If the build fails, see them with:
   git diff -- pom.xml '*/pom.xml'     and undo them with:   git checkout -- pom.xml '*/pom.xml'"
  fi
  say "Building the services (first time downloads dependencies, a few minutes)"
  # Always compile for Java 21, the version this project targets and run.sh installs, even if a local edit,
  # MAVEN_OPTS or another tool asks for a newer one (that fails with "release version NN not supported").
  # If a build fails, retry once from scratch: old output in */target (for example compiled by a newer Java,
  # "class file has wrong version 69.0, should be 65.0") is never reused by an incremental build.
  # MAVEN_SKIP_RC: ignore ~/.mavenrc and /etc/mavenrc, which can point Maven at another Java.
  mvn21() { (cd "$ROOT" && MAVEN_SKIP_RC=true MAVEN_OPTS="" MAVEN_ARGS="" JAVA_HOME="$JAVA_HOME" \
    "$MVN" -q -DskipTests -Djava.version=21 -Dmaven.compiler.release=21 "$@"); }
  # Build folders that belong to another user (e.g. after a build with sudo) can't be cleaned or rewritten.
  local m owner
  for m in common location-service pricing-service matching-service trip-service; do
    [ -d "$ROOT/$m/target" ] || continue
    if [ -n "$(find "$ROOT/$m/target" ! -user "$(id -u)" -print -quit 2>/dev/null)" ]; then
      owner="$(ls -ld "$ROOT/$m/target" | awk '{print $3}')"
      die "Some build files in $m/target belong to another user ($owner), so they can't be rebuilt. Remove them once:
   sudo rm -rf \"$ROOT\"/*/target     then ./run.sh again."
    fi
  done
  # An editor (VS Code's Java extension, IntelliJ, Eclipse) building the same folders at the same time makes the
  # build fail at random ("unable to be deleted") and can leave files from its own, newer Java.
  if pgrep -f 'org.eclipse.jdt.ls|jdt.ls.core|IntelliJ IDEA|idea.app|com.intellij|eclipse.equinox.launcher' >/dev/null 2>&1; then
    warn "A Java editor (VS Code Java, IntelliJ or Eclipse) is running. If it has this project open it may build
   the same folders at the same time; if the build fails, quit it and run ./run.sh again."
  fi
  # Files built earlier by another Java can't be loaded by Java 21: start from scratch if any are found.
  if [ -n "$(stale_classes)" ]; then
    warn "Old build output from another Java version found; rebuilding from scratch"
    mvn21 clean >/dev/null || true
  fi
  # If a build fails, retry once from scratch: old output in */target is never reused that way.
  mvn21 install || {
    warn "Build failed; removing old build output and building again from scratch"
    mvn21 clean install
  } || die "Maven build failed.
   If it says \"unable to be deleted\": another program is building this folder at the same time, usually
   an editor with the project open (VS Code, IntelliJ). Quit it, then:  rm -rf */target  and  ./run.sh
   If it says \"release version NN not supported\", your copy asks for a newer Java than 21: run
   git diff -- pom.xml '*/pom.xml'   and   git checkout -- pom.xml '*/pom.xml'   then ./run.sh again."
  local bad; bad="$(stale_classes)"
  if [ -n "$bad" ]; then
    die "The build produced files for a Java newer than 21 ($bad). Maven used: $(MAVEN_SKIP_RC=true JAVA_HOME="$JAVA_HOME" "$MVN" -v 2>&1 | head -3 | tr '\n' ' ')
   Please paste this message to whoever helps you with Safar."
  fi
  ok "Services built"
}

# Prints the first class file in a module's build output whose format is not Java 21 (major version 65).
stale_classes() {
  local m f v
  for m in common location-service pricing-service matching-service trip-service; do
    f="$(find "$ROOT/$m/target/classes" -name '*.class' -print -quit 2>/dev/null)"
    [ -n "$f" ] || continue
    v="$(od -An -tu1 -j7 -N1 "$f" 2>/dev/null | tr -d ' ')"
    if [ -n "$v" ] && [ "$v" != 65 ]; then echo "$m: class version $v"; return; fi
  done
}

start_services() {
  # Always run the build we just made: any older copy of a service is stopped first.
  free_port 9090 "service-1\\.0\\.0-SNAPSHOT\\.jar" "location-service (gRPC)"
  for s in $SERVICES; do
    free_port "$(port_of "$s")" "service-1\\.0\\.0-SNAPSHOT\\.jar" "$s-service"
  done
  for s in $SERVICES; do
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
        show_errors "$LOGS/$s-service.log"; die "$s-service crashed, full log: $LOGS/$s-service.log"
      fi
      sleep 1
    done
    curl -sf "http://127.0.0.1:$port/actuator/health" >/dev/null \
      || { show_errors "$LOGS/$s-service.log"; die "$s-service did not become healthy, full log: $LOGS/$s-service.log"; }
    ok "$s-service up on $port"
  done
}

show_errors() { # log file: the lines that explain a failure, not 200 lines of startup noise
  echo "---- $(basename "$1") ----"
  grep -E "ERROR|Exception|Caused by|APPLICATION FAILED|Description:|Action:|already in use" "$1" 2>/dev/null | grep -v "^\s*at " | tail -15 \
    || tail -20 "$1"
  echo "----"
}

# Login secrets, made once and kept in $TOOLS/secrets (only readable by you, never in the repository):
#   JWT_SECRET      signs login tokens; every service checks tokens with it
#   ADMIN_PASSWORD  for the Admin console
# Values already in the environment (or in .env.local) win.
secrets() {
  local file="$TOOLS/secrets"
  mkdir -p "$TOOLS"
  if [ ! -f "$file" ]; then
    ( umask 077
      printf 'JWT_SECRET=%s\nADMIN_PASSWORD=%s\n' \
        "$(rand_chars 'A-Za-z0-9' 48)" \
        "$(rand_chars 'a-km-z2-9' 12)" > "$file" )
  fi
  chmod 600 "$file"
  local jwt admin
  jwt="$(sed -n 's/^JWT_SECRET=//p' "$file")"; admin="$(sed -n 's/^ADMIN_PASSWORD=//p' "$file")"
  export JWT_SECRET="${JWT_SECRET:-$jwt}" ADMIN_PASSWORD="${ADMIN_PASSWORD:-$admin}"
  # No SMS gateway locally: login codes are shown in the app. Set AUTH_DEV_OTP=false once SMS is wired up.
  export AUTH_DEV_OTP="${AUTH_DEV_OTP:-true}"
}

# Optional settings in .env.local at the top of the project (ignored by git), e.g. GOOGLE_MAPS_API_KEY=...
load_env_local() {
  [ -f "$ROOT/.env.local" ] || return 0
  set -a; . "$ROOT/.env.local"; set +a
  ok "Loaded settings from .env.local"
}

# Google Maps (optional): GOOGLE_MAPS_API_KEY for the services (routes, search, addresses) and
# GOOGLE_MAPS_BROWSER_KEY for the map tiles in the browser. One key may be used for both on your own computer.
google_maps() {
  if [ -n "${GOOGLE_MAPS_API_KEY:-}" ]; then
    export VITE_GOOGLE_MAPS_API_KEY="${VITE_GOOGLE_MAPS_API_KEY:-${GOOGLE_MAPS_BROWSER_KEY:-$GOOGLE_MAPS_API_KEY}}"
    ok "Google Maps key found: Google routes with live traffic, place search, addresses and map tiles"
  elif [ -n "${GOOGLE_MAPS_BROWSER_KEY:-}" ]; then
    export VITE_GOOGLE_MAPS_API_KEY="${VITE_GOOGLE_MAPS_API_KEY:-$GOOGLE_MAPS_BROWSER_KEY}"
    ok "Google map tiles on (set GOOGLE_MAPS_API_KEY too for Google routes and search)"
  fi
}

# N random characters from a set. Its own subshell without pipefail: head closing the pipe early is normal,
# but tr then gets SIGPIPE, which would otherwise abort the script (exit code 141).
rand_chars() { (set +o pipefail; LC_ALL=C tr -dc "$1" </dev/urandom | head -c "$2"); }

# A field from a flat JSON answer (enough for the smoke test; no jq needed).
json_field() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p"; }

# End-to-end check through the same APIs the apps use. A failure here prints the server's own answer,
# which says exactly what is wrong.
smoke_test() {
  say "Checking the backend"
  local out token phone code auth
  out="$(curl -s -w ' HTTP%{http_code}' "http://127.0.0.1:8080/api/v1/trips?limit=1")"
  case "$out" in *HTTP401) ;; *) die "Trip service answered without a login (expected 401): $out" ;; esac
  # Sign in the way the traveller app does: mobile number -> code -> token (a fresh test number each time).
  phone="9$(rand_chars '0-9' 9)"
  out="$(curl -s -H 'Content-Type: application/json' -d "{\"phone\":\"$phone\",\"role\":\"RIDER\"}" http://127.0.0.1:8080/api/v1/auth/otp)"
  code="$(printf '%s' "$out" | json_field devOtp)"
  [ -n "$code" ] || die "Login code request failed: $out"
  out="$(curl -s -H 'Content-Type: application/json' -d "{\"phone\":\"$phone\",\"role\":\"RIDER\",\"otp\":\"$code\",\"name\":\"Smoke Test\"}" http://127.0.0.1:8080/api/v1/auth/verify)"
  token="$(printf '%s' "$out" | json_field token)"
  [ -n "$token" ] || die "Login failed: $out"
  auth="Authorization: Bearer $token"
  out="$(curl -s -H "$auth" -w ' HTTP%{http_code}' "http://127.0.0.1:8082/api/v1/pricing/quote?pickupLat=12.9755&pickupLon=77.6068&dropoffLat=12.9352&dropoffLon=77.6245&vehicleType=AUTO")"
  case "$out" in *'"currency":"INR"'*HTTP200) ;; *) die "Fare quote failed: $out" ;; esac
  out="$(curl -s -H "$auth" -w ' HTTP%{http_code}' "http://127.0.0.1:8081/api/v1/drivers/nearby?lat=12.9755&lon=77.6068&radiusKm=5&vehicleType=AUTO")"
  case "$out" in *HTTP200) ;; *) die "Driver search failed: $out" ;; esac
  out="$(curl -s -H "$auth" -w ' HTTP%{http_code}' "http://127.0.0.1:8080/api/v1/trips?riderId=rider-$phone&limit=1")"
  case "$out" in *HTTP200) ;; *) die "Trip service failed: $out" ;; esac
  out="$(curl -s -w ' HTTP%{http_code}' -H 'Content-Type: application/json' -d "{\"password\":\"$ADMIN_PASSWORD\"}" http://127.0.0.1:8080/api/v1/auth/admin)"
  case "$out" in *HTTP200) ;; *) die "Admin login failed: $out" ;; esac
  ok "Backend check passed (login, fares in ₹, drivers, trips; requests without a login are refused)"
  # Road routes come from an OSRM server on the internet (ROUTING_URL); without it maps fall back to straight lines.
  # A fresh end point each time, so the answer is not served from the route cache.
  out="$(curl -s -H "$auth" --max-time 8 "http://127.0.0.1:8082/api/v1/routes?fromLat=12.9755&fromLon=77.6068&toLat=12.93$(date +%S)&toLon=77.6245")"
  case "$out" in
    *'"source":"road"'*) ok "Road routing works (maps follow real streets${GOOGLE_MAPS_API_KEY:+, Google traffic-aware})" ;;
    *) warn "Road routing server not reachable (${ROUTING_URL:-https://router.project-osrm.org}): maps show straight
   estimated routes and fares use estimated distance. Check your internet connection, or set ROUTING_URL." ;;
  esac
  # Address search (any place in India) comes from a Photon geocoder on the internet (GEOCODER_URL).
  out="$(curl -s -H "$auth" --max-time 8 "http://127.0.0.1:8082/api/v1/places?q=pune&limit=1")"
  case "$out" in
    *'"source":"google"'*) ok "Address search works (Google Maps, any place in India)" ;;
    *'"source":"osm"'*) ok "Address search works (any place in India)" ;;
    *) warn "Place search server not reachable (${GEOCODER_URL:-https://photon.komoot.io}): search finds major
   cities only and map pins are named after the nearest city. Check your internet connection, or set GEOCODER_URL." ;;
  esac
}

doctor() {
  local f="$RUN/doctor.txt"
  {
    echo "== system";  uname -a; sw_vers 2>/dev/null || true
    echo "== tools";   for t in java mvn node npm redis-server curl lsof; do printf '%-13s %s\n' "$t" "$(command -v $t || echo '-')"; done
    ls -d "$TOOLS"/* 2>/dev/null
    echo "== ports"
    for p in 6379 9092 9093 9090 8080 8081 8082 8083 5173; do
      if port_open $p; then pid="$(pid_on_port $p)"; printf '%-5s in use  pid %-6s %s\n' "$p" "${pid:--}" "$(cmd_of "${pid:-0}")"
      else printf '%-5s free\n' "$p"; fi
    done
    echo "== health"
    for p in 8080 8081 8082 8083; do printf '%s  %s\n' "$p" "$(curl -s --max-time 3 "http://127.0.0.1:$p/actuator/health" | cut -c1-120)"; done
    echo "== errors in logs"
    for l in "$LOGS"/*.log "$LOGS"/kafka/server.log; do [ -f "$l" ] && show_errors "$l"; done
  } > "$f" 2>&1
  cat "$f"
  echo; ok "Saved to $f: paste it into the chat if you need help."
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

other_run() { # pid of a run.sh started earlier that is still running, if any
  local pid; pid="$(cat "$RUN/run.pid" 2>/dev/null || true)"
  [ -n "$pid" ] && [ "$pid" != "$$" ] && kill -0 "$pid" 2>/dev/null && cmd_full "$pid" | grep -q "run.sh" && echo "$pid"
  return 0
}

stop_other_run() {
  local pid pgid; pid="$(other_run)"
  [ -n "$pid" ] || return 0
  say "Stopping the ./run.sh running in another window (pid $pid)"
  pgid="$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')"
  if [ "$pgid" = "$pid" ]; then kill -TERM -- "-$pid" 2>/dev/null || true   # its whole terminal job
  else pkill -TERM -P "$pid" 2>/dev/null || true; kill -TERM "$pid" 2>/dev/null || true; fi
  for _ in $(seq 1 40); do kill -0 "$pid" 2>/dev/null || return 0; sleep 0.5; done
}

mkdir -p "$TOOLS" "$LOGS"
case "${1:-start}" in
  stop)   stop_other_run; stop_all; exit 0 ;;
  status) status; exit 0 ;;
  doctor) doctor; exit 0 ;;
  start)  ;;
  phone)  PHONE=1 ;;   # also serve on your Wi-Fi over HTTPS, so a phone can use its real GPS
  *) die "Usage: ./run.sh [start|phone|stop|status|doctor]" ;;
esac

if [ -n "$(other_run)" ]; then
  die "Safar is already running in another Terminal window (pid $(other_run)).
   Use that one, or stop it with Ctrl-C there (or run:  ./run.sh stop) and start again."
fi
echo $$ > "$RUN/run.pid"

command -v curl >/dev/null || die "curl is required"
load_env_local
secrets
# Demo mode: simulated drivers around Indian cities. Off by default: only registered partners appear.
if [ "${SIM:-}" = 1 ]; then export DEMO_DRIVERS=true; else export DEMO_DRIVERS="${DEMO_DRIVERS:-false}"; fi
google_maps
ensure_java; ensure_maven; ensure_node; ensure_redis; ensure_kafka
export PATH="$JAVA_HOME/bin:$PATH"
ok "Java $(java_major "$JAVA_HOME/bin/java"), Node $(node -v), Redis $("$REDIS_SERVER" --version | awk '{print $3}' | tr -d v=), $(basename "$KAFKA_DIR")"

check_docker_conflicts
start_redis
start_kafka
build
start_services
smoke_test
frontend_deps
pkill -f "sim/fleet.mjs" 2>/dev/null || true   # an old simulator would drive with stale code
free_port 5173 "vite" "the web server"

cleanup() {
  echo
  say "Shutting down (Redis and Kafka keep your data in $TOOLS)"
  stop_all
  rm -f "$RUN/run.pid"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cat <<EOF

  Safar is running. Open in your browser:
    Traveller app  http://localhost:5173/
    Driver app     http://localhost:5173/driver/
    Admin          http://localhost:5173/admin/   (password: $ADMIN_PASSWORD)
  Sign in with any Indian mobile number; the login code is shown on screen (no SMS gateway yet).
  Drivers: only registered partners. Sign up at /driver/ and go on duty to receive rides.
  Logs: $LOGS   ·   Press Ctrl-C to stop everything.

EOF
if [ "${PHONE:-}" = 1 ]; then
  ip="$( (ipconfig getifaddr en0 || ipconfig getifaddr en1 || hostname -I | awk '{print $1}') 2>/dev/null | head -1)"
  cat <<EOF
  Phone mode (live GPS). On a phone on the same Wi-Fi, open:
    Driver app     https://${ip:-<this-computer's-IP>}:5173/driver/
    Traveller app  https://${ip:-<this-computer's-IP>}:5173/
  The certificate is self-signed: tap "Advanced" -> "Proceed" (Chrome) or "Show Details" -> "visit this website"
  (Safari), then allow location access. On this computer use https://localhost:5173 (also self-signed).

EOF
  export PHONE=1
  cd "$ROOT/frontend"
  if [ "${SIM:-}" = 1 ]; then npm run dev:phone; else npx vite; fi
  exit $?
fi
cd "$ROOT/frontend"
if [ "${SIM:-}" = 1 ]; then npm run dev; else npm run dev:web; fi
