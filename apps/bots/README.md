# `@vo/bots`

Helper scripts for manual testing and load testing against a running Hallway server.

## `dummy`

Starts a single dummy colleague that signs in through the development login, walks up to a target
member, stays next to them, and reconnects automatically after a disconnect or server restart.
Stop it with `Ctrl+C`.

```sh
pnpm dummy [name] [target]
pnpm dummy -- --help
```

| Input | Default | Description |
| --- | --- | --- |
| `name` (arg 1) | `Robin (test)` | Display name for the dummy colleague. |
| `target` (arg 2) | `""` (first online non-test member) | Case-insensitive substring of the member name to follow. |
| `BASE` (env) | `http://127.0.0.1:8787` | Base URL of the Hallway server. |

Example:

```sh
BASE=http://127.0.0.1:8787 pnpm dummy "Robin (test)" alex
```

## `load`

Starts headless bots that log in through the development endpoint and walk around the floor at
random. Prints step, delta, bandwidth, gap, and rollback counts at the end, plus server metrics
from `GET /metrics` when available.

```sh
pnpm load -- [count] [seconds] [base]
pnpm load -- --help
```

| Input | Default | Description |
| --- | --- | --- |
| `count` (arg 1) | `50` | Number of headless bots to start. |
| `seconds` (arg 2) | `30` | Duration to run the load test, in seconds. |
| `base` (arg 3) | `http://127.0.0.1:8787` | Base URL of the Hallway server. |
| `METRICS_TOKEN` (env) | unset | Bearer token sent to `GET /metrics` at the end of the run. |

Example:

```sh
METRICS_TOKEN=your-token pnpm load -- 20 15 http://127.0.0.1:8787
```

## `visitors`

Demo script with no `package.json` alias: spawns three visitors (`Mira`, `Theo`, `Ida`) that walk
to positions around `(x, y)`, stay for `seconds`, and exit (`Mira` raises her hand).

```sh
pnpm --filter @vo/bots exec tsx src/visitors.ts <x> <y> <seconds>
```

| Input | Default | Description |
| --- | --- | --- |
| `x` (arg 1) | required | Target X tile coordinate. |
| `y` (arg 2) | required | Target Y tile coordinate. |
| `seconds` (arg 3) | required | Time to remain in place before exiting, in seconds. |
| `BASE` (env) | `http://127.0.0.1:8787` | Base URL of the Hallway server. |

Example:

```sh
BASE=http://127.0.0.1:8787 pnpm --filter @vo/bots exec tsx src/visitors.ts 10 10 30
```
