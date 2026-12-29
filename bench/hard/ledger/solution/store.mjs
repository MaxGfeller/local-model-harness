import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

function byName([a], [b]) { return a < b ? -1 : a > b ? 1 : 0; }

// Replaying from scratch gives each request an isolated working copy.
class Desk {
  totals = new Map();
  held = new Map();
  receipts = [{rev:0, at:0, rows:[], holds:[]}];
  ids = new Map();

  available(account) {
    let amount = this.totals.get(account) ?? 0;
    for (const hold of this.held.values()) if (hold.from === account) amount -= hold.n;
    return amount;
  }

  change(account, n) {
    this.totals.set(account, (this.totals.get(account) ?? 0) + n);
  }

  operate({op, key, from, to, n, until}, at) {
    if (n <= 0) return 'amount';
    const hold = this.held.get(key);
    if (op === 'hold') {
      if (hold) return 'exists';
      if (until <= at) return 'deadline';
      if (this.available(from) < n) return 'funds';
      this.held.set(key, {from,n,until});
      return;
    }
    if (op === 'release') {
      if (!this.held.delete(key)) return 'missing';
      return;
    }
    if (op === 'capture') {
      if (!hold) return 'missing';
      from = hold.from;
      if (from === to) return 'same';
      if (hold.n < n) return 'excess';
      hold.n -= n;
      if (!hold.n) this.held.delete(key);
    }
    if (op === 'move') {
      if (from === to) return 'same';
      if (this.available(from) < n) return 'funds';
    }
    if (op !== 'deposit') this.change(from, -n);
    this.change(to, n);
  }

  commit(batch) {
    const {id, at, ops} = batch;
    if (at < this.receipts.at(-1).at) return {error:'time'};
    for (const [key, hold] of this.held) if (hold.until <= at) this.held.delete(key);
    for (const [index, op] of ops.entries()) {
      const error = this.operate(op, at);
      if (error) return {error, index};
    }
    const rows = Array.from(this.totals, ([name,n]) => [name,n,this.available(name)]).sort(byName);
    const holds = Array.from(this.held, ([key,h]) => [key,h.from,h.n,h.until]).sort(byName);
    const receipt = {rev:this.receipts.length, at, rows, holds};
    this.ids.set(id, {batch,receipt});
    this.receipts.push(receipt);
    return receipt;
  }
}

export function apply(dir, command) {
  const path = join(dir, 'events.ndjson');
  const bytes = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  const end = bytes.lastIndexOf(10) + 1;
  const desk = new Desk();
  try {
    for (const line of bytes.subarray(0,end).toString().split('\n').slice(0,-1)) {
      desk.commit(JSON.parse(line));
    }
  } catch { return {error:'corrupt'}; }
  if ('read' in command) {
    const rev = command.read === true ? desk.receipts.length - 1 : command.read;
    return desk.receipts[rev] ?? {error:'revision'};
  }
  const prior = desk.ids.get(command.id);
  if (prior) return isDeepStrictEqual(prior.batch, command) ? prior.receipt : {error:'conflict'};
  const receipt = desk.commit(command);
  if (!receipt.error) {
    mkdirSync(dir, {recursive:true});
    if (end < bytes.length) truncateSync(path,end);
    appendFileSync(path, JSON.stringify(command) + '\n');
  }
  return receipt;
}
