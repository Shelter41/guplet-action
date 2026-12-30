#!/usr/bin/env bash
# Only the verified runner distribution is unpacked into the ephemeral VM.
set -euo pipefail
mkdir -p /tmp/guplet-runner
cd /tmp/guplet-runner
curl --fail --silent --show-error --location --retry 2 --proto '=https' --max-time 150 "$1" -o runner.tgz
echo "$2  runner.tgz" | sha256sum -c -
tar -xzf runner.tgz
unlink runner.tgz
# The minimal toolbox image omits libicu. The runner uses invariant culture.
export DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 DOTNET_SYSTEM_GLOBALIZATION_PREDEFINED_CULTURES_ONLY=0
./bin/Runner.Listener --version
