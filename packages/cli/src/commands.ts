import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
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

export async function exportTool(kernel: AetherKernel, name: string, destination: string) {
  const tool = inspectTool(kernel, name);
  if (!tool.isSynthesized || !tool.synthesizedCode) throw new UsageError('Only generated tools with source can be exported.');
  if (!/^\s*export\s+default\s+(?:async\s+)?function\b/m.test(tool.synthesizedCode)) {
    throw new UsageError('Use /edit to give this tool a default function export before saving it.');
  }
  if (!destination && !/^[\w.-]+$/.test(name)) throw new UsageError('Specify an output path for this tool.');
  const path = resolve(destination || name + '.mjs');
  if (!path.endsWith('.mjs')) throw new UsageError('Choose a filename ending in .mjs.');
  try {
    await writeFile(path, tool.synthesizedCode, { flag: 'wx', encoding: 'utf8' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new UsageError('File already exists: ' + path + '. Choose a new filename.');
    }
    throw error;
  }
  console.log('Exported ' + name + ' to ' + path);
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

export async function parseToolRequest(input: string) {
  const marker = /(?:^|\s)--check(?:\s|$)/.exec(input);
  if (!marker) return { text: input };
  const text = input.slice(0, marker.index).trim();
  const { isToolCheck } = await import('@aether-flow/core');
  let check: unknown;
  try {
    check = JSON.parse(input.slice(marker.index + marker[0].length));
  } catch {
    throw new UsageError('--check expects JSON, e.g. {"args":{"input":{"a":2,"b":3}},"expected":5}');
  }
  if (!isToolCheck(check)) throw new UsageError('--check requires an args object and an expected value.');
  return { text, check };
}

export async function synthesize(kernel: AetherKernel, name: string, request: string) {
  const { text: purpose, check } = await parseToolRequest(request);
  const result = await kernel.synthesizeTool({
    toolName: name,
    purpose: purpose || 'Data computation for ' + name,
    inputSpecification: [{ name: 'input', type: 'object', description: 'Input data' }],
    expectedOutput: 'Computed result',
    checks: check ? [check] : [],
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
