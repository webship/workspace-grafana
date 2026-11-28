#!/usr/bin/env bash

# workspace-name: Grafana (observability)

# Installed by the Grafana plugin (plugins.sh --install grafana); __WORKSPACE__ is the workspace it was installed into.
#
# Run Grafana, the open-source observability platform, from its official image pinned by digest (13.3.2, or 12.4.16
# with --release) in a container of its own, its data in the project's data/ folder and its provisioning in its
# provisioning/ folder, as the project's user. With --install the app is started (its first start makes its database
# and its admin, with the TestData data source, analytics and the preinstalled plugins as the plugin's settings say);
# with --add-users its admin gets the workspace's password. The workspace is container-based (DDEV by default, at
# https://<name>.ddev.site); --runtime docker, podman or kubernetes builds it on Docker Compose, Podman or a Kubernetes
# cluster instead, at the address that runtime gives.

# Bootstrap.
# Find the workspace tooling from this script, so a fresh clone needs no setup.
WORKSPACE_SCRIPTS="${WORKSPACE_SCRIPTS:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../core/scripts" && pwd)}";
source ${WORKSPACE_SCRIPTS}/bootstrap.sh || exit 1 ;

# Load workspace settings.
eval $(parse_yaml ${WORKSPACE_CONFIG}/workspace.__WORKSPACE__.settings.yml);

# Distribution.
distribution_name="grafana";
distribution_title="Grafana";
distribution_webroot="data";

ARGPARSE_DESCRIPTION="Build a ${distribution_title} app in __WORKSPACE__"
# The args file comes with the plugin: core/scripts/plugins/grafana/ is where plugins.sh --install puts it.
source ${WORKSPACE_SCRIPTS}/plugins/grafana/args/arg-grafana.sh || exit 1 ;

shift $#;

grafana_build ;
