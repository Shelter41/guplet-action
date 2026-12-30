#!/usr/bin/env bash
# Invoked inside a single-use gup after verifying and extracting the archive.
set -euo pipefail
cd /tmp/guplet-runner
# The JIT configuration is delivered by a file upload, never via a command
# record. The registration token used to request it stays with the caller.
cat >launch.sh <<'RUNNER'
set -euo pipefail
jit=$(cat /tmp/guplet-jit)
unlink /tmp/guplet-jit
export DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 DOTNET_SYSTEM_GLOBALIZATION_PREDEFINED_CULTURES_ONLY=0
exec ./run.sh --jitconfig "$jit"
RUNNER
sudo -n systemd-run --quiet --unit=guplet-ci --uid="$(id -u)" --working-directory="$PWD" /bin/bash "$PWD/launch.sh"
