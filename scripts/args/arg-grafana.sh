#!/usr/bin/env bash

argparse "$@" <<ARGEOF || exit 1
parser.add_argument('PROJECT_NAME',
                    help='The name of the project: its folder, and its project on the container runtime.')
parser.add_argument('--release',
                    dest='RELEASE',
                    default='13.3.2',
                    choices=['13.3.2', '12.4.16'],
                    help='The release of Grafana to run: 13.3.2 (the default, the latest) or 12.4.16 (the last of 12.x), each from its official image pinned by digest.')
parser.add_argument('--runtime',
                    dest='RUNTIME',
                    default="_none_",
                    choices=['ddev', 'docker', 'podman', 'kubernetes'],
                    help='The container runtime to build on: ddev (the default, or container.runtime of settings.yml), docker (Docker Compose), podman or kubernetes.')
parser.add_argument('-i', '--install',
                    action='store_true',
                    default=False,
                    help="Start the app (its first start makes its database and its admin, with the TestData data source, analytics and the preinstalled plugins as the plugin's settings say) and check that it answers at its address: https://<name>.ddev.site on DDEV, a port of this machine on Docker Compose and Podman, a port of the node on Kubernetes.")
parser.add_argument('-a', '--add-users',
                    action='store_true',
                    default=False,
                    help="Give its admin the workspace's password too, through Grafana's own command line: \"admin\", whose password is never printed (cmd-tools-add-users.sh <name> grafana does it later).")
parser.add_argument('-l', '--launch',
                    action='store_true',
                    default=False,
                    help='Open the app in a browser when it is ready.')
ARGEOF
