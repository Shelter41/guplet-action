# guplet CI

Run a trusted repository's tests in a fresh Linux microVM. The
[CI menu](https://console.guplet.com/ci) generates a workflow pinned to a
commit of this Action. GitHub-hosted runner minutes and guplet usage apply.

## Native GitHub runner

1. In **CI**, choose **Native runner**. Start with the smoke test.
2. Create an expiring guplet CI key for this repository, optionally with a lifetime
   USD budget. Save it as the Actions secret `GUPLET_API_KEY`.
3. Provide a [runner registration token](https://docs.github.com/en/rest/actions/self-hosted-runners#create-configuration-for-a-just-in-time-runner-for-a-repository)
   as `GUPLET_RUNNER_TOKEN`. Use a fine-grained token restricted to this repository
   with **Administration → Read and write**. Alternatively pass a GitHub App
   installation token with that permission to the setup step's `github-token` input.
   The default workflow token lacks this permission.
4. Download the generated workflow, commit it as `.github/workflows/guplet.yml`
   on the default branch and choose **Actions → guplet CI → Run workflow**.

Use a trusted private repository. Protect workflow changes and access to secrets.
Never run untrusted pull request code on this runner. Reserve the label
`guplet-4vcpu` for this workflow. Other jobs with that label could claim the VM.
The workflow serializes runs and checks the assigned name before checkout.

A hosted setup job creates an m4 toolbox gup, verifies the upstream GitHub runner
download and registers a one-job runner. Only a JIT configuration goes to the VM.
The test job uses `runs-on: guplet-4vcpu` and ordinary GitHub steps, including checkout
with read-only contents access. A hosted cleanup job requests deletion even if tests
fail. The VM lifetime includes setup and queue time. It limits resource use if a job
is cancelled or a runner is lost. GitHub can leave a job queued if its runner
disappears before assignment. Cancel that run before retrying.

## Direct Bash mode

Choose **Bash in a gup** for smaller sizes or to use only `GUPLET_API_KEY`.
A GitHub-hosted Linux runner checks out the commit and uploads a Git archive of HEAD.
This includes tracked secrets and excludes the Git database, untracked files,
submodule contents and materialized Git LFS data. The guest runs Bash with
`CI=true`, errexit and pipefail. The Action streams output, preserves the exit
status, fails on a missing exit frame and never retries a command. It requests
deletion in a finally block and retries interrupted cleanup in its post step.

## Inputs and outputs

| Input | Value |
| --- | --- |
| `mode` | `runner` provisions, `cleanup` deletes, `run` (default) executes Bash directly. |
| `api-key` | Required in every mode. Use the same CI key for provision and cleanup. |
| `github-token` | Required for runner registration only. |
| `gup-id` | Required for cleanup. Use the provisioning job's output. |
| `run`, `size` | Required in direct mode. Bash commands and a named gup size. |
| `timeout-minutes` | Required for runner and direct modes. 1–60 whole minutes. |
| `allow` | Optional comma-separated dependency hosts. Native runners also allow GitHub endpoints. |

Outputs are `gup-id` at creation and `runner-name` for native runners.
Use Node.js 24, Git and tar to run `node --test job.test.mjs` locally without credentials.
