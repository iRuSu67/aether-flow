import { GeminiProvider } from '../providers/GeminiProvider.js';
import { Sandbox } from '../tools/Sandbox.js';
import { ASTVerifier } from '../tools/ASTVerifier.js';
import { ToolRegistry } from '../tools/ToolRegistry.js';

function extractCode(text: string): string {
  const match = text.match(/```(?:javascript|js|typescript|ts)?\s*([\s\S]*?)\s*```/i);
  return match ? match[1].trim() : text.trim();
}

const replay = [`export default async function execute(args) {
  const { startValue, endValue, years } = args;
  // Naive implementation without zero-duration guard: (endValue / startValue) ** (1 / 0) yields Infinity
  const cagr = Math.pow(endValue / startValue, 1 / years) - 1;
  return { cagr: Number((cagr * 100).toFixed(2)) };
}`, `export default async function execute(args) {
  const { startValue, endValue, years } = args;
  if (typeof startValue !== 'number' || typeof endValue !== 'number' || typeof years !== 'number') {
    throw new Error('Invalid arguments: startValue, endValue, and years must all be numbers');
  }
  if (startValue <= 0) {
    throw new Error('startValue must be greater than zero');
  }
  if (years <= 0) {
    return { cagr: 0.0, note: 'Zero duration yielded zero annual compounding rate' };
  }
  const rawRatio = endValue / startValue;
  if (rawRatio < 0) {
    throw new Error('Cannot compute real CAGR for negative portfolio ratio');
  }
  const cagr = Math.pow(rawRatio, 1 / years) - 1;
  return {
    cagr: Number((cagr * 100).toFixed(2)),
    ratio: Number(rawRatio.toFixed(4)),
    years
  };
}`];

async function main() {
  const offline = process.argv.includes('--offline');
  if (!offline) {
    for (const file of ['.env', 'gemini.env']) {
      try {
        process.loadEnvFile?.(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
  const live = !offline && Boolean(process.env.GEMINI_API_KEY);
  const provider = live ? new GeminiProvider() : undefined;
  const sandbox = new Sandbox({ mode: live ? 'docker' : 'subprocess', unsafeDevMode: !live });
  const verifier = new ASTVerifier();
  const registry = new ToolRegistry();
  const name = 'calculate_rolling_cagr';
  const specification = 'Export default async function execute({startValue, endValue, years}). Return an object with numeric cagr, the compound annual growth rate in percent rounded to two decimals. For zero years return {cagr:0}.';
  let feedback = '';
  let code = '';

  console.log(provider ? 'Live Gemini / Docker' : 'Offline replay / bundled JavaScript');
  for (const [index, fixture] of replay.entries()) {
    code = provider ? extractCode(await provider.generateText({
      prompt: [specification, feedback].filter(Boolean).join('\n'),
    })) : fixture;
    const report = verifier.verify(code);
    let diagnostic = report.isSafe ? '' : report.bannedPatternsDetected.join(', ');
    if (report.isSafe) {
      for (const [years, expected] of [[0, 0], [3, 20]]) {
        const run = await sandbox.execute(code, { startValue: 100000, endValue: 172800, years });
        const actual = (run.result as { cagr?: unknown } | null)?.cagr;
        if (!run.success || actual !== expected) {
          diagnostic = run.error || 'Expected cagr=' + expected + ' for years=' + years + ', received ' + JSON.stringify(actual);
          break;
        }
      }
    }
    if (!diagnostic) {
      console.log('Attempt ' + (index + 1) + ' passed both contract checks.');
      break;
    }
    console.log('Attempt ' + (index + 1) + ' failed: ' + diagnostic);
    if (index === replay.length - 1) throw new Error('No candidate passed verification.');
    feedback = 'Repair the following candidate.\n' + code + '\nDiagnostic: ' + diagnostic;
  }

  registry.register({
    name, description: 'Compute compound annual growth rate as a percentage.',
    parameters: ['startValue', 'endValue', 'years'].map(name => ({
      name, type: 'number', required: true, description: name,
    })),
    synthesizedCode: code, isSynthesized: true,
    handler: async args => {
      const run = await sandbox.execute(code, args);
      if (!run.success) throw new Error(run.error || 'Tool execution failed.');
      return run.result;
    },
  });
  const result = await registry.execute(name, { startValue: 50000, endValue: 125000, years: 5 });
  console.log('Reused ' + name + ' for a second portfolio: ' + JSON.stringify(result));
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
