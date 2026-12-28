export type WorkspaceTask = { id: string; commands: string[]; packages: boolean };
export function readTasks(source: string): WorkspaceTask[];
export function validCommand(command: unknown): command is string;
export function packagePlan(files: {name: string; source: string}[]): {
  pins: {name: string; version: string}[]; copies: {name: string; source: string}[];
};
