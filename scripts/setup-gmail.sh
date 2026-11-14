#!/usr/bin/env bash
# Sets up the Gmail connection for Red: Google Cloud project + Gmail API + server variables.
#
#   bash scripts/setup-gmail.sh https://your-domain [existing-gcp-project-id]
#
# Needs the gcloud CLI, logged in (gcloud auth login). The Railway CLI is optional: with it (and the
# project linked with `railway link`) the variables are set for you; without it they are printed.
#
# Google has no API to create the consent screen or a "Web application" OAuth client, so those two
# steps are done by hand in the browser: the script opens the right page and tells you what to enter.
set -euo pipefail

ORIGIN="${1:-}"; PROJECT="${2:-}"
if [[ ! "$ORIGIN" =~ ^https://[^/]+$ ]]; then
  echo "Usage: bash scripts/setup-gmail.sh https://your-domain [existing-gcp-project-id]" >&2
  echo "The address is where Red is served: https, no path, no trailing slash." >&2
  exit 1
fi
REDIRECT="$ORIGIN/api/mail/callback"
SCOPE="https://www.googleapis.com/auth/gmail.metadata"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
pause() { read -r -p "Press Enter when done... " _; }
open_url() {
  echo "  $1"
  if command -v open >/dev/null 2>&1; then open "$1" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 || true; fi
}

command -v gcloud >/dev/null 2>&1 || { echo "gcloud is not installed: https://cloud.google.com/sdk/docs/install" >&2; exit 1; }
ACCOUNT="$(gcloud config get-value account 2>/dev/null || true)"
[[ -n "$ACCOUNT" && "$ACCOUNT" != "(unset)" ]] || { echo "Not logged in to gcloud. Run: gcloud auth login" >&2; exit 1; }

say "1/5  Google Cloud project"
if [[ -z "$PROJECT" ]]; then
  PROJECT="red-mail-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
  echo "Creating $PROJECT (as $ACCOUNT)"
  gcloud projects create "$PROJECT" --name="Red mail"
else
  echo "Using existing project $PROJECT"
  gcloud projects describe "$PROJECT" --format='value(projectId)' >/dev/null
fi

say "2/5  Gmail API"
gcloud services enable gmail.googleapis.com --project="$PROJECT"
echo "Enabled."

say "3/5  Consent screen (by hand)"
open_url "https://console.cloud.google.com/auth/overview?project=$PROJECT"
cat <<EOF
  - App name and support email: what people see on the Google prompt
  - Audience: External
  - Data access -> add this scope:
      $SCOPE
  - Audience -> Test users: add every Gmail address that will connect (yours: $ACCOUNT)
EOF
pause

say "4/5  OAuth client (by hand)"
open_url "https://console.cloud.google.com/auth/clients/create?project=$PROJECT"
cat <<EOF
  - Application type: Web application
  - Authorized redirect URI (exactly):
      $REDIRECT
  Then copy the client ID and secret here.
EOF
read -r -p "Client ID: " CLIENT_ID
read -r -s -p "Client secret (hidden): " CLIENT_SECRET; echo
CLIENT_ID="${CLIENT_ID//[[:space:]]/}"; CLIENT_SECRET="${CLIENT_SECRET//[[:space:]]/}"
[[ "$CLIENT_ID" == *.apps.googleusercontent.com ]] || { echo "That does not look like a client ID (it ends in .apps.googleusercontent.com)." >&2; exit 1; }
[[ -n "$CLIENT_SECRET" ]] || { echo "The client secret is empty." >&2; exit 1; }

say "5/5  Server variables"
if command -v railway >/dev/null 2>&1 && railway status >/dev/null 2>&1; then
  railway variables --set "GOOGLE_CLIENT_ID=$CLIENT_ID" --set "GOOGLE_CLIENT_SECRET=$CLIENT_SECRET" --set "APP_ORIGIN=$ORIGIN"
  echo "Set on Railway (it redeploys on its own)."
else
  echo "Railway CLI not found or no project linked. Set these on the server and redeploy:"
  echo "  GOOGLE_CLIENT_ID=$CLIENT_ID"
  echo "  GOOGLE_CLIENT_SECRET=(the secret you just pasted)"
  echo "  APP_ORIGIN=$ORIGIN"
fi

say "Done"
cat <<EOF
Once the server is back up:
  1. Logged in, open $ORIGIN/api/mail
     -> "providers.gmail" must be true and "redirect" must be $REDIRECT
  2. In Red: Ajustes -> Atajos y conexiones -> Conectar Gmail
DATA_KEY was left untouched. If it is not set, the Gmail permission is stored unencrypted.
EOF
