import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isToolCheck, type ToolDefinition, type ToolParameter } from '../types.js';

export type StoredTool = Pick<ToolDefinition, 'name' | 'description' | 'parameters' | 'checks'> & { source: string };

function checkName(name: string) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) {
    throw new Error('Use a portable tool name with letters, digits, underscores or hyphens.');
  }
}

function isParameter(value: unknown): value is ToolParameter {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<ToolParameter>;
  return typeof p.name === 'string' && typeof p.description === 'string' &&
    ['string', 'number', 'boolean', 'array', 'object'].includes(p.type ?? '') &&
    (p.required === undefined || typeof p.required === 'boolean');
}

export class ProjectToolLibrary {
  private readonly root: string;

  constructor(projectRoot: string) {
    this.root = resolve(projectRoot);
  }

  private async directory(create: boolean) {
    let dir = await realpath(this.root);
    for (const part of ['.aetherflow', 'tools']) {
      dir = join(dir, part);
      if (create) {
        try { await mkdir(dir); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      }
      if (!(await lstat(dir)).isDirectory()) throw new Error('Expected a project-local directory: ' + dir);
    }
    return dir;
  }

  async list() {
    let names: string[] = [];
    try {
      const entries = await readdir(await this.directory(false), { withFileTypes: true });
      names = entries.filter(entry => entry.isFile() && entry.name.endsWith('.json'))
        .map(entry => entry.name.slice(0, -5)).sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return { projectRoot: this.root, names };
  }

  async save(tool: StoredTool, replace: boolean) {
    checkName(tool.name);
    const dir = await this.directory(true);
    const target = join(dir, tool.name + '.json');
    const temp = join(dir, randomUUID() + '.tmp');
    try {
      await writeFile(temp, JSON.stringify({ version: 1, ...tool }, null, 2) + '\n', { flag: 'wx' });
      if (replace) await rename(temp, target);
      else await link(temp, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('A saved tool already exists: ' + tool.name + '. Use /save ' + tool.name + ' --replace to update it.');
      throw error;
    } finally {
      await rm(temp, { force: true });
    }
  }

  async read(name: string): Promise<StoredTool> {
    checkName(name);
    let raw: string;
    try {
      const path = join(await this.directory(false), name + '.json');
      if (!(await lstat(path)).isFile()) throw new Error('Expected a regular saved tool file.');
      raw = await readFile(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('No saved tool named ' + name + ' in this project.');
      throw error;
    }
    const record = JSON.parse(raw);
    if (record?.version !== 1 || record.name !== name || typeof record.description !== 'string' ||
        typeof record.source !== 'string' || !record.source.trim() ||
        (record.checks !== undefined && !(Array.isArray(record.checks) && record.checks.every(isToolCheck))) ||
        !Array.isArray(record.parameters) || !record.parameters.every(isParameter)) {
      throw new Error('Invalid saved tool: ' + name);
    }
    return { name, description: record.description, checks: record.checks ?? [], parameters: record.parameters, source: record.source };
  }
}
