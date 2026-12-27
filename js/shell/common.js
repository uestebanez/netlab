/**
 * Command-line pieces used by every dialect of the console: the result of a command, word
 * splitting, the seeded random numbers behind the packet timings, hardware addresses, host names,
 * what a tool that follows a path hears from each hop, and the `ssh` / `exit` pair, which behave
 * the same in all of them.
 * @module shell/common
 */

import { parseIp, formatIp } from '../engine/ip.js';
import { INITIAL_TTL, getHost, errorSource, sourceFor, findHostByIp, interfaceIp, ping } from '../engine/network.js';

/**
 * Side effect requested by a command, interpreted by the game and the UI.
 * @typedef {Object} Effect
 * @property {string} type - "clear" (empty the console), "mutate" (routes, rules, addresses or forwarding changed), "animate" (draw a packet path), "trace" (draw what a tool that follows a path found out), "lookup" (draw which way a machine would send a packet, without sending it), "ran" (a command ran successfully, used by commandRun goals) "session" (the console moves to another host) or "dim" (some lines of the output matter less and are shown greyed out).
 * @property {string} [command] - For "mutate": "add", "del", "replace", "rule", "address" or "forward". For "ran": "ip-addr", "ip-route-show", "ip-rule-show", "ip-route-get", "ip-route-add", "ip-route-del", "ip-route-replace", "tracert", "traceroute", "ping", "ssh" or "exit".
 * @property {number[]} [lines] - For "dim": positions of those lines in the output, from 0.
 * @property {string|null} [dst] - For "ran": destination IP text (normalised) for "ip-route-get", "tracert", "traceroute", "ping" and "ssh", prefix changed for "ip-route-add", "ip-route-del" and "ip-route-replace", otherwise null. The game adds the `host` that ran the command when it stores it.
 * @property {string} [table] - For "ran" with "ip-route-show" in Linux: name of the table shown.
 * @property {string|null} [src] - For "ran" with "ip-route-get": source address asked about, or null when it was the machine's own packet.
 * @property {string|null} [drop] - For "ran" with "ip-route-add", "ip-route-del" and "ip-route-replace": type written by the player when it throws packets away ("blackhole"...), or null.
 * @property {string|null} [failure] - For "lookup": trace outcome a packet would end with, or null when it would go out.
 * @property {string} [action] - For "session": "push" (enter a host, as `ssh` does) or "pop" (leave the current one, as `exit` does).
 * @property {string} [host] - For "session" with action "push": name of the host entered. For "lookup": host whose table was read.
 * @property {boolean} [local] - For "lookup": true when the destination is an address of that same host.
 * @property {string|null} [dev] - For "lookup": interface the packet would leave through, or null when there is no route or it is local.
 * @property {string|null} [via] - For "lookup": gateway it would be handed to (IP text), or null when there is none.
 * @property {string} [ip] - For "session" with action "push": address used to enter it (IP text), shown later by `exit`.
 * @property {import('../engine/network.js').TraceResult} [request] - For "animate" and "trace": request path.
 * @property {import('../engine/network.js').TraceResult|null} [reply] - For "animate": reply path, if any.
 * @property {TraceAnswer[]} [answers] - For "trace": who answered, in order.
 * @property {number|null} [silentTtl] - For "trace": first hop of the silence it ended with, or null when it did not end in silence.
 * @property {boolean} [reached] - For "trace": true when the destination answered.
 * @property {boolean} [ok] - For "animate", and for "ran" with "ping": true when the whole exchange succeeded.
 * @property {boolean} [silent] - For "animate": true when the command only says that nobody answered, not where the packet was lost.
 * @property {number} [initialTtl] - For "animate" of a `ping`: TTL the system gives the packet, shown counting down when it loops.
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
 * @property {import('../engine/network.js').Network} network - The network (mutated by the commands that change routes, rules, addresses or forwarding).
 * @property {string} hostName - Host whose console is used (the top of the session stack).
 * @property {{host: string, ip: (string|null)}[]} [sessions] - Session stack, oldest first; the last entry is the current console. `ip` is the address used to enter that session (null for the level's starting host). When omitted, the console is a single session.
 * @property {function(string): number} [ttlOf] - TTL that the system of a host, given by name, puts in its packets. When omitted, every host runs the system of the console.
 */

/** Maximum number of packets a single `ping` sends in this lab. */
export const PING_COUNT_LIMIT = 20;
/** Silent hops in a row after which a trace is cut, as if the player pressed Ctrl+C. */
export const SILENT_HOPS_LIMIT = 3;
/** Trace outcomes a router reports straight away, instead of answering first as one more hop. */
const INSTANT_ERRORS = ['net_unreachable', 'prohibited', 'route_unreachable'];
/** Trace outcomes whose ICMP error the tools that follow a path report. */
const PATH_ERRORS = [...INSTANT_ERRORS, 'host_unreachable'];
/** Trace outcomes of a packet that disappears without a word. */
const SILENT_DROPS = ['dropped', 'blackhole'];

/**
 * What the system says when the machine itself cannot send a packet, by trace outcome.
 * Each one is the text of the error the kernel gives to the program.
 */
export const LOCAL_ERRORS = {
  net_unreachable_local: 'Network is unreachable',
  blackhole_local: 'Invalid argument',
  prohibited_local: 'Permission denied',
  route_unreachable_local: 'No route to host',
};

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
 * Turns what was typed as a destination into an address. Host names resolve as if they were listed
 * in the hosts file (first non-loopback address of the host).
 * @param {import('../engine/network.js').Network} network - The network.
 * @param {string} text - IP address or host name.
 * @returns {number|null} The address, or null when the text is neither.
 */
export function resolveHost(network, text) {
  const ip = parseIp(text);
  if (ip !== null) {
    return ip;
  }
  const named = network.hosts.find((h) => h.name === text);
  return named === undefined || named.interfaces.length === 0 ? null : interfaceIp(named, named.interfaces[0]);
}

/**
 * Lists what a tool that follows a path hears for each TTL, starting at 1, along the path of its
 * packets.
 * @param {import('../engine/network.js').Network} network - The network.
 * @param {number} dstIp - Destination address.
 * @param {{request: import('../engine/network.js').TraceResult, answers: boolean[]}} probe - Result of probePath.
 * @returns {({ip: string, error: (string|undefined)}|null)[]} One entry per TTL: the address that
 *   answers, with the trace outcome of its ICMP error ("net_unreachable", "prohibited", "route_unreachable" or
 *   "host_unreachable") if it sends one, or null when nothing comes back.
 */
export function hopAnswers(network, dstIp, { request, answers }) {
  const last = request.hops.length - 1;
  const delivered = request.outcome === 'delivered';
  const srcIp = sourceFor(getHost(network, request.hops[0].host), dstIp);
  const heard = [];
  for (let i = 1; i <= last; i += 1) {
    const hop = request.hops[i];
    // A router without a route, or with one that forbids the way, answers with its error straight away, not with a normal line first.
    if (i === last && INSTANT_ERRORS.includes(request.outcome)) {
      break;
    }
    // A machine that does not forward, or has a blackhole route, drops the packet without a word.
    if (i === last && SILENT_DROPS.includes(request.outcome)) {
      heard.push(null);
      break;
    }
    const ip = i === last && delivered ? dstIp : errorSource(getHost(network, hop.host), srcIp, hop.inIface);
    heard.push(answers[i] ? { ip: formatIp(ip) } : null);
  }
  if (PATH_ERRORS.includes(request.outcome)) {
    heard.push(answers[last] ? { ip: request.reporter.ip, error: request.outcome } : null);
  }
  // One of the machine's own addresses: it answers itself.
  if (delivered && last === 0) {
    heard.push({ ip: formatIp(dstIp) });
  }
  return heard;
}

/**
 * TTL a reply arrives with. It depends on the system of the machine that answers, which may not be the one of the console.
 * @param {ShellContext} ctx - Shell context.
 * @param {import('../engine/network.js').PingResult} outcome - A ping that got its reply.
 * @param {number} ownTtl - TTL the system of the console puts in its packets.
 * @returns {number} The TTL that `ping` prints.
 */
export function replyTtl(ctx, outcome, ownTtl) {
  const { host } = outcome.reply.hops[0];
  const initial = ctx.ttlOf === undefined ? ownTtl : ctx.ttlOf(host);
  return initial - (INITIAL_TTL - outcome.reply.ttlLeft);
}

/**
 * A machine that answered a tool that follows a path.
 * @typedef {{ttl: number, hop: number, error: (string|undefined), reply: (import('../engine/network.js').TraceResult|null)}} TraceAnswer -
 *   Hop number the tool prints (0 when the machine itself has no route), position of the machine in the request path,
 *   trace outcome it reports, if any, and path of its answer (null when it is the machine itself).
 */

/**
 * Builds the effect that draws what a tool that follows a path prints, and nothing it does not say: where a packet
 * or its reply was lost stays out of it.
 * @param {{request: import('../engine/network.js').TraceResult, replies: (import('../engine/network.js').TraceResult|null)[]}} probe - Result
 *   of probePath.
 * @param {({ip: string, error: (string|undefined)}|null)[]} heard - Result of hopAnswers.
 * @param {number} maxHops - Highest TTL the tool tries.
 * @returns {Effect} The "trace" effect.
 */
export function traceEffect({ request, replies }, heard, maxHops) {
  if (Object.hasOwn(LOCAL_ERRORS, request.outcome)) {
    return { type: 'trace', request, answers: [{ ttl: 0, hop: 0, error: request.outcome, reply: null }], silentTtl: null, reached: false };
  }
  const last = request.hops.length - 1;
  const answers = [];
  let silent = 0;
  for (let ttl = 1; ttl <= Math.min(maxHops, heard.length) && silent < SILENT_HOPS_LIMIT; ttl += 1) {
    const answer = heard[ttl - 1];
    if (answer) {
      // The error of a machine that waited for ARP takes one TTL more than the machine itself.
      const hop = Math.min(ttl, last);
      answers.push({ ttl, hop, error: answer.error, reply: replies[hop] });
      silent = 0;
    } else {
      silent += 1;
    }
  }
  const final = answers[answers.length - 1];
  const finalTtl = final === undefined ? 0 : final.ttl;
  const failed = final !== undefined && final.error !== undefined;
  const reached = request.outcome === 'delivered' && finalTtl > 0 && finalTtl === heard.length;
  const silentTtl = failed || reached || finalTtl === maxHops ? null : finalTtl + 1;
  return { type: 'trace', request, answers, silentTtl, reached };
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
 * @param {string[]} args - Arguments after "ssh".
 * @param {ShellContext} ctx - Shell context.
 * @param {boolean} [knowsProhibited] - True when the system gives up as soon as a router says the way is prohibited, as Linux does.
 * @returns {ShellResult} Output and effects.
 */
export function runSsh(args, ctx, knowsProhibited = false) {
  const parsed = parseSshArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  const dstIp = resolveHost(ctx.network, parsed.target);
  if (dstIp === null) {
    return result(`ssh: Could not resolve hostname ${parsed.target}: Name or service not known`);
  }
  const dstText = formatIp(dstIp);
  const outcome = ping(ctx.network, ctx.hostName, dstIp);
  // ssh only says that it got no answer, whatever the reason, so the drawing says no more than that.
  const silent = !outcome.ok && !Object.hasOwn(LOCAL_ERRORS, outcome.request.outcome);
  const effects = [{ type: 'animate', request: outcome.request, reply: outcome.reply, ok: outcome.ok, silent }];
  if (Object.hasOwn(LOCAL_ERRORS, outcome.request.outcome)) {
    return result(`ssh: connect to host ${dstText} port 22: ${LOCAL_ERRORS[outcome.request.outcome]}`, effects);
  }
  if (knowsProhibited && outcome.errorHeard && outcome.request.outcome === 'prohibited') {
    return result(`ssh: connect to host ${dstText} port 22: No route to host`, effects);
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
