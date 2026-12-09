# AetherFlow

<img src="docs/media/aetherflow-banner.svg" alt="AetherFlow: create, check, and reuse AI-generated tools" width="960">

[![CI](https://github.com/iRuSu67/aether-flow/actions/workflows/ci.yml/badge.svg)](https://github.com/iRuSu67/aether-flow/actions)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache_2.0-blue.svg)](LICENSE)

**Make a tool once. Run it again without asking AI.**

AetherFlow is a CLI and TypeScript SDK for turning a plain-English request into a reusable JavaScript tool. A model writes the code, AetherFlow runs it in Docker and checks it against an example you supply, and you save the working version for your app to use later.

## See it in the terminal

<img src="docs/media/aetherflow-cli.gif" alt="Live AetherFlow terminal recording: open help, create an add tool, verify 2 + 3 = 5, edit it, and save the revision" width="940">

*Real recording with a local Ollama model and Docker, edited for length. The addition example is intentionally simple: you can see what the AI wrote, what AetherFlow checked, and what got saved.*

## Why use it?

Say you get a CSV every Friday with duplicate emails. The first time, ask AetherFlow to make a tool that keeps one record per email. Give it a small example with duplicates and the output you expect. Save the tool once it passes. Next Friday, your app loads the saved tool by name and runs it on the new file. **No CLI and no model call that time.** You’ll still need to handle reading and writing the file in your app.

If you only need a one-off function, asking a coding assistant is simpler. AetherFlow is for the part after the answer: run it, check it, retry on failure, and keep it for reuse. A passing check proves that example, not every possible input.

[Try the CLI](#start-here) · [Load a saved tool from code](#use-a-saved-tool-by-name) · [Read the benchmark](#benchmark)

## Start here

Use Node.js 22 or 24 and npm. From the repository root run the following commands.

```sh
npm ci
npm run build
npm run cli -- repl
```

At the `aether` prompt, paste these lines individually or together. They run locally without Docker or an API key.

```text
/code text_analyzer
/exec text_analyzer {"text":"hello world"}
/exit
```

The first command shows the tool’s input schema. The second returns `wordCount: 2`, `charCount: 11`, an average word length of `"5.0"`, and a timestamp. Type `/tools` to see the rest of the registry. For a short end-to-end demonstration of generated code, run:

```sh
npm run demo -- --offline
```

This replay uses two bundled JavaScript candidates. The first fails a zero-duration growth-rate check. The second passes both the edge case and a known numeric example, then runs on another portfolio using the same registered function. With `--offline`, the replay uses the development subprocess and makes no model calls, even when credentials are configured. For the original recorded run see [the demo transcript](docs/demo-output.txt).

## Command-line reference

Running `npm run cli` in a terminal opens the interactive session. With redirected input or output, the no-argument command prints help. Use `npm run cli --` as the prefix in a source checkout. To invoke the compiled entry point directly, use `node packages/cli/dist/bin.js`. In particular, the direct form keeps npm’s own script banners out of redirected output.

| Command | Behavior |
| --- | --- |
| `repl` or `interactive` | Open a session with a shared registry. Type a goal or a slash command. |
| `run "<goal>"` | Run one goal using the configured provider. Write the answer to stdout and progress to stderr. |
| `synth <name> [purpose]` | Generate a tool, run a sample in Docker and print the accepted JavaScript. Redirect stdout to save the source. |
| `demo` | Send a sample average-calculation goal through the configured kernel. This can call a live provider. |
| `serve [port]` | Start a standalone mock kernel’s WebSocket event stream. Defaults to port 4884. Each CLI process has its own kernel. |
| `--help`, `--version` | Print usage or the installed CLI version. |

### Inside a session

| Input | What it does |
| --- | --- |
| `/model` | Show the active provider/model and which configuration variables are set. |
| `/model <provider> <model>` | Switch explicitly, including custom model IDs. A known model name alone is also accepted. Use `/model mock` to return to simulation. |
| `/tools`, `/code <name>` | List tools or inspect one tool’s parameters and generated source. `/inspect` is an alias for `/code`. |
| `/exec <name> [json]` | Call a registered tool. Supply a JSON object with double-quoted keys. Built-ins run in Node, generated tools run in the sandbox. |
| `/synth <name> [purpose] [--check JSON]` | Generate a tool and keep it in this session for inspection or reuse. |
| `/edit <tool> <instructions> [--check JSON]` | Revise a generated tool in this session using its current source. The candidate must pass the AST check and sandbox sample execution before it replaces the registered version. |
| `/save <tool> [--replace]` | Save the current verified source and its parameter schema in this project. Use `--replace` to update an existing saved copy after an edit. |
| `/load [tool]` | With no name, show the project directory and saved names. With a name, register a saved tool in a fresh session. Run it explicitly with `/exec`. |
| `/export <tool> [path]` | Write the current generated source to a new `.mjs` file. The default is `<tool>.mjs` in the current directory. Existing files are preserved. |
| `/audit <text>` | Run the built-in input rules and show the verdict and matched rules. |
| `/examples`, `/help` | Show copyable examples or list available commands. |
| `/clear`, `/exit` | Clear the terminal or close the session. EOF also closes it. |

### Use a saved tool by name

From your project directory, start the REPL with a live provider and Docker running. Create a tool and explicitly save the version you want to keep:

```text
/synth add Return the numeric sum of args.input.a and args.input.b. --check {"args":{"input":{"a":2,"b":3}},"expected":5}
/exec add {"input":{"a":2,"b":3}}
/save add
/exit
```

Append `--check {"args":{...},"expected":...}` to a synthesis or edit request. Supply JSON on a single line in the REPL. The sandbox compares the complete result against the expected JSON value. An edit keeps previous checks and can add a new one. Checks persist with the saved tool. A failed check leaves the previous revision active. Without an example, synthesis checks only that a sample input runs.

In an app with `@aether-flow/core` available, look up the tool at runtime. Tools created after your app was built can be loaded this way without adding a package export or changing your imports.

```js
import { AetherKernel } from '@aether-flow/core';

const aether = new AetherKernel({ provider: 'mock' });
const add = await aether.loadTool('add');
try {
  console.log(await add({ input: { a: 4, b: 7 } })); // 11
} finally {
  await aether.stop();
}
```

Once the tool is saved, you don’t reopen the CLI to reuse it. In the example above, the mock provider setting prevents model calls; the saved tool is real JavaScript and still runs in Docker.

The library lives in `.aetherflow/tools` under the working directory at kernel startup. Pass `projectRoot` to the kernel if the app starts elsewhere. Loading reads a data record and checks the source with the AST verifier. Only calling the returned function executes the code, inside Docker. Neither step needs a model key.

To revise the saved version in a new REPL, use `/load add`, then `/edit add …`, test it with `/exec`, and run `/save add --replace`. Loading refuses names already registered in the session, including built-ins. Use `/export` for a standalone module instead.

### Take a generated tool into your editor

With Docker running and a live provider selected, try this addition tool in one REPL session:

```text
/synth add Return the sum of args.input.a and args.input.b as a number. --check {"args":{"input":{"a":2,"b":3}},"expected":5}
/edit add Also accept numeric strings. Convert both values to numbers before adding. --check {"args":{"input":{"a":"2","b":3}},"expected":5}
/code add
/exec add {"input":{"a":"2","b":3}}
/export add
/exit
```

Review the exported source before importing it. Plain Node.js runs the module with your process permissions. Save this as `try-add.mjs` alongside `add.mjs` and run `node try-add.mjs`:

```js
import add from './add.mjs';

console.log(await add({ input: { a: '2', b: 3 } })); // expected: 5
```

To save a later revision, choose a fresh filename such as `/export add add-v2.mjs`. Failed edits leave the previous verified source available for execution and export. The offline mock produces canned code; use a live provider for free-form revisions.

Tab completes slash commands, provider names and registered tool names. Piped input runs one line at a time in the same session. For example, save this as `session.txt`:

```text
/exec memory_store {"key":"release","content":"Review the CLI"}
/exec memory_query {"query":"Review the CLI","topK":1}
/exit
```

On PowerShell use `Get-Content session.txt | node packages/cli/dist/bin.js repl`. In a POSIX shell use `node packages/cli/dist/bin.js repl < session.txt`. Prompts are hidden for pipes. Invalid commands and arguments produce exit code 2. Execution errors produce exit code 1. Interactive sessions stay open after an error.

## How tool generation works

1. The kernel asks the configured provider for a JavaScript module with an exported entry point.
2. A TypeScript AST pass checks for prohibited constructs. The Docker sandbox supplies the isolation boundary.
3. The runtime executes each supplied example and compares its result, or uses a sample input when no example is supplied. After a failure, it sends the diagnostic back to the model for a bounded number of retries.
4. Accepted tools enter the session registry. Inspect their source with `/code` and exercise representative inputs with `/exec`. Passing a sample establishes that the tool ran on that input. The benchmark uses separate deterministic correctness checkers.

## Configuration

The CLI reads `.env` from its working directory. The SDK reads the process environment. For a live run, start Docker, configure the provider, and choose a model ID available to your account. For example, a project-root `.env` for OpenAI looks like this:

```dotenv
PROVIDER=openai
OPENAI_API_KEY=your-key
OPENAI_MODEL=gpt-4o-mini
```

| Provider | Required configuration |
| --- | --- |
| `anthropic` | `ANTHROPIC_API_KEY` |
| `gemini` | `GEMINI_API_KEY` |
| `openai` | `OPENAI_API_KEY` |
| `deepseek` | `DEEPSEEK_API_KEY` |
| `groq` | `GROQ_API_KEY` |
| `ollama` | A running local server and installed model. Set `OLLAMA_BASE_URL` for auto-detection or select `PROVIDER=ollama` for the default localhost endpoint. |
| `mock` | Bundled simulator. Select `PROVIDER=mock` to force it when other keys are present. |

An explicit SDK `provider` takes priority over `PROVIDER`, followed by environment-based detection. Each adapter accepts its own model variable, such as `OLLAMA_MODEL`. The generic `MODEL` variable also works. A mock provider replaces model calls; goals that generate JavaScript still require Docker. The separate `npm run demo` script uses Gemini when it finds a Gemini key, or the bundled replay otherwise.

## Development and troubleshooting

| Task or symptom | Command or action |
| --- | --- |
| Build changes and typecheck | `npm run build`, then `npm run typecheck` |
| Exercise CLI behavior offline | `npm test --workspace=@aether-flow/cli` after building |
| Run checker self-tests and eval integrity tests | `npm test --workspace=@aether-flow/eval` after building |
| Run the full workspace suite | Start Docker, build, then run `npm test`. CI also runs mutation checks on the sandbox defenses. |
| Check dependencies | `npm audit --audit-level=high` |
| Cannot find the CLI entry point | Run `npm ci` and `npm run build` from the repository root. |
| Docker is missing or unreachable | Check `docker info` in the same shell. For a first offline session use the text analyzer or the bundled replay above. |
| Provider authentication or model error | Inspect `/model`, check the matching environment variable and model ID, then restart after changing `.env`. The status screen reports local configuration. |

## Using the sandbox directly

```typescript
import { Sandbox, ASTVerifier } from '@aether-flow/core';

const sandbox = new Sandbox({
  mode: 'docker',          // the default
  timeoutMs: 5000,
  maxMemoryMb: 64,
  maxOutputBytes: 1024 * 64,
});

const toolCode = `
  export default async function execute(args) {
    return args.numbers.reduce((acc, n) => acc + n * 2, 0);
  }
`;

const report = new ASTVerifier().verify(toolCode);
if (!report.isSafe) {
  throw new Error(`Rejected: ${report.bannedPatternsDetected.join(', ')}`);
}

const result = await sandbox.execute(toolCode, { numbers: [1, 2, 3, 4, 5] });
// { success: true, result: 30, logs: [], durationMs: ~1200 }
```

## Using the kernel from TypeScript

```typescript
import { AetherKernel } from '@aether-flow/core';

const kernel = new AetherKernel({ provider: 'openai' });
try {
  const result = await kernel.executeGoal('Calculate the average of 10, 20, and 30');
  if (!result.success) throw new Error(result.finalSynthesis);
  console.log(result.finalSynthesis);
  console.log(result.synthesizedTools);
} finally {
  await kernel.stop();
}
```

The result includes the plan, per-step status, elapsed time and generated tool names. A failed step stops its dependent work and the result carries the diagnostic. Provider errors during planning can reject the call.

## Sandbox modes

| Mode | What isolates the code | Use it for |
| --- | --- | --- |
| `docker` (default) | Container with `--network none`, `--read-only`, non-root user, `--cap-drop=ALL`, `--pids-limit=64`, `--memory=64m` | Anything you don't trust |
| `subprocess` | A child Node process with an empty environment and a restricted VM context | Local development when Docker isn't available |

`subprocess` mode can't block network access at the OS level, so it isn't safe for untrusted code. It throws unless you pass `{ unsafeDevMode: true }`, and it logs a warning when you do.

`scripts/verify_mutations.js` removes each defense one at a time (9 Docker layers, 6 subprocess layers) and checks that a test fails. That shows the tests notice when a defense goes missing. It doesn't prove the sandbox can't be escaped. The threat model is in [SECURITY.md](SECURITY.md).

### Release smoke test

From the repository root with Node 22 or 24, npm, and npm registry access (or cached dependencies):

```sh
npm ci
npm run build
npm run smoke:release
```

This packs the CLI and SDK, installs both tarballs into a temporary consumer project, creates and verifies an addition tool, restarts the CLI to edit it, and calls the saved revision by name in a separate Node process. The default uses bundled deterministic candidates. When the Docker CLI is available, the script requires a reachable daemon and runs the fixtures in Docker. When the Docker CLI is absent, it runs those fixtures in the development subprocess.

To verify the real Docker sandbox with deterministic candidates, run `npm run smoke:release -- --docker`. This mode needs a working `docker info` and the pinned sandbox image available to Docker. It requires no model or provider account and fails if Docker is unavailable. The final line identifies the provider mode and sandbox used for the SDK lookup by name. A subprocess failure reports its step and exit status (or a signal or spawn error when applicable). Live mode withholds child-process output.

For an explicitly authorized live run, start Docker, verify `docker info` works, and allow access to the pinned sandbox image (or pre-pull the digest in the CI workflow). Configure the provider **in the shell**: for local Ollama set `PROVIDER=ollama`, `OLLAMA_BASE_URL`, and `OLLAMA_MODEL` to an installed model. For a hosted provider set `PROVIDER`, its matching API key and model, and authorize the generation costs first. Run `npm run smoke:release -- --live` from the built checkout. Live mode requires Docker and uses the actual provider without fixture preloads. The smoke test leaves existing project tools untouched.

## Benchmark

The research question behind AetherFlow: **when does executable code improve a language model’s answers?** In the single-model benchmark, direct answers passed 36 of 45 trials; generated code with retries passed 41 of 45. Two sequence-alignment tasks accounted for the entire gain. See the [raw run data](eval/results/2026-10-30.json) and [deterministic checkers](packages/eval/src/tasks/checkers).

I ran the loop on `gemini-3.5-flash-lite` (free tier): 15 tasks in 5 families, 3 runs per task, 225 runs total, 0 provider errors. Every task has a deterministic checker, no LLM judge. The conditions:

- **A**: ask the model for the answer directly.
- **B**: the model can call a fixed set of 5 simple tools (`math_calc`, `regex_match`, `json_path`, `string_slice`, `array_sort`).
- **C0**: the model writes code once and it runs in the sandbox, with no retries.
- **C**: like C0, but errors go back to the model for retries.
- **D**: like C, with the tool library turned on so later variants of a task can reuse earlier tools.

| Condition | Pass rate (95% CI) | Mean latency |
| --- | --- | --- |
| A | 80.0% (66.2 to 89.1) | 4,927 ms |
| B | 75.6% (61.3 to 85.8) | 8,146 ms |
| C0 | 86.7% (73.8 to 93.7) | 6,390 ms |
| C | 91.1% (79.3 to 96.5) | 6,645 ms |
| D | 91.1% (79.3 to 96.5) | not comparable, see below |

Passes out of 3 runs per task:

| Task | A | B | C0 | C | D |
| --- | :-: | :-: | :-: | :-: | :-: |
| 1a markdown employees | 3 | 3 | 2 | 3 | 3 |
| 1b markdown servers | 3 | 3 | 3 | 3 | 3 |
| 1c markdown transactions | 3 | 3 | 3 | 3 | 3 |
| 2a levenshtein dna | 0 | 0 | 0 | 0 | 0 |
| 2b levenshtein tokens | 0 | 0 | 3 | 3 | 3 |
| 2c levenshtein sentences | 0 | 0 | 3 | 2 | 2 |
| 3a dijkstra city | 3 | 3 | 3 | 3 | 3 |
| 3b dijkstra circuit | 3 | 2 | 1 | 3 | 3 |
| 3c dijkstra warehouse | 3 | 3 | 3 | 3 | 3 |
| 4a csv sales | 3 | 3 | 3 | 3 | 3 |
| 4b csv telemetry | 3 | 3 | 3 | 3 | 3 |
| 4c csv grades | 3 | 3 | 3 | 3 | 3 |
| 5a knapsack cargo | 3 | 2 | 3 | 3 | 3 |
| 5b knapsack payload | 3 | 3 | 3 | 3 | 3 |
| 5c knapsack cloud | 3 | 3 | 3 | 3 | 3 |

Raw data: [`eval/results/2026-10-30.json`](eval/results/2026-10-30.json), design in [`EVAL_DESIGN.md`](EVAL_DESIGN.md).

### What this does and doesn't show

- Condition A already passes 12 of the 15 tasks on every run. It fails only the three sequence-alignment tasks.
- C beats A by 5 runs out of 45, and all 5 come from tasks 2b and 2c. The confidence intervals overlap. The 45 runs are 15 tasks times 3 repeats, not 45 independent tasks, so the real uncertainty is wider than the intervals say. Treat this as a hint that running code helps on problems the model can't work through in its head, and not as a proven result.
- C vs C0 is 41 vs 39. Two extra passes is within noise, so this benchmark can't say whether the retry loop helps.
- Task 2a is broken. The prompt's example format and the checker disagree about what `char` means in a substitute step, so every condition fails it. It says more about the benchmark than the model.
- Condition B is a weak baseline. Five simple tools can't do dynamic programming, so a fair comparison would need a better tool set.
- For D, 21 of the 30 eligible task variants reused a saved tool, and all 21 were correct. That depends on the variants sharing an input format, which I built into the task families. Its latency and token numbers aren't comparable because the evaluation ran with a response cache on: when D fell back to synthesis, it read the cached answer from C in about 2 ms. Rebuilding D's latency offline with C's original timings gives about 5,400 ms against C's 6,645 ms. Also, D's results on the first variant of each family are C's cached output, so they aren't an independent check.
- One failure is worth knowing about. In task 3b, the AST check rejected a valid heap implementation because it contained `while (true)` with a `break` inside. The check now allows loops with a reachable exit. Across the run, 4 of 119 generated snippets (3.4%) were rejected this way.

## Limitations

- One small model and 15 tasks, most of them easy for it. Harder tasks are the obvious next step.
- Every sandboxed call pays for starting a container, about 1 to 1.3 seconds. A pre-warmed pool would fix that but doesn't exist yet.
- Reuse only works when new tasks look like old ones, and the input shapes match.
- Inputs and outputs travel as JSON over pipes, and results over about 1 MB are cut off.
- Tested on Windows (Docker Desktop with WSL2) and on Ubuntu in CI. Other setups, including ARM and older cgroup v1 hosts, are untested.
- Single machine only.

## Repo layout

- `packages/core`: sandbox, AST verifier, tool synthesis loop, providers
- `packages/eval`: benchmark tasks, checkers and harness
- `packages/cli`: interactive terminal, one-shot commands, and CLI integration tests
- `packages/web` and `packages/python-sdk`: prototype dashboard and Python client
- `experimental/examples` and `packages/core/src/experimental`: research prototypes outside the supported CLI workflow
- `eval/results`: benchmark output
- `scripts`: mutation checks and latency measurements
- `docs`: notes, some of them about experimental ideas and marked as such

## How this was built

Most of the code was written with Gemini in Antigravity and reviewed with Claude. What the repo claims is backed by the tests, the mutation checks and the benchmark files above, so check those before trusting any sentence here.

## License

Apache-2.0, see [LICENSE](LICENSE). Contributions are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).
