# Stand-ins for the commands the Grafana plugin's functions run, for its tests: ddev (and what it runs in the app's
# container: curl to the app, true, and Grafana's own command line), docker and podman (the short-lived container the
# database is copied and checked in: grafana-db.py, run here on the project's data/), sleep and the core's helpers, each
# call written to $LOG. Nothing here reaches a container or the network, and nothing waits.
#   FAIL     down | signin | testdata | cli | copy | check | start | stop: that step fails (down: the app's container
#            does not answer)
#   STOPPED  yes: the app is not running until a `ddev start`

trim_project_name() { :; }
drop_database() { echo "drop_database" >> "${LOG}" ; }
ddev_up() { ddev "$@" ; }
sleep() { :; }
# The core's database hook (webship/workspace#937, core 1.0.42): its presence is what the builder asks for.
export_project_db() { echo "export_project_db $*" >> "${LOG}" ; }

# The app's state, kept beside the log.
app_state() { cat "${LOG%/*}/app-state" 2> /dev/null || { [ "${STOPPED:-}" = yes ] && echo stopped || echo running ; } ; }

ddev() {
  local all="$*" ;
  echo "ddev ${all}" >> "${LOG}" ;
  case "${all}" in
    "start -y"*) [ "${FAIL:-}" = start ] && return 1 ; echo running > "${LOG%/*}/app-state" ; return 0 ;;
    "stop"*) [ "${FAIL:-}" = stop ] && return 1 ; echo stopped > "${LOG%/*}/app-state" ; return 0 ;;
    "exec "*)
      { [ "${FAIL:-}" = down ] || [ "$(app_state)" = stopped ] ; } && return 1 ;
      case "${all}" in
        *" curl -s http://127.0.0.1:3000/api/health") printf '{"database": "ok", "version": "13.3.2"}' ;;
        *"curl -s -K - -o /dev/null -w %{http_code} http://127.0.0.1:3000"*)
          local config path ; config="$(cat)" ; path="${all##*:3000}" ;
          echo "curl config ${config} for ${path}" >> "${LOG}" ;
          case "${path}" in
            /api/user) [ "${FAIL:-}" = signin ] && printf '401' || printf '200' ;;
            /api/datasources/uid/testdata) [ "${FAIL:-}" = testdata ] && printf '404' || printf '200' ;;
            *) printf '404' ;;
          esac ;;
        *" grafana cli "*)
          echo "cli input $(cat)" >> "${LOG}" ;
          [ "${FAIL:-}" = cli ] && { echo "Error: ✗ could not reset the password" >&2 ; return 1 ; } ;
          echo "Admin password changed successfully ✔" ;;
        *" true") ;;
      esac ;;
  esac
  return 0 ;
}

# The machine's container tool: `run … python3 -I /grafana-db.py <what> <args>` copies and checks a database of the
# project's data/ (the test's /data is the project's data/ folder, the current folder's); `rm -f <name>` is noted.
container_tool() {
  local tool="$1" ; shift ;
  echo "${tool} $*" >> "${LOG}" ;
  [ "$1" = run ] || return 0 ;
  local args="$*" rest what a b release ;
  rest="${args#*/grafana-db.py }" ;
  read -r what a b release <<< "${rest}" ;
  a="data/${a#/data/}" ;
  case "${what}" in
    copy)
      [ "${FAIL:-}" = copy ] && { echo "database is locked" >&2 ; return 1 ; } ;
      cp "${a}" "data/${b#/data/}" && echo "a database of Grafana ${release}: 1 dashboard, 1 data source, 0 alert rules, 1 account" ;;
    check)
      [ "${FAIL:-}" = check ] && { echo "It is a copy of Grafana 13.3.2, newer than this app's ${b}: an app takes a copy of its own release or an older one." >&2 ; return 1 ; } ;
      echo "a database of Grafana 12.4.16: 3 dashboards, 2 data sources, 1 alert rule, 1 account" ;;
  esac
}
docker() { container_tool docker "$@" ; }
podman() { container_tool podman "$@" ; }
