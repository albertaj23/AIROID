// Command results anywhere in the app reach the Iris through this tiny bus (UI2-06 calls it).
export interface CommandMark {
  result: 'ok' | 'fail';
  at: number;
}

let last: CommandMark | undefined;
const listeners = new Set<() => void>();

export const irisBus = {
  commandResult(result: 'ok' | 'fail', at: number = Date.now()): void {
    last = { result, at };
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  getLast(): CommandMark | undefined {
    return last;
  },
};
