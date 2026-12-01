# AetherFlow

[![CI](https://github.com/iRuSu67/aether-flow/actions/workflows/ci.yml/badge.svg)](https://github.com/iRuSu67/aether-flow/actions)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache_2.0-blue.svg)](LICENSE)

AetherFlow is a TypeScript runtime for testing a practical question: **when does giving a language model executable tools improve its answers?** It runs generated JavaScript in Docker, returns execution errors to the model for repair, and can reuse a successful tool on related inputs.

In a single-model benchmark covering 15 tasks, direct answers passed **36 of 45 trials**. Generated code with retries passed **41 of 45**. Two sequence-alignment tasks accounted for the entire gain. The repository includes the [per-task results](#what-this-does-and-doesnt-show), [raw run data](eval/results/2026-10-30.json), and [deterministic checkers](packages/eval/src/tasks/checkers).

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
| `/synth <name> [purpose]` | Generate a tool and keep it in this session for inspection or reuse. |
| `/audit <text>` | Run the built-in input rules and show the verdict and matched rules. |
| `/examples`, `/help` | Show copyable examples or list available commands. |
| `/clear`, `/exit` | Clear the terminal or close the session. EOF also closes it. |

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
3. The runtime executes a sample input. After a failure, it sends the diagnostic back to the model for a bounded number of retries.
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

## Benchmark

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
