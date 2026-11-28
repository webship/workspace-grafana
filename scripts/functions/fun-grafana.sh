#!/usr/bin/env bash

# Grafana for the Webship Workspace: run Grafana, the open-source observability platform, from its official image
# pinned by digest in a container of its own, its data in the project's data/ folder and its provisioning in the
# project's provisioning/ folder; give its admin the workspace's password; copy and put back its database through the
# core's database hook; and wire the Grafana step pack into the testing setup of that app.
#
# Placed by `plugins.sh --install grafana` in core/scripts/plugins/grafana/functions/, where bootstrap sources it after
# the core's own functions. Everything runs in containers, never on the host: what the builder asks of the app (its
# admin's password, its checks) runs in the app's own container. Grafana's image has no SQLite tool, so its database is
# copied and checked in a short-lived container of Python's official image, pinned by digest (grafana-db.py, beside this
# folder), on the machine's container tool, without a network, removed after each run.
#
# The data is the project's: <project>/data is the app's data folder (/var/lib/grafana in Grafana's own docs;
# /var/www/html/data in its container, on every runtime): its SQLite database (grafana.db), its search index, and the
# plugins it installs. <project>/provisioning is its provisioning folder (/etc/grafana/provisioning in its docs): the
# TestData data source, as the plugin's settings say, and whatever the project adds there (data sources, dashboards and
# alert rules as files). The row's Backup, which archives the project's folder, holds both; the archive's grafana.db is
# the live file, as it was mid-write. So the plugin declares the core's database hook (webship/workspace#937, core
# 1.0.42): grafana_export_db writes a consistent copy beside the archive (VACUUM INTO while the app runs, checked and
# gzipped), and grafana_import_db puts one back with the app stopped, after checking it; a Restore from the backups list
# takes that copy over the archive's grafana.db.
#
# The runtimes:
#   - DDEV (the default): a generic project whose web container keeps the mail catcher; the app is a service of the
#     project (.ddev/docker-compose.grafana.yaml), which a crash brings back (restart: on-failure), and the router
#     sends the project's address to it.
#   - Docker Compose, Podman and Kubernetes (--runtime docker, podman, kubernetes): the core's runtime layer
#     (webship/workspace#694, #841): the app's image as the stack (rt_stack image), its own start (/run.sh) as the web
#     container's server (rt_serve), run as the host user.
# Lando and Docksal are not proven for it yet: asked for one, the builder says so and changes nothing.
#
# The names the core's tools look for:
#   set_grafana_users          the admin                                     (cmd-tools-add-users.sh <project> grafana)
#   add_grafana_users          give it the workspace's password              (the same tool, and --add-users)
#   cancel_grafana_users       says that the admin stays                     (cmd-tools-cancel-users.sh <project> grafana)
#   testing_configure_grafana  the step pack in the testing stack            (cmd-tools-testing.sh <project>)
#   grafana_is_project, grafana_export_db, grafana_import_db, grafana_db_extension
#                              the database hook                             (the row's Backup and Restore)

# The step pack an app is tested with, the release line it is required at, and the webship-js it needs.
readonly GRAFANA_STEPS_PACKAGE='@webship-js/grafana-steps';
readonly GRAFANA_STEPS_VERSION='^2.0.1';
readonly GRAFANA_WEBSHIP_JS_VERSION='^2.0.20';

# The releases the builder runs, each from its official image, pinned by digest, by its whole name (Podman resolves no
# short name without a terminal to ask at): the latest, the default, and the last of the line before it.
readonly GRAFANA_RELEASE='13.3.2';
readonly GRAFANA_RELEASES='13.3.2 12.4.16';
readonly GRAFANA_IMAGE_13_3_2='docker.io/grafana/grafana@sha256:81556409ba48b2b922e0adb69a2511337d8ba7578f11962eefa6149a2d815101';
readonly GRAFANA_IMAGE_12_4_16='docker.io/grafana/grafana@sha256:982fa6bf18cc38280a30bf08c3b673486067d4805b25a9d4756688a689a993c7';

# The image the database is copied and checked with: Python's official image, 3.15 on Alpine (its sqlite3 module),
# pinned by digest.
readonly GRAFANA_SQLITE_IMAGE='docker.io/library/python@sha256:0f9552bb28711333da16915ec146f5e6bb44a7fdac9ced15dc17c2e0206346dd';

# The port the app listens on in its container, the project's folders of its data and its provisioning, the builder's
# own folder, and where a container of the app has the project, on every runtime.
readonly GRAFANA_PORT='3000';
readonly GRAFANA_DATA='data';
readonly GRAFANA_PROVISIONING='provisioning';
readonly GRAFANA_OWN='.webship-grafana';
readonly GRAFANA_IN='/var/www/html';

# The extension of the plugin's own dumps: the app's SQLite database, gzipped.
readonly GRAFANA_DB_EXTENSION='.db.gz';

# The runtimes an app is built on.
readonly GRAFANA_RUNTIMES='ddev docker podman kubernetes';

# The admin, the account a scenario signs in as: Grafana makes it at its first start (admin, with its own default
# password, which the builder replaces with the workspace's). Accounts are configuration, made once on the app; a test
# suite never creates or deletes one.
function set_grafana_users() {
  users=(admin);
  user_admin_name='admin' ; user_admin_mail='' ; user_admin_password='dD.123123ddd' ; user_admin_role='Admin' ;
  user_admin_full_name='Webship admin' ;
}

# The image of a release, pinned by digest; nothing for a release the builder does not run.
function grafana_image() {
  case "${1:-}" in
    13.3.2) echo "${GRAFANA_IMAGE_13_3_2}" ;;
    12.4.16) echo "${GRAFANA_IMAGE_12_4_16}" ;;
    *) return 1 ;;
  esac
}

# The release of the app in this folder, as the builder wrote it.
function grafana_release() {
  local release ;
  release="$(cat "${1:-.}/${GRAFANA_OWN}/release" 2> /dev/null)" ;
  echo "${release:-${GRAFANA_RELEASE}}" ;
}

# The plugin's own settings (core/config/plugin.grafana.settings.yml): whether an app it makes has the TestData data
# source ("on" by default), Grafana's analytics and update checks ("off" by default), and its preinstalled plugins'
# downloads ("off" by default).
function grafana_setting() {
  local key="$1" default="$2" file="${WORKSPACE_CONFIG:-}/plugin.grafana.settings.yml" value="" ;
  [ -f "${file}" ] && value="$(sed -n "s/^[[:space:]]*${key}:[[:space:]]*[\"']\{0,1\}\([A-Za-z]*\)[\"']\{0,1\}[[:space:]]*\(#.*\)\{0,1\}$/\1/p" "${file}" | head -1)" ;
  echo "${value:-${default}}" ;
}

# "true" or "false" for Grafana's own settings, from a setting of the plugin's: on is true.
function grafana_flag() {
  if [ "$(grafana_setting "$1" "$2")" = on ] ; then echo true ; else echo false ; fi
}

# The runtime of the project in this folder, or of a new build (--runtime, else the workspace's setting, else DDEV).
function grafana_runtime() {
  if declare -f runtime_of > /dev/null ; then runtime_of ; else echo 'ddev' ; fi
}

# The address of the app in this folder, as its runtime gives it. Asked after `ddev config`.
function grafana_url() {
  if declare -f rt_url > /dev/null ; then rt_url ; else echo "https://${PROJECT_NAME}.ddev.site" ; fi
}

# Is this folder a project of the Grafana builder? On DDEV it leaves .ddev/config.grafana.yaml in it; on another
# runtime it claims the project (`platform: grafana` in the x-webship block).
function grafana_is_project() {
  local project_path="$1";
  [ -f "${project_path}/.ddev/config.grafana.yaml" ] && return 0 ;
  declare -f rt_is_platform > /dev/null && rt_is_platform "${project_path}" grafana ;
}

# The service the app runs in: on DDEV its own, on another runtime the web container.
function grafana_service() {
  if [ "$(grafana_runtime)" = 'ddev' ] ; then echo 'grafana' ; else echo 'web' ; fi
}

# A command in the app's container, from the project's folder there, its input passed on (DDEV's raw exec does not
# pass an input on, so the command's words go through the container's shell: they hold nothing it would change).
function grafana_exec() {
  ddev exec -s "$(grafana_service)" -d "${GRAFANA_IN}" "$@" ;
}

# Grafana's own command line in the app's container, on the project's data (the web container of another runtime has
# the image's own paths in its environment, so they are given here on every runtime).
function grafana_cli() {
  local -a paths=("GF_PATHS_DATA=${GRAFANA_IN}/${GRAFANA_DATA}" "GF_PATHS_PLUGINS=${GRAFANA_IN}/${GRAFANA_DATA}/plugins" "GF_PATHS_PROVISIONING=${GRAFANA_IN}/${GRAFANA_PROVISIONING}") ;
  grafana_exec env "${paths[@]}" grafana cli --homepath /usr/share/grafana --config /etc/grafana/grafana.ini "$@" ;
}

# One of the app's addresses, asked in its container as the admin, its password on curl's input (never on a command
# line, never printed): the status code it answers with.
function grafana_ask() {
  local path="$1" password ;
  set_grafana_users ;
  password="${user_admin_password//\\/\\\\}" ; password="${password//\"/\\\"}" ;
  printf 'user = "%s:%s"\n' "${user_admin_name}" "${password}" \
    | grafana_exec curl -s -K - -o /dev/null -w '%{http_code}' "http://127.0.0.1:${GRAFANA_PORT}${path}" 2> /dev/null \
    | tr -d '\r' | grep -o '[0-9][0-9][0-9]' | tail -1 ;
}

# Wait until the app answers that its database is ok, asked in its container.
function grafana_wait() {
  local attempt body ;
  for attempt in $(seq 1 150) ; do
    body="$(grafana_exec curl -s "http://127.0.0.1:${GRAFANA_PORT}/api/health" < /dev/null 2> /dev/null | tr -d '\r')" ;
    [[ "${body}" == *'"database"'*'"ok"'* ]] && return 0 ;
    sleep 2 ;
  done
  echo "The app does not answer at http://127.0.0.1:${GRAFANA_PORT}/api/health in its container." ;
  return 1 ;
}

# Is the app of the project in this folder running? Its container answers.
function grafana_running() {
  grafana_exec true < /dev/null > /dev/null 2>&1 ;
}

# The builder's own folder in the project (only you can read it): the release it runs, and the script the database is
# copied and checked with. And the app's own folders: data/, and provisioning/ with Grafana's folders in it and, as the
# settings say, the TestData data source (the default one: the step pack's scenarios read it).
function grafana_write_own() {
  local project_path="$1" release="$2" from="${WORKSPACE_SCRIPTS}/plugins/grafana" folder ;
  mkdir -p -m 700 "${project_path}/${GRAFANA_OWN}" || return 1 ;
  echo "${release}" > "${project_path}/${GRAFANA_OWN}/release" || return 1 ;
  if [ ! -f "${from}/grafana-db.py" ] ; then
    echo "grafana-db.py is not in ${from}: install the plugin (plugins.sh --install grafana)." ;
    return 1 ;
  fi
  cp "${from}/grafana-db.py" "${project_path}/${GRAFANA_OWN}/grafana-db.py" || return 1 ;
  mkdir -p "${project_path}/${GRAFANA_DATA}" || return 1 ;
  for folder in access-control alerting dashboards datasources notifiers plugins ; do
    mkdir -p "${project_path}/${GRAFANA_PROVISIONING}/${folder}" || return 1 ;
  done
  if [ "$(grafana_setting testdata on)" = on ] ; then
    cat > "${project_path}/${GRAFANA_PROVISIONING}/datasources/testdata.yaml" <<'YAMLEOF' || return 1
# The TestData data source, the default one: Grafana's own data source of made-up data (random walks, CSV values,
# logs, traces), which needs nothing outside the app. The Grafana step pack's scenarios read it. Written by the
# Grafana builder of the Webship Workspace (testdata: "on" in the plugin's settings); editable in the app's pages.
apiVersion: 1
datasources:
  - name: TestData
    type: grafana-testdata-datasource
    uid: testdata
    access: proxy
    isDefault: true
    editable: true
YAMLEOF
  fi
}

# What DDEV is told: the app's service (the plugin's docker-compose.grafana.yaml), its image and its settings in .env,
# and the mark that makes it a project of this builder.
function grafana_write_ddev_config() {
  local project_path="$1" image="$2" release="$3" address="$4" from="${WORKSPACE_SCRIPTS}/plugins/grafana" ;
  if [ ! -f "${from}/docker-compose.grafana.yaml" ] ; then
    echo "docker-compose.grafana.yaml is not in ${from}: install the plugin (plugins.sh --install grafana)." ;
    return 1 ;
  fi
  mkdir -p "${project_path}/.ddev" || return 1 ;
  cp "${from}/docker-compose.grafana.yaml" "${project_path}/.ddev/docker-compose.grafana.yaml" || return 1 ;
  {
    printf 'GRAFANA_IMAGE=%s\n' "${image}" ;
    printf 'GRAFANA_ROOT_URL=%s\n' "${address}" ;
    printf 'GRAFANA_ANALYTICS=%s\n' "$(grafana_flag analytics off)" ;
    if [ "$(grafana_setting preinstall off)" = on ] ; then printf 'GRAFANA_PREINSTALL_DISABLED=false\n' ; else printf 'GRAFANA_PREINSTALL_DISABLED=true\n' ; fi
  } > "${project_path}/.ddev/.env" || return 1 ;
  cat > "${project_path}/.ddev/config.grafana.yaml" <<YAMLEOF
# A Grafana app in this project (Grafana ${release}): its service (docker-compose.grafana.yaml), its image and its
# settings in .env, its data in ../${GRAFANA_DATA}/ and its provisioning in ../${GRAFANA_PROVISIONING}/. Written by the
# Grafana builder of the workspace; build again rather than editing by hand.
YAMLEOF
}

# The command the web container runs on another runtime: the image's own start (/run.sh), on the project's folders,
# with the plugin's settings.
function grafana_serve_line() {
  local address="$1" preinstall_disabled=true ;
  [ "$(grafana_setting preinstall off)" = on ] && preinstall_disabled=false ;
  echo "export TZ=Etc/UTC GF_PATHS_DATA=${GRAFANA_IN}/${GRAFANA_DATA} GF_PATHS_PLUGINS=${GRAFANA_IN}/${GRAFANA_DATA}/plugins GF_PATHS_PROVISIONING=${GRAFANA_IN}/${GRAFANA_PROVISIONING} GF_SERVER_ROOT_URL=${address} GF_ANALYTICS_REPORTING_ENABLED=$(grafana_flag analytics off) GF_ANALYTICS_CHECK_FOR_UPDATES=$(grafana_flag analytics off) GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=$(grafana_flag analytics off) GF_NEWS_NEWS_FEED_ENABLED=$(grafana_flag analytics off) GF_PLUGINS_PREINSTALL_DISABLED=${preinstall_disabled} && exec /run.sh" ;
}

# On another runtime than DDEV: the plugin's claim, the app's image as the stack, and the app's own start as the web
# container's server.
function grafana_runtime_config() {
  local image="$1" address="$2" ;
  rt_claim grafana || return 1 ;
  rt_stack image "${image}" || return 1 ;
  # The image's entrypoint is its start (/run.sh), which would take the runtime's start as Grafana's arguments: the
  # runtime's start runs as it is, and serve.sh runs /run.sh as the host user.
  printf '%s\n' "# Grafana's image starts with its entrypoint (/run.sh), which would take the runtime's start as its own arguments." \
    'ENTRYPOINT []' \
    | rt_web_build grafana || return 1 ;
  rt_serve "${GRAFANA_PORT}" "$(grafana_serve_line "${address}")" ;
}

# Into the project of this builder named PROJECT_NAME, from its folder.
function grafana_enter_project() {
  local project_path="${WORKSPACE_ROOT}/${doc_name}/${PROJECT_NAME}" ;
  if ! grafana_is_project "${project_path}" ; then
    echo "${doc_name}/${PROJECT_NAME} is not a project of the Grafana builder." ;
    return 1 ;
  fi
  cd "${project_path}" || return 1 ;
}

# Give the admin the workspace's password (never printed), through Grafana's own command line, on its input; then
# check the app: it answers, the admin signs in with it, and with the setting on the TestData data source is there.
function add_grafana_users() {
  grafana_enter_project || return 1 ;
  local status=0 code ;
  set_grafana_users ;
  echo " ---------------------------------------------------------------- ";
  echo "      User name: ${user_admin_name} (Grafana's own admin)";
  echo "      User role: ${user_admin_role} (the server's admin, made by Grafana at its first start)";
  echo "  User password: the workspace's (set_grafana_users), not printed";
  echo " ================================================================= ";
  if ! grafana_wait > /dev/null ; then
    echo "The app of ${PROJECT_NAME} does not answer: start it first (Start in its row, or ddev start)." ;
    status=1 ;
  elif ! printf '%s' "${user_admin_password}" | grafana_cli admin reset-admin-password --password-from-stdin > /dev/null 2>&1 ; then
    echo "Grafana's command line did not take the admin's password." ;
    status=1 ;
  else
    code="$(grafana_ask /api/user)" ;
    if [ "${code}" != 200 ] ; then
      echo "The admin does not sign in with the workspace's password (the app answered ${code:-nothing})." ;
      status=1 ;
    else
      echo "  The admin signs in with the workspace's password." ;
    fi
    if [ "$(grafana_setting testdata on)" = on ] ; then
      code="$(grafana_ask /api/datasources/uid/testdata)" ;
      if [ "${code}" = 200 ] ; then echo "  The TestData data source is there, the default one." ; else echo "  The TestData data source is not there (the app answered ${code:-nothing})." ; status=1 ; fi
    fi
  fi
  cd ${WORKSPACE_ROOT}/${doc_name};
  return ${status} ;
}

# Grafana's admin can be neither removed nor kept from signing in by this tool: there is nothing to cancel.
function cancel_grafana_users() {
  grafana_enter_project || return 1 ;
  set_grafana_users ;
  echo "  ${user_admin_name}: the admin of a Grafana app is the one Grafana makes at its first start; it stays. Nothing was changed." ;
  cd ${WORKSPACE_ROOT}/${doc_name};
  return 0 ;
}

# Build an app from nothing: the project and its container, its folders, and with --install the app served (its first
# start makes its database and its admin), with --add-users the admin given the workspace's password.
function grafana_build() {
  trim_project_name ;
  local base_url runtime release image ;
  runtime="$(grafana_runtime)" ;
  release="${RELEASE:-${GRAFANA_RELEASE}}" ;
  if ! image="$(grafana_image "${release}")" ; then
    echo "Grafana ${release} is not a release this builder runs: --release ${GRAFANA_RELEASES// / or }. Nothing was changed." ;
    exit 1 ;
  fi
  if [ "${RUNTIME:-_none_}" != '_none_' ] && [ "${RUNTIME}" != "${runtime}" ] ; then
    echo "--runtime ${RUNTIME} needs a Webship Workspace with the container runtimes (webship/workspace#694): update the workspace, or build on DDEV." ;
    exit 1 ;
  fi
  case " ${GRAFANA_RUNTIMES} " in
    *" ${runtime} "*) ;;
    *) echo "A Grafana app builds on DDEV, Docker Compose, Podman and Kubernetes for now (--runtime ddev, docker, podman or kubernetes), not on ${runtime}: that runtime is not proven for it yet. Nothing was changed." ; exit 1 ;;
  esac
  if ! declare -F export_project_db > /dev/null ; then
    echo "A Grafana app keeps its database in its own data folder, which the row's Backup and Restore reach through the core's database hook: it needs Webship Workspace 1.0.42 or newer (webship/workspace#937). Update the workspace. Nothing was changed." ;
    exit 1 ;
  fi
  if [ "${runtime}" != 'ddev' ] && ! declare -f rt_serve > /dev/null ; then
    echo "Grafana on ${runtime} needs a Webship Workspace whose runtimes take an application's own image (webship/workspace#841): update the workspace, or build on DDEV." ;
    exit 1 ;
  fi
  if [ ${#PROJECT_NAME} -gt 40 ] || ! [[ "${PROJECT_NAME}" =~ ^[a-z0-9][a-z0-9-]*$ ]] ; then
    echo "The project name ${PROJECT_NAME} must be small letters, digits and dashes (its address and its containers take it). Nothing was changed." ;
    exit 1 ;
  fi
  local project_path="${WORKSPACE_ROOT}/${doc_name}/${PROJECT_NAME}" ;
  cd ${WORKSPACE_ROOT}/${doc_name} || exit 1 ;

  # A project of the same name goes first, with its containers and its data.
  drop_database ;
  rm -rf "${PROJECT_NAME:?}" ;
  mkdir -p "${PROJECT_NAME}/${GRAFANA_DATA}" ;
  cd "${project_path}" || exit 1 ;

  # A generic project without DDEV's database: the app's database is its own, in data/.
  ddev config --project-type=generic --webserver-type=generic --docroot="" --project-name=${PROJECT_NAME} \
    --omit-containers=db --auto < /dev/null || exit 1 ;
  # The address is the runtime's to say, once the project is configured.
  base_url="$(grafana_url)" ;
  grafana_write_own "${project_path}" "${release}" || exit 1 ;
  if [ "${runtime}" == 'ddev' ] ; then
    grafana_write_ddev_config "${project_path}" "${image}" "${release}" "${base_url}" || exit 1 ;
  else
    grafana_runtime_config "${image}" "${base_url}" || { echo "The app's stack could not be written through the runtime layer." ; exit 1 ; } ;
  fi

  if [ "${INSTALL}" == 'yes' ] || [ "${ADD_USERS}" == 'yes' ] ; then
    echo "Starting the app: Grafana ${release}${runtime:+ on ${runtime}}, its data in ${GRAFANA_DATA}/ (TestData $(grafana_setting testdata on), analytics $(grafana_setting analytics off), preinstalled plugins $(grafana_setting preinstall off))." ;
    ddev_up start -y < /dev/null || exit 1 ;
    grafana_wait || exit 1 ;
    if [ "${ADD_USERS}" == 'yes' ] ; then
      add_grafana_users || exit 1 ;
    else
      echo "  Its admin is \"admin\" with Grafana's own first password, which Grafana asks to change at the first sign-in;" ;
      echo "  or give it the workspace's with: bash cmd-tools-add-users.sh ${PROJECT_NAME} grafana" ;
    fi
    echo "${doc_name} ${PROJECT_NAME} is served: Grafana ${release}, its data in ${GRAFANA_DATA}/." ;
    echo "Go to ${base_url}" ;
  else
    echo "${doc_name} ${PROJECT_NAME} is ready: Grafana ${release}, its data to be in ${GRAFANA_DATA}/." ;
    if [ "${runtime}" = 'ddev' ] ; then
      echo "Serve it with: cd ${PROJECT_NAME} && ddev start   (or build with --install)" ;
    else
      echo "Serve it with Start in its row of the dashboard (or build with --install)" ;
    fi
  fi

  if [ "${LAUNCH}" == 'yes' ] ; then
    ddev launch ;
  fi

  cd ${WORKSPACE_ROOT}/${doc_name};
}

# ---------------------------------------------------------------------------------------------------------------------
# The database hook (webship/workspace#937): the row's Backup and Restore ask these first, on every runtime.
# ---------------------------------------------------------------------------------------------------------------------

# The extension of the plugin's own dumps.
function grafana_db_extension() {
  echo "${GRAFANA_DB_EXTENSION}" ;
}

# The machine's container tool the database is copied with: Podman for an app on Podman, Docker otherwise (DDEV,
# Docker Compose, a Kubernetes cluster in containers).
function grafana_container_tool() {
  if [ "$(grafana_runtime)" = podman ] ; then echo podman ; else echo docker ; fi
}

# grafana-db.py in a short-lived container of Python's official image (pinned by digest): the project's data/ at /data,
# as the project's user, without a network; removed after the run (--rm, and by its name once more, should the run be
# cut). Run in the project's folder.
function grafana_db_py() {
  local tool name status script="${GRAFANA_OWN}/grafana-db.py" from="${WORKSPACE_SCRIPTS}/plugins/grafana/grafana-db.py" ;
  local -a as_user ;
  tool="$(grafana_container_tool)" ;
  if [ -f "${from}" ] ; then
    mkdir -p -m 700 "${GRAFANA_OWN}" && cp "${from}" "${script}" || return 1 ;
  fi
  if [ ! -f "${script}" ] ; then
    echo "grafana-db.py is not in ${from%/*}: install the plugin (plugins.sh --install grafana)." >&2 ;
    return 1 ;
  fi
  # Rootless Podman maps a container's users to others of the machine: keep-id makes the project's user the same in it.
  as_user=(--user "$(id -u):$(id -g)") ;
  [ "${tool}" = podman ] && as_user=(--userns=keep-id "${as_user[@]}") ;
  name="webship-grafana-db-$(basename "$(pwd)")-$$" ;
  "${tool}" run --rm --name "${name}" --network none "${as_user[@]}" \
    -v "$(pwd)/${GRAFANA_DATA}:/data" -v "$(pwd)/${script}:/grafana-db.py:ro" \
    "${GRAFANA_SQLITE_IMAGE}" python3 -I /grafana-db.py "$@" ;
  status=$? ;
  "${tool}" rm -f "${name}" > /dev/null 2>&1 ;
  return ${status} ;
}

# Write the app's database to <file>: a consistent copy taken while the app runs (VACUUM INTO, which reads the database
# in one transaction; Grafana's SQLite is in rollback-journal mode, so a write of the app waits the moment the copy
# reads), marked with the app's release (Grafana's database does not say which Grafana wrote it), checked
# (integrity_check, Grafana's tables) and gzipped. A name ending in .sql.gz (the safety dump before a
# remove or a clone asks for one) gets the same copy: the database is SQLite's own file, and grafana_import_db reads it
# under any name. The rest of data/ (the plugins it installed, its search index) is not in it: the row's Backup
# archives the folder.
function grafana_export_db() {
  local file="$1" project copy verdict status=0 ;
  project="$(basename "$(pwd)")" ;
  if [ -z "${file}" ] ; then
    echo "grafana_export_db: where to write the copy (a file)." >&2 ;
    return 1 ;
  fi
  if [ ! -f "${GRAFANA_DATA}/grafana.db" ] ; then
    echo "${project} has no database yet (${GRAFANA_DATA}/grafana.db): build it with --install, or start it once." >&2 ;
    return 1 ;
  fi
  copy="${GRAFANA_DATA}/.webship-copy-$$.db" ;
  rm -f "${copy}" ;
  if verdict="$(grafana_db_py copy /data/grafana.db "/data/${copy##*/}" "$(grafana_release)" < /dev/null 2>&1)" \
     && [ -s "${copy}" ] && [ "$(head -c 15 "${copy}")" = 'SQLite format 3' ] ; then
    gzip -c "${copy}" > "${file}" && gzip -t "${file}" || status=1 ;
  else
    echo "${verdict}" | tr -d '\r' | tail -2 >&2 ;
    status=1 ;
  fi
  rm -f "${copy}" ;
  if [ "${status}" -ne 0 ] ; then
    echo "The database of ${project} could not be copied to ${file##*/}." >&2 ;
    rm -f "${file}" ;
    return 1 ;
  fi
  echo "The database of ${project} (Grafana $(grafana_release), grafana.db) is in ${file}: a copy taken while it ran (VACUUM INTO), gzipped; $(echo "${verdict}" | tr -d '\r' | tail -1)." ;
}

# Put <file> back as the app's database, in this order:
#   1. checked first: gzipped (gzip's own check reads it to its end), SQLite's (its header), then by grafana-db.py:
#      whole (integrity_check), Grafana's (its tables), and not a copy of a newer Grafana than the app (by the release
#      the plugin's copy carries; Grafana migrates an older one as it starts). A file that is not leaves all as it was;
#   2. the app is stopped, so nothing has its database open, and the old database (grafana.db, with a journal left by a
#      cut write) and the search index built from it (unified-search/) are kept aside;
#   3. the copy takes grafana.db's place, and the app starts on it (and builds its search index again);
#   4. once the app answers that its database is ok, the old files go, and an app that was stopped is stopped again;
#      when it does not, they are put back and the app starts on them again.
# The rest of data/ (the plugins it installed) stays as it is.
function grafana_import_db() {
  local file="$1" project release candidate before verdict was_running='' f ;
  local -a kept=(grafana.db grafana.db-journal unified-search) ;
  project="$(basename "$(pwd)")" ;
  release="$(grafana_release)" ;
  if ! gzip -t "${file}" 2> /dev/null || [ "$(gunzip -c "${file}" 2> /dev/null | head -c 15)" != 'SQLite format 3' ] ; then
    echo "${file##*/} is not a copy of a Grafana database (a gzipped SQLite database, as the plugin's Backup writes it). Nothing was changed." >&2 ;
    return 1 ;
  fi
  mkdir -p "${GRAFANA_DATA}" || return 1 ;
  candidate="${GRAFANA_DATA}/.webship-restore-$$.db" ;
  if ! gunzip -c "${file}" > "${candidate}" ; then
    rm -f "${candidate}" ;
    echo "${file##*/} could not be read. Nothing was changed." >&2 ;
    return 1 ;
  fi
  if ! verdict="$(grafana_db_py check "/data/${candidate##*/}" "${release}" < /dev/null 2>&1)" ; then
    rm -f "${candidate}" ;
    echo "${verdict}" | tr -d '\r' | tail -2 >&2 ;
    echo "${file##*/} cannot be put back into ${project} (Grafana ${release}). Nothing was changed." >&2 ;
    return 1 ;
  fi
  verdict="$(echo "${verdict}" | tr -d '\r' | tail -1)" ;
  echo "This replaces the database of ${project} (Grafana ${release}, grafana.db) with ${file##*/}, ${verdict}; the rest of ${GRAFANA_DATA}/ stays as it is." ;
  grafana_running && was_running=yes ;
  if [ -n "${was_running}" ] && ! ddev stop < /dev/null > /dev/null 2>&1 ; then
    rm -f "${candidate}" ;
    echo "The app of ${project} could not be stopped. Nothing was changed." >&2 ;
    return 1 ;
  fi
  before="${GRAFANA_DATA}/.webship-before-restore" ;
  rm -rf "${before:?}" && mkdir -p "${before}" || { rm -f "${candidate}" ; return 1 ; } ;
  for f in "${kept[@]}" ; do
    [ -e "${GRAFANA_DATA}/${f}" ] && mv "${GRAFANA_DATA}/${f}" "${before}/${f}" ;
  done
  mv "${candidate}" "${GRAFANA_DATA}/grafana.db" || return 1 ;
  if ddev start -y < /dev/null > /dev/null 2>&1 && grafana_wait > /dev/null ; then
    rm -rf "${before:?}" ;
    [ -n "${was_running}" ] || ddev stop < /dev/null > /dev/null 2>&1 ;
    echo "The database of ${project} is now ${file##*/}." ;
    return 0 ;
  fi
  # The app did not answer on the copy: the old files back, as they were, and the app on them again.
  ddev stop < /dev/null > /dev/null 2>&1 ;
  for f in "${kept[@]}" ; do
    rm -rf "${GRAFANA_DATA:?}/${f:?}" ;
    [ -e "${before}/${f}" ] && mv "${before}/${f}" "${GRAFANA_DATA}/${f}" ;
  done
  rmdir "${before}" 2> /dev/null ;
  if [ -n "${was_running}" ] ; then ddev start -y < /dev/null > /dev/null 2>&1 && grafana_wait > /dev/null ; fi
  echo "The app did not start on ${file##*/}: the database of ${project} is as it was." >&2 ;
  return 1 ;
}

# ---------------------------------------------------------------------------------------------------------------------
# The step pack in the testing stack
# ---------------------------------------------------------------------------------------------------------------------

# The step pack in the testing stack of an app of this builder. The core's testing_configure calls this in the project
# folder once webship-js is scaffolded and before the dependencies are installed; for a project that is not an app of
# this builder it changes nothing.
#
# It adds the pack to package.json, with the webship-js it needs; lists its step definitions in cucumber.js after
# webship-js's own; gives the suite the app's address where the scaffold has its placeholder; adds the account the
# scenarios name (worldParameters.users: admin, its password from the environment, the workspace's by default); leaves
# out the browser's errors for the requests Grafana makes and expects to fail (javascript.ignore, when the scaffold's
# is empty); and writes a first feature when the project has none. Every part is skipped when it is already done, so a
# second run adds what the first missed and never resets a suite.
function testing_configure_grafana() {
  local project_path="$1";
  grafana_is_project "${project_path}" || return 0 ;
  if [ ! -f "${project_path}/cucumber.js" ] || [ ! -f "${project_path}/package.json" ] ; then
    echo "  Grafana: cucumber.js is not here yet — run the testing setup again once webship-js is scaffolded." ;
    return 1 ;
  fi
  local address ;
  address="$(cd "${project_path}" && PROJECT_NAME="${PROJECT_NAME:-$(basename "${project_path}")}" grafana_url)" ;

  echo "Adding the Grafana step pack (${GRAFANA_STEPS_PACKAGE} ${GRAFANA_STEPS_VERSION}).";

  python3 - "${project_path}" "${GRAFANA_STEPS_PACKAGE}" "${GRAFANA_STEPS_VERSION}" "${address}" "${GRAFANA_WEBSHIP_JS_VERSION}" <<'PYEOF' || return 1
import json, re, sys

project, pack, version, address, webship = sys.argv[1:6]

# package.json: the pack as a dev dependency, at the release line this plugin was proven on, and webship-js at the
# release the pack needs when the scaffold's is older (a range of 2.0.x below it).
pkg_file = project + '/package.json'
pkg = json.load(open(pkg_file))
changed = False
if pack not in pkg.get('dependencies', {}) and pack not in pkg.get('devDependencies', {}):
    pkg.setdefault('devDependencies', {})[pack] = version
    print('  package.json: %s %s' % (pack, version))
    changed = True
need = int(webship.rsplit('.', 1)[1])
for group in ('devDependencies', 'dependencies'):
    have = pkg.get(group, {}).get('webship-js')
    m = re.match(r'^[\^~]?2\.0\.(\d+)$', have or '')
    if m and int(m.group(1)) < need:
        pkg[group]['webship-js'] = webship
        print('  package.json: webship-js %s (the pack needs it; it was %s)' % (webship, have))
        changed = True
if changed:
    open(pkg_file, 'w').write(json.dumps(pkg, indent=2) + '\n')

cucumber_file = project + '/cucumber.js'
src = open(cucumber_file).read()
before = src

# The pack's step definitions after webship-js's own.
if ('node_modules/%s/' % pack) not in src:
    line = "'node_modules/%s/tests/step-definitions/**/*.js'," % pack
    core = re.search(r"^([ \t]*)'node_modules/webship-js/tests/step-definitions/[^']*',.*$", src, re.M)
    opening = re.search(r"^([ \t]*)require:[ \t]*\[[ \t]*$", src, re.M)
    if core:
        src = src[:core.end()] + '\n' + core.group(1) + line + src[core.end():]
    elif opening:
        src = src[:opening.end()] + '\n' + opening.group(1) + '  ' + line + src[opening.end():]
    else:
        sys.exit("  cucumber.js has no require list this can add to. Add this line to it:\n    " + line)
    print('  cucumber.js: the step definitions of %s' % pack)

# The account the scenarios name, in worldParameters (its password from the environment, as the pack's own tests take
# it).
if not re.search(r"^\s*users:\s*\{", src, re.M):
    users = [
        "users: {",
        "  admin: { username: process.env.GRAFANA_ADMIN_USER || 'admin', password: process.env.GRAFANA_ADMIN_PASSWORD || 'dD.123123ddd' },",
        "},",
    ]
    wp = re.search(r"^([ \t]*)worldParameters:[ \t]*\{[ \t]*$", src, re.M)
    if wp:
        indent = wp.group(1) + '  '
        src = src[:wp.end()] + '\n' + '\n'.join(indent + line for line in users) + src[wp.end():]
        print('  cucumber.js: the account admin (GRAFANA_ADMIN_USER, GRAFANA_ADMIN_PASSWORD)')

# The browser's errors for the requests Grafana makes and expects to fail, left out by their address (as in the pack's
# own suite): 13.3's user storage before it holds anything (404), its quotas' usage on a server without quotas (501),
# the plugin catalogue's version of a built-in plugin (404), and a refused sign-in (401). Never over an ignore of its own.
ignore = ("apis/userstorage\\\\.grafana\\\\.app/v0alpha1/namespaces/[^/]+/user-storage/"
          "|apis/quotas\\\\.grafana\\\\.app/v0alpha1/namespaces/[^/]+/usage\\\\?"
          "|api/gnet/plugins/[^/]+/versions/"
          "|status of 401 \\\\([^)]*\\\\) @ [^ ]+/login$")
if 'user-storage' not in src:
    empty = re.search(r"^([ \t]*)ignore:[ \t]*''[ \t]*,", src, re.M)
    block = re.search(r"^[ \t]*javascript:[ \t]*\{", src, re.M)
    wp = re.search(r"^([ \t]*)worldParameters:[ \t]*\{[ \t]*$", src, re.M)
    if empty:
        src = src[:empty.start()] + empty.group(1) + "ignore: '" + ignore + "'," + src[empty.end():]
        print("  cucumber.js: the errors of the requests Grafana expects to fail, left out (javascript.ignore)")
    elif not block and wp:
        indent = wp.group(1) + '  '
        lines = [
            "// The browser's errors for the requests Grafana makes and expects to fail, left out by their address (the",
            "// Grafana plugin): its user storage before it holds anything, its quotas' usage, the plugin catalogue's version of",
            "// a built-in plugin, and a refused sign-in. Any other error is reported (or fails the scenario with mode: 'fail').",
            "javascript: { ignore: '" + ignore + "' },",
        ]
        src = src[:wp.end()] + '\n' + '\n'.join(indent + line for line in lines) + src[wp.end():]
        print("  cucumber.js: the errors of the requests Grafana expects to fail, left out (javascript.ignore)")
    else:
        print("  cucumber.js: its javascript block has an ignore of its own; add Grafana's to it:\n    " + ignore)

# The address the suite opens when LAUNCH_URL is not set. On DDEV the router sends the project's address to the app's
# own service, so DDEV gives the web container no primary URL, and the scaffold's placeholder would be the suite's
# address: it becomes the app's. On another runtime the tests' container is given LAUNCH_URL, which wins.
placeholder = "process.env.LAUNCH_URL || 'http://localhost:8080'"
if address and placeholder in src:
    src = src.replace(placeholder, "process.env.LAUNCH_URL || '%s'" % address)
    print('  cucumber.js: the address of the app (%s)' % address)

if src != before:
    open(cucumber_file, 'w').write(src)
PYEOF

  # A first feature when the project has none yet.
  local feature="${WORKSPACE_SCRIPTS}/plugins/grafana/site.feature" ;
  if [ -f "${feature}" ] && [ ! -f "${project_path}/tests/features/site.feature" ] ; then
    mkdir -p "${project_path}/tests/features" && cp "${feature}" "${project_path}/tests/features/site.feature" \
      && echo "  tests/features/site.feature: a first feature for the app" ;
  fi
}
