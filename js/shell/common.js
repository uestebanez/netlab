/**
 * Command-line pieces used by every dialect of the console: the result of a command, word
 * splitting, the seeded random numbers behind the packet timings, hardware addresses and the
 * `ssh` / `exit` pair, which behave the same in all of them.
 * @module shell/common
 */

import { parseIp, formatIp } from '../engine/ip.js';
import { findHostByIp, ping } from '../engine/network.js';

/**
 * Side effect requested by a command, interpreted by the game and the UI.
 * @typedef {Object} Effect
 * @property {string} type - "clear" (empty the console), "mutate" (routes or forwarding changed), "animate" (draw a packet path), "lookup" (draw which way a machine would send a packet, without sending it), "ran" (a command ran successfully, used by commandRun goals) "session" (the console moves to another host) or "dim" (some lines of the output matter less and are shown greyed out).
 * @property {string} [command] - For "mutate": "add", "del", "replace" or "forward". For "ran": "ip-addr", "ip-route-show", "ip-route-get", "tracert", "ping", "ssh" or "exit".
 * @property {number[]} [lines] - For "dim": positions of those lines in the output, from 0.
 * @property {string|null} [dst] - For "ran": destination IP text (normalised) for "ip-route-get", "tracert", "ping" and "ssh", otherwise null. The game adds the `host` that ran the command when it stores it.
 * @property {string} [action] - For "session": "push" (enter a host, as `ssh` does) or "pop" (leave the current one, as `exit` does).
 * @property {string} [host] - For "session" with action "push": name of the host entered. For "lookup": host whose table was read.
 * @property {boolean} [local] - For "lookup": true when the destination is an address of that same host.
 * @property {string|null} [dev] - For "lookup": interface the packet would leave through, or null when there is no route or it is local.
 * @property {string|null} [via] - For "lookup": gateway it would be handed to (IP text), or null when there is none.
 * @property {string} [ip] - For "session" with action "push": address used to enter it (IP text), shown later by `exit`.
 * @property {import('../engine/network.js').TraceResult} [request] - For "animate": request path.
 * @property {import('../engine/network.js').TraceResult|null} [reply] - For "animate": reply path, if any.
 * @property {boolean} [ok] - For "animate": true when the whole exchange succeeded.
 */

/**
 * Result of executing a command line.
 * @typedef {Object} ShellResult
 * @property {string} output - Text to print (may be empty, may contain newlines).
 * @property {Effect[]} effects - Side effects, in order.
 */

/**
 * Context given to the shell by the game.
 * @typedef {Object} ShellContext
 * @property {import('../engine/network.js').Network} network - The network (mutated by the commands that change routes or forwarding).
 * @property {string} hostName - Host whose console is used (the top of the session stack).
 * @property {{host: string, ip: (string|null)}[]} [sessions] - Session stack, oldest first; the last entry is the current console. `ip` is the address used to enter that session (null for the level's starting host). When omitted, the console is a single session.
 */

/** Maximum number of packets a single `ping` sends in this lab. */
export const PING_COUNT_LIMIT = 20;

const SSH_USAGE = 'usage: ssh [-l login_name] destination [command]';

/**
 * Builds a shell result.
 * @param {string} output - Text to print.
 * @param {Effect[]} [effects] - Side effects.
 * @returns {ShellResult} The result.
 */
export function result(output, effects = []) {
  return { output, effects };
}

/**
 * Splits a command line into words.
 * @param {string} line - Text typed by the player.
 * @returns {string[]} The words, empty for a blank line.
 */
export function splitWords(line) {
  return line.trim().split(/\s+/).filter((word) => word.length > 0);
}

/**
 * Creates a deterministic pseudo-random generator (mulberry32).
 * @param {number} seed - Integer seed.
 * @returns {function(): number} Function returning a number in [0, 1).
 */
export function createRandom(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Hashes a string to an unsigned 32-bit integer (used to seed the packet timings).
 * @param {string} text - Text to hash.
 * @returns {number} Unsigned 32-bit hash.
 */
export function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

/**
 * Formats a number as two lowercase hex digits.
 * @param {number} n - Value 0..255.
 * @returns {string} Two hex digits.
 */
function hex2(n) {
  return n.toString(16).padStart(2, '0');
}

/**
 * Hardware (MAC) address of an interface, derived from the position of its host and of the interface.
 * @param {import('../engine/network.js').Network} network - The network.
 * @param {import('../engine/network.js').Host} host - Host that owns the interface.
 * @param {number} index - Position of the interface in the host's list.
 * @returns {string} Lowercase address with colons ("02:00:00:00:01:01").
 */
export function macAddress(network, host, index) {
  return `02:00:00:00:${hex2(network.hosts.indexOf(host) + 1)}:${hex2(index + 1)}`;
}

/**
 * Parses the arguments of `ssh`: a destination, optionally written as `user@destination` (the user is ignored).
 * @param {string[]} args - Arguments after "ssh".
 * @returns {{error: string}|{target: string}} Error text or the destination without the user part.
 */
function parseSshArgs(args) {
  let target = null;
  for (const arg of args) {
    if (arg.startsWith('-') && arg.length > 1) {
      return { error: `unknown option -- ${arg[1]}\n${SSH_USAGE}` };
    }
    if (target !== null) {
      return { error: 'ssh: running remote commands is not supported in this lab' };
    }
    target = arg.slice(arg.lastIndexOf('@') + 1);
  }
  if (target === null || target === '') {
    return { error: SSH_USAGE };
  }
  return { target };
}

/**
 * Handles `ssh [user@]<host|ip>`: enters another machine when a ping to it would succeed.
 * Host names resolve as if they were listed in the hosts file (first non-loopback address of the host).
 * @param {string[]} args - Arguments after "ssh".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
export function runSsh(args, ctx) {
  const parsed = parseSshArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  let dstIp = parseIp(parsed.target);
  if (dstIp === null) {
    const named = ctx.network.hosts.find((h) => h.name === parsed.target);
    if (named === undefined || named.interfaces.length === 0) {
      return result(`ssh: Could not resolve hostname ${parsed.target}: Name or service not known`);
    }
    dstIp = named.interfaces[0].ip;
  }
  const dstText = formatIp(dstIp);
  const outcome = ping(ctx.network, ctx.hostName, dstIp);
  const effects = [{ type: 'animate', request: outcome.request, reply: outcome.reply, ok: outcome.ok }];
  if (outcome.request.outcome === 'net_unreachable_local') {
    return result(`ssh: connect to host ${dstText} port 22: Network is unreachable`, effects);
  }
  if (!outcome.ok) {
    return result(`ssh: connect to host ${dstText} port 22: Connection timed out`, effects);
  }
  const owner = findHostByIp(ctx.network, dstIp);
  // A loopback address is not owned by an interface: it enters the current host again.
  const hostName = owner === null ? ctx.hostName : owner.host.name;
  effects.push({ type: 'session', action: 'push', host: hostName, ip: dstText });
  effects.push({ type: 'ran', command: 'ssh', dst: dstText });
  return result('', effects);
}

/**
 * Handles `exit`: leaves the current ssh session. On the level's starting host nothing happens.
 * @param {ShellContext} ctx - Shell context.
 * @param {function(string): string} farewell - Builds what the dialect prints, from the address of the session left.
 * @returns {ShellResult} Output and effects.
 */
export function runExit(ctx, farewell) {
  const sessions = ctx.sessions || [];
  if (sessions.length <= 1) {
    return result('');
  }
  const current = sessions[sessions.length - 1];
  return result(farewell(current.ip), [
    { type: 'session', action: 'pop' },
    { type: 'ran', command: 'exit', dst: null },
  ]);
}
