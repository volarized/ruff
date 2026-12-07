# Playgrounds

In-browser playgrounds for [Ruff](https://play.ruff.rs/) and [ty](https://play.ty.dev/).

## Getting started

Use npm 11.10.0 or newer so that the dependency cooldown in `.npmrc` is enforced.

Install the NPM dependencies with `npm ci --ignore-scripts`, and run the development server with
`npm start --workspace ruff-playground` or `npm start --workspace ty-playground`.
Restart the server after changing Rust code to rebuild the WASM packages.

To run the datastore, which is based
on [Workers KV](https://developers.cloudflare.com/workers/runtime-apis/kv/),
run `npm ci --ignore-scripts` and `npm start -- --local` from the `./playground/api` directory
to use the locked [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/install-and-update/).
The datastore is only required to generate shareable URLs for code snippets. The development datastore does not
require Cloudflare authentication or login, but in turn only persists data locally.

## Architecture

The playground is implemented as a single-page React application powered by
[Vite](https://vitejs.dev/), with the editor experience itself powered by
[Monaco](https://github.com/microsoft/monaco-editor).

The playground stores state in `localStorage`, but supports persisting code snippets to
a persistent datastore based
on [Workers KV](https://developers.cloudflare.com/workers/runtime-apis/kv/)
and exposed via
a [Cloudflare Worker](https://developers.cloudflare.com/workers/learning/how-workers-works/).

The playground design is originally based on [Tailwind Play](https://play.tailwindcss.com/), with
additional inspiration from the [Biome Playground](https://biomejs.dev/playground/).

### Editing TOML settings

In Ruff, open **Settings** to edit `ruff.toml`. Under `[lint]`, try adding `"F401"` to
`ignore`. The unused import diagnostic disappears from **Source**. The starter leaves
`select` unset so Ruff uses the default rules for the current preview mode.

In ty, open `ty.toml`. Under `[environment]`, clear the value after `python-version =`
and press Ctrl+Space to see the supported versions.

Saved playgrounds and shared links keep their original settings, including JSON. **Reset**
replaces the workspace with the current starter files. In ty, you can also add `ty.toml`
using **Add file**.

Both playgrounds use the [same worker](shared/src/toml.ts) with their generated schema
([Ruff](../ruff.schema.json), [ty](../ty.schema.json)). [`toml_wasm`](../crates/toml_wasm)
retains unfinished keys for completions and maps schema diagnostics back to TOML ranges.
Ruff asks the worker for settings when the configuration changes. The type checker reads
the original TOML. Monaco loads its JSON worker when a workspace contains a JSON model.

Run `npm run check` from `playground/` to build the WASM packages and run the checks.
After a build, `npm test --workspace shared` runs just the TOML editor tests.

## Known issues

### Stack overflows

If you see stack overflows in the playground, build the WASM module in release mode:
`npm run --workspace ty-playground build:wasm`.
