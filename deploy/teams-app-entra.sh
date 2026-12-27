#!/bin/sh
# Prepares the Entra app registration for the office as an app inside Microsoft Teams.
# Usage: ENTRA_CLIENT_ID=<application id> deploy/teams-app-entra.sh [-y] [--keep-token-version] [--notifications] office.example.com
#
# It reads the registration, prints what it would change and asks before it changes anything
# (-y: do not ask). What is on the registration already stays: redirect addresses, application ID
# URIs, scopes and pre-authorised applications are added to, never replaced. A second run changes
# nothing. --notifications also asks for the Graph application permission TeamsActivity.Send, for Teams
# activity notifications; granting it stays with an administrator. The work is done by teams-app-entra.mjs next to this file, which says more.
# Needs Node and the Azure CLI, signed in as someone who may change the registration.
set -eu
exec node "$(dirname "$0")/teams-app-entra.mjs" "$@"
