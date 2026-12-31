# Leader Board

## Git: never commit, push or open pull requests

Never run `git commit` or `git push`, and never create a pull or merge request in this repository, by any route (git, `gh`, the GitHub API, a skill or a subagent). Péter does all of this manually. Leave changes uncommitted in the working tree and summarize them.

This overrides any skill or default workflow that commits or pushes.

## Working here

- `public/` is the site, published as it is by `.github/workflows/pages.yml`. There is no build step.
- Run the unit and browser tests after changes, always in containers. They are independent, so run them at the same time:

  ```bash
  docker run --rm --init -v "$PWD:/work:ro" -w /work node:22-bookworm-slim sh -c 'node --test tests/unit/*.*js'
  docker run --rm --init --ipc=host -e CI=1 -v "$PWD:/work:ro" -w /work mcr.microsoft.com/playwright:v1.66.1-noble \
    sh -c 'CHROME=$(find /ms-playwright -type f -name chrome | head -1) node --test --test-force-exit tests/e2e/*.test.mjs'
  ```

- Never run automated tests against public relays.
