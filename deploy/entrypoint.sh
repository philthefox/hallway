#!/bin/sh
# Start of the container (deploy/Dockerfile). A volume mounted over the folder of the database
# belongs to root on some platforms (Railway), and the server runs as the user "node". So, when
# started as root: make the folder writable for "node", then become "node" and never root again.
# Started as anyone else (docker run --user ...) nothing is changed: then the folder has to be
# writable for that user already.
set -eu
# Every file the server makes (the database, its copies, its journal) is readable by its owner only.
umask 077
db=${DB_PATH:-/data/office.sqlite}

# The folder of the database is handed to another user below. A DB_PATH that is mistyped must
# not make that the root of the file system or the folder of the program: then nothing starts.
refuse() {
  echo "NOT STARTING: DB_PATH is \"$db\". $1 Set DB_PATH to a file in a folder of its own, on the volume, for example /data/office.sqlite." >&2
  exit 1
}
case "$db" in
  /*) ;;
  *) refuse "It has to be an absolute path, starting with a slash." ;;
esac
dir=$(dirname "$db")
forbidden() {
  case "$1" in
    / | . | /app) refuse "Its folder, $1, is not a folder for data: the server would hand all of it to the user node." ;;
  esac
}
forbidden "$dir"

if [ "$(id -u)" = 0 ]; then
  mkdir -p "$dir"
  # The same question once more for where the path really leads (a link, or dots in the path).
  forbidden "$(cd "$dir" && pwd -P)"
  # Only the folder itself and the files of the database, never whatever else lies below it.
  chown node:node "$dir"
  for file in "$db" "$db-wal" "$db-shm"; do
    if [ -f "$file" ]; then chown node:node "$file"; fi
  done
  exec setpriv --reuid=node --regid=node --init-groups env HOME=/home/node "$@"
fi
if [ -d "$dir" ]; then forbidden "$(cd "$dir" && pwd -P)"; fi
if ! [ -w "$dir" ]; then
  echo "The folder of the database, $dir, cannot be written by $(id -un 2>/dev/null || id -u). Mount it writable for that user, or start the container as root: it hands the folder to the user node and drops root itself." >&2
  exit 1
fi
exec "$@"
