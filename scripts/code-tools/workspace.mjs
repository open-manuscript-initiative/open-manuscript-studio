import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { packagePlan, readExtensions, readTasks, validCommand } from './workspace-plan.mjs';

export async function workspace(job, root, command) {
  try {
    let commands = [], packages = false;
    if (job.action === 'packages') packages = true;
    else if (job.action === 'terminal') {
      if (!validCommand(job.command) || typeof job.packages !== 'boolean') throw Error('Invalid command');
      commands = [job.command];
      packages = job.packages;
    } else if (job.action === 'extension') {
      const extension = readExtensions(job.files).find(e => e.id === job.extension);
      const task = extension?.tasks.find(t => t.id === job.task);
      if (!task) throw Error('Unknown extension task');
      ({ commands, packages } = task);
    } else if (job.action === 'task') {
      const tasks = readTasks(job.files.find(f => f.name === 'omi.tasks.json')?.source);
      const task = tasks.find(t => t.id === job.task);
      if (!task) throw Error('Unknown task');
      ({ commands, packages } = task);
    } else throw Error('Invalid operation');
    const lines = [];
    if (packages) {
      const plan = packagePlan(job.files);
      lines.push(...plan.pins.map(p => p.name + '@' + p.version));
      if (job.action !== 'packages') {
        for (const file of plan.copies) {
          const path = join(root, file.name);
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, file.source, { flag: 'wx' });
        }
      }
    }
    if (job.action === 'packages') return { status: 'done', output: lines.join('\n') || 'No dependencies' };
    // Sequential steps in one disposable container. Stop on first failure;
    // no output or files are applied to the manuscript.
    let output = lines.length ? 'Local packages: ' + lines.join(', ') + '\n' : '';
    for (const step of commands) {
      output += '$ ' + step + '\n';
      const result = await command('bash', ['--noprofile', '--norc', '-ec', step], root);
      output += (result.output ?? '') + '\n';
      if (Buffer.byteLength(output) > 65536) return { status: 'overflow', output: Buffer.from(output).subarray(0, 65536).toString() };
      if (result.status !== 'done') return { status: result.status, output };
    }
    return { status: 'done', output };
  } catch (error) {
    return { status: 'failed', output: String(error.message ?? 'Invalid workspace').slice(0, 512) };
  }
}
