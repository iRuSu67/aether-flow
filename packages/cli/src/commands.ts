import type { AetherKernel } from '@aether-flow/core';

export class UsageError extends Error {}

export function requireText(value: string, usage: string): string {
  if (!value.trim()) throw new UsageError('Usage: ' + usage);
  return value.trim();
}

export function inspectTool(kernel: AetherKernel, name: string) {
  const tool = kernel.registry.get(name);
  if (!tool) throw new UsageError('Unknown tool "' + name + '". Use /tools to list registered tools.');
  return tool;
}

export async function executeTool(kernel: AetherKernel, name: string, raw: string) {
  const tool = inspectTool(kernel, name);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || '{}');
  } catch {
    throw new UsageError('Expected a JSON object. Example: /exec text_analyzer {"text":"hello world"}');
  }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new UsageError('Tool arguments must be a JSON object.');
  }
  const args = parsed as Record<string, unknown>;
  for (const parameter of tool.parameters) {
    if (!Object.hasOwn(args, parameter.name)) {
      if (parameter.required) throw new UsageError('Missing argument "' + parameter.name + '". See /code ' + name + '.');
      continue;
    }
    const value = args[parameter.name];
    const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
    if (type !== parameter.type) throw new UsageError(parameter.name + ' must be of type ' + parameter.type + '.');
  }
  console.log(JSON.stringify(await kernel.executor.runTool(name, args), null, 2));
}

export async function synthesize(kernel: AetherKernel, name: string, purpose: string) {
  const result = await kernel.synthesizeTool({
    toolName: name,
    purpose: purpose || 'Data computation for ' + name,
    inputSpecification: [{ name: 'input', type: 'object', description: 'Input data' }],
    expectedOutput: 'Computed result',
  });
  if (!result.success || !result.tool) throw new Error(result.error || 'Synthesis failed.');
  console.error('Verified ' + result.tool.name + ' in ' + result.iterations + ' attempt(s).');
  console.log(result.code || result.tool.synthesizedCode);
}

export async function runGoal(kernel: AetherKernel, goal: string) {
  console.error('Running with ' + kernel.provider.name + ' (' + kernel.getModel() + ')…');
  const result = await kernel.executeGoal(goal);
  if (!result.success) throw new Error(result.finalSynthesis);
  let answer = result.finalSynthesis;
  try {
    answer = JSON.stringify(JSON.parse(answer), null, 2);
  } catch {
    // Plain-text answers are already formatted.
  }
  console.log(answer);
  console.error('Completed ' + result.plan.steps.length + ' steps in ' + Math.round(result.executionTimeMs) + ' ms.');
}
