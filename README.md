# guplet CI

Run a trusted GitHub repository's tests in a fresh Linux microVM. The GitHub-hosted
runner checks out your commit and sends a compressed Git archive to guplet. The
test command runs inside the toolbox gup with Bash, Node.js, Python and Git.
Normal GitHub runner charges and guplet usage apply.

## Setup

1. Open CI in the [guplet console](https://console.guplet.com/ci).
2. Save the guplet API key as a GitHub Actions repository secret named
   `GUPLET_API_KEY`. Use **Create CI key** to issue a dedicated expiring key per repository. Set a lifetime USD cap if desired. The key can create temporary toolbox gups and operate only on the gups it creates.
3. Download the generated workflow and commit it as `.github/workflows/guplet.yml`
   on the default branch. If using the local package, unzip it at the repository
   root and commit the included `.github/actions/guplet` files as well.
4. In GitHub, select **Actions → guplet CI → Run workflow**. Start with the smoke
   test, then set your own commands, timeout, size and dependency hosts.

Use a Linux runner and `actions/checkout` with `persist-credentials: false`.
Protect workflow changes and restrict runs to trusted commits. A workflow that can
access your repository secret can also send it elsewhere. Never run untrusted
pull request code with secrets. The Action sends the tracked content of HEAD,
including tracked secrets, subject to Git archive attributes. It excludes the
Git database, untracked files, submodule contents, and materialized Git LFS data.
The runner environment and Actions secrets are not forwarded to the guest.

## Inputs

| Input | Value |
| --- | --- |
| `api-key` | Required. A repository secret with create, upload, exec and delete access. |
| `run` | Required. Bash commands from the root of the extracted tree, with `CI=true`, errexit and pipefail. |
| `size` | Required. A named gup size allowed by your plan. |
| `timeout-minutes` | Required. 1–60 whole minutes for provisioning, transfer and execution combined. |
| `allow` | Optional comma-separated dependency domains. Omit for offline tests. |

## Results and cleanup

The Action streams stdout and stderr, reports the command exit code and sets the
`gup-id` output. A missing exit frame, upload failure, capacity refusal, or timeout
fails the step. There is no automatic retry of test commands. Cleanup requests
deletion even on failure. The post step retries interrupted cleanup, and the gup's
lifetime deadline limits how long it can survive if the runner disappears.
Copy any required artifacts out yourself before your command exits.

## Test locally

Run `node --test job.test.mjs` with Node.js 24, Git and tar. Tests use a temporary
repository and a simulated API, with no API key or billable work.
