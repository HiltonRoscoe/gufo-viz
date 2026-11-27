import { readFileSync } from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';

export interface InputSelection {
  title: string;
  files: string[];
  views: { name: string; files: string[] }[];
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} must be a nonempty string.`);
  return value;
}

export function resolveInputs(files: string[], configPath?: string, inputRoot?: string): InputSelection {
  if (configPath) {
    if (files.length) throw new Error('Use input files or --config, not both.');
    const location = resolve(configPath);
    const value: unknown = JSON.parse(readFileSync(location, 'utf8'));
    if (!object(value)) throw new Error('Configuration must be a JSON object.');
    for (const key of Object.keys(value)) {
      if (!['title', 'modules', 'views'].includes(key)) throw new Error(`Unknown configuration field: ${key}.`);
    }
    const title = value.title === undefined ? 'Ontology' : text(value.title, 'title');
    if (!object(value.modules) || Object.keys(value.modules).length === 0) {
      throw new Error('modules must be a nonempty object mapping module names to Turtle paths.');
    }
    const root = inputRoot ? resolve(inputRoot) : dirname(location);
    const modules = new Map<string, string>();
    for (const [name, path] of Object.entries(value.modules)) {
      text(name, 'module name');
      if (name === 'overview') throw new Error('overview is reserved for the full view.');
      modules.set(name, resolve(root, text(path, `modules.${name}`)));
    }
    const views = [...modules].map(([name, file]) => ({ name, files: [file] }));
    if (value.views !== undefined) {
      if (!object(value.views)) throw new Error('views must be an object mapping view names to module-name arrays.');
      for (const [name, members] of Object.entries(value.views)) {
        text(name, 'view name');
        if (name === 'overview' || modules.has(name)) throw new Error(`Duplicate/reserved view name: ${name}.`);
        if (!Array.isArray(members) || members.length === 0) throw new Error(`View ${name} needs at least one module.`);
        const paths = members.map(member => {
          const module = text(member, `views.${name}`);
          const path = modules.get(module);
          if (!path) throw new Error(`View ${name} names unknown module ${module}.`);
          return path;
        });
        views.push({ name, files: [...new Set(paths)] });
      }
    }
    return { title, files: [...new Set(modules.values())].sort(), views };
  }
  if (!files.length) throw new Error('No input files provided. Supply Turtle files or --config.');
  const paths = [...new Set(files.map(file => resolve(inputRoot ?? '.', file)))].sort();
  const names = new Set<string>();
  const views = paths.map(file => {
    const name = basename(file, extname(file));
    if (name === 'overview' || names.has(name)) {
      throw new Error(`Ambiguous/reserved module name ${name}; use --config with unique module names.`);
    }
    names.add(name);
    return { name, files: [file] };
  });
  return { title: 'Ontology', files: paths, views };
}
