/**
 * Linux dialect of the console: parses a command line, calls the engine and formats
 * the output exactly like iproute2 and iputils-ping. This is the only module that
 * knows Linux syntax and output formats.
 * @module shell/linux
 */

import {
  parseIp,
  formatIp,
  formatCidr,
  formatPrefix,
  parsePrefix,
  broadcastAddress,
} from '../engine/ip.js';
import {
  getHost,
  findInterface,
  isLocalAddress,
  findHostByIp,
  lookupRoute,
  sourceFor,
  addRoute,
  delRoute,
  sortedRoutes,
  trace,
  ping,
} from '../engine/network.js';

/**
 * Side effect requested by a command, interpreted by the game and the UI.
 * @typedef {Object} Effect
 * @property {string} type - "clear" (empty the console), "mutate" (routing state changed), "animate" (draw a packet path), "ran" (a command ran successfully, used by commandRun goals) or "session" (the console moves to another host).
 * @property {string} [command] - For "mutate": "add", "del" or "replace". For "ran": "ip-addr", "ip-route-show", "ip-route-get", "ping", "ssh" or "exit".
 * @property {string|null} [dst] - For "ran": destination IP text (normalised) for "ip-route-get", "ping" and "ssh", otherwise null. The game adds the `host` that ran the command when it stores it.
 * @property {string} [action] - For "session": "push" (enter a host, as `ssh` does) or "pop" (leave the current one, as `exit` does).
 * @property {string} [host] - For "session" with action "push": name of the host entered.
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
 * @property {import('../engine/network.js').Network} network - The network (mutated by ip route commands).
 * @property {string} hostName - Host whose console is used (the top of the session stack).
 * @property {{host: string, ip: (string|null)}[]} [sessions] - Session stack, oldest first; the last entry is the current console. `ip` is the address used to enter that session (null for the level's starting host). When omitted, the console is a single session.
 */

/** Maximum value accepted by `ping -c` in this lab. */
const PING_COUNT_LIMIT = 20;

const INCOMPLETE = 'Command line is not complete. Try option "help"';

const HELP_TEXT = [
  'Comandos disponibles en este laboratorio:',
  '  ip addr                                     muestra las interfaces y sus direcciones',
  '  ip route                                    muestra la tabla de rutas',
  '  ip route add <prefijo> via <gateway>        añade una ruta (opcional: dev <interfaz>)',
  '  ip route del <prefijo>                      borra una ruta',
  '  ip route replace <prefijo> via <gateway>    añade una ruta o sustituye la existente',
  '  ip route get <ip>                           dice qué ruta usaría un paquete hacia esa IP',
  '  ping [-c N] <ip>                            envia paquetes de prueba (eco ICMP)',
  '  ssh <máquina|ip>                            entra en otra máquina',
  '  exit                                        vuelve a la máquina anterior',
  '  clear                                       limpia la consola',
  '  help                                        muestra esta ayuda',
].join('\n');

const IP_USAGE = [
  'Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }',
  'where  OBJECT := { address | route }',
].join('\n');

const ADDRESS_USAGE = 'Usage: ip address [ show [ dev IFNAME ] ]';

const ROUTE_USAGE = [
  'Usage: ip route { show | get ADDRESS }',
  '       ip route { add | del | replace } PREFIX [ via ADDRESS ] [ dev IFNAME ]',
  'PREFIX := { ADDRESS[/LEN] | default }',
].join('\n');

const UNSUPPORTED_ADDRESS = ['add', 'del', 'delete', 'flush', 'change', 'replace'];
const UNSUPPORTED_ROUTE = ['flush', 'change', 'append', 'prepend', 'test', 'save', 'restore'];

/**
 * Builds a shell result.
 * @param {string} output - Text to print.
 * @param {Effect[]} [effects] - Side effects.
 * @returns {ShellResult} The result.
 */
function result(output, effects = []) {
  return { output, effects };
}

/**
 * Tells whether a word is an abbreviation of a keyword, like iproute2 accepts them.
 * @param {string} word - Typed word.
 * @param {string} full - Full keyword.
 * @param {number} minLen - Minimum number of typed characters.
 * @returns {boolean} True when word is a prefix of full with at least minLen characters.
 */
function abbrev(word, full, minLen) {
  return word.length >= minLen && full.startsWith(word);
}

/**
 * Executes one command line in the console host.
 * @param {string} line - Text typed by the player.
 * @param {ShellContext} ctx - Network and console host.
 * @returns {ShellResult} Output text and side effects.
 */
export function execute(line, ctx) {
  let tokens = line.trim().split(/\s+/).filter((t) => t.length > 0);
  if (tokens[0] === 'sudo') {
    tokens = tokens.slice(1);
  }
  if (tokens.length === 0) {
    return result('');
  }
  const cmd = tokens[0];
  const args = tokens.slice(1);
  switch (cmd) {
    case 'ip':
      return runIp(args, ctx);
    case 'ping':
      return runPing(args, ctx);
    case 'ssh':
      return runSsh(args, ctx);
    case 'exit':
      return runExit(ctx);
    case 'clear':
      return result('', [{ type: 'clear' }]);
    case 'help':
      return result(HELP_TEXT);
    default:
      return result(`bash: ${cmd}: command not found`);
  }
}

/**
 * Handles `ip ...`.
 * @param {string[]} args - Arguments after "ip".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runIp(args, ctx) {
  let rest = args;
  while (rest.length > 0 && rest[0].startsWith('-')) {
    if (rest[0] === '-4') {
      rest = rest.slice(1);
    } else {
      return result(`Option "${rest[0]}" is unknown, try "ip -help".`);
    }
  }
  if (rest.length === 0 || rest[0] === 'help') {
    return result(IP_USAGE);
  }
  const object = rest[0];
  const tail = rest.slice(1);
  if (abbrev(object, 'address', 1)) {
    return ipAddress(tail, ctx);
  }
  if (abbrev(object, 'route', 1)) {
    return ipRoute(tail, ctx);
  }
  return result(`Object "${object}" is unknown, try "ip help".`);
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
 * Handles `ip address [show [dev IF]]`.
 * @param {string[]} args - Arguments after "address".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function ipAddress(args, ctx) {
  let rest = args;
  if (rest.length > 0) {
    const sub = rest[0];
    if (abbrev(sub, 'show', 1) || abbrev(sub, 'list', 1)) {
      rest = rest.slice(1);
    } else if (sub === 'help') {
      return result(ADDRESS_USAGE);
    } else if (UNSUPPORTED_ADDRESS.includes(sub)) {
      return result(`ip: "${sub}" is not available in this lab (addresses are read-only).`);
    } else {
      return result(`Command "${sub}" is unknown, try "ip address help".`);
    }
  }
  let filter = null;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === 'dev') {
      if (i + 1 >= rest.length) {
        return result(INCOMPLETE);
      }
      i += 1;
      filter = rest[i];
    } else {
      filter = rest[i];
    }
  }

  const network = ctx.network;
  const host = getHost(network, ctx.hostName);
  const hostIndex = network.hosts.indexOf(host) + 1;
  const blocks = [];
  if (filter === null || filter === 'lo') {
    blocks.push([
      '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000',
      '    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00',
      '    inet 127.0.0.1/8 scope host lo',
      '       valid_lft forever preferred_lft forever',
    ].join('\n'));
  }
  host.interfaces.forEach((iface, i) => {
    if (filter !== null && filter !== iface.name) {
      return;
    }
    const lines = [
      `${i + 2}: ${iface.name}: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP group default qlen 1000`,
      `    link/ether 02:00:00:00:${hex2(hostIndex)}:${hex2(i + 1)} brd ff:ff:ff:ff:ff:ff`,
    ];
    const brd = iface.prefixLen <= 30 ? ` brd ${formatIp(broadcastAddress(iface.ip, iface.prefixLen))}` : '';
    lines.push(`    inet ${formatCidr(iface.ip, iface.prefixLen)}${brd} scope global ${iface.name}`);
    lines.push('       valid_lft forever preferred_lft forever');
    blocks.push(lines.join('\n'));
  });
  if (blocks.length === 0) {
    return result(`Device "${filter}" does not exist.`);
  }
  return result(blocks.join('\n'), [{ type: 'ran', command: 'ip-addr', dst: null }]);
}

/**
 * Formats a route like `ip route show`.
 * @param {import('../engine/network.js').Route} route - Route to format.
 * @returns {string} One line of output.
 */
function formatRoute(route) {
  const parts = [formatPrefix(route.dst, route.prefixLen)];
  if (route.via !== null) {
    parts.push('via', formatIp(route.via));
  }
  parts.push('dev', route.dev);
  if (route.proto !== 'boot') {
    parts.push('proto', route.proto);
  }
  if (route.scope === 'link') {
    parts.push('scope', 'link');
  }
  if (route.src !== null) {
    parts.push('src', formatIp(route.src));
  }
  return parts.join(' ');
}

/**
 * Handles `ip route ...`.
 * @param {string[]} args - Arguments after "route".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function ipRoute(args, ctx) {
  if (args.length === 0) {
    return routeShow(ctx);
  }
  const sub = args[0];
  const tail = args.slice(1);
  if (sub === 'help') {
    return result(ROUTE_USAGE);
  }
  if (abbrev(sub, 'show', 1) || abbrev(sub, 'list', 1) || sub === 'lst') {
    return routeShow(ctx);
  }
  if (abbrev(sub, 'add', 1)) {
    return routeChange('add', tail, ctx);
  }
  if (abbrev(sub, 'delete', 1)) {
    return routeChange('del', tail, ctx);
  }
  if (abbrev(sub, 'replace', 3)) {
    return routeChange('replace', tail, ctx);
  }
  if (abbrev(sub, 'get', 1)) {
    return routeGet(tail, ctx);
  }
  if (UNSUPPORTED_ROUTE.includes(sub)) {
    return result(`ip: "${sub}" is not available in this lab.`);
  }
  return result(`Command "${sub}" is unknown, try "ip route help".`);
}

/**
 * Prints the routing table.
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function routeShow(ctx) {
  const host = getHost(ctx.network, ctx.hostName);
  return result(
    sortedRoutes(host).map(formatRoute).join('\n'),
    [{ type: 'ran', command: 'ip-route-show', dst: null }],
  );
}

/**
 * Parses the arguments of `ip route add|del|replace`.
 * @param {string[]} args - Arguments after the subcommand.
 * @param {import('../engine/network.js').Host} host - Host whose devices are checked.
 * @returns {{error: string}|{spec: import('../engine/network.js').RouteSpec}} Error text or the parsed specification.
 */
function parseRouteArgs(args, host) {
  if (args.length === 0) {
    return { error: INCOMPLETE };
  }
  const prefixText = args[0];
  const prefix = parsePrefix(prefixText);
  if (!prefix.ok) {
    if (prefix.error === 'host_bits') {
      return { error: 'Error: Invalid prefix for given prefix length.' };
    }
    return { error: `Error: any valid prefix is expected rather than "${prefixText}".` };
  }
  const spec = { dst: prefix.dst, prefixLen: prefix.prefixLen, via: null, dev: null };
  let i = 1;
  while (i < args.length) {
    const key = args[i];
    i += 1;
    if (key !== 'via' && key !== 'dev') {
      return { error: `Error: either "to" is duplicate, or "${key}" is a garbage.` };
    }
    if (i >= args.length) {
      return { error: INCOMPLETE };
    }
    const value = args[i];
    i += 1;
    if (key === 'via') {
      if (spec.via !== null) {
        return { error: `Error: duplicate "via": "${value}" is the second value.` };
      }
      const ip = parseIp(value);
      if (ip === null) {
        return { error: `Error: inet address is expected rather than "${value}".` };
      }
      spec.via = ip;
    } else {
      if (spec.dev !== null) {
        return { error: `Error: duplicate "dev": "${value}" is the second value.` };
      }
      if (findInterface(host, value) === null) {
        return { error: `Cannot find device "${value}"` };
      }
      spec.dev = value;
    }
  }
  return { spec };
}

/**
 * Handles `ip route add|del|replace`.
 * @param {string} verb - "add", "del" or "replace".
 * @param {string[]} args - Arguments after the subcommand.
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function routeChange(verb, args, ctx) {
  const host = getHost(ctx.network, ctx.hostName);
  const parsed = parseRouteArgs(args, host);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  const outcome = verb === 'del'
    ? delRoute(ctx.network, ctx.hostName, parsed.spec)
    : addRoute(ctx.network, ctx.hostName, parsed.spec, verb);
  if (outcome.ok) {
    return result('', [{ type: 'mutate', command: verb }]);
  }
  switch (outcome.error) {
    case 'EXISTS':
      return result('RTNETLINK answers: File exists');
    case 'NOT_FOUND':
      return result('RTNETLINK answers: No such process');
    case 'INVALID_GATEWAY':
      return result('Error: Nexthop has invalid gateway.');
    case 'NO_DEVICE':
      return result('RTNETLINK answers: No such device');
    default:
      return result(`Cannot find device "${parsed.spec.dev}"`);
  }
}

/**
 * Handles `ip route get <ip>`.
 * @param {string[]} args - Arguments after "get".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function routeGet(args, ctx) {
  const rest = args[0] === 'to' ? args.slice(1) : args;
  if (rest.length === 0) {
    return result('need at least a destination address');
  }
  const dstIp = parseIp(rest[0]);
  if (dstIp === null) {
    return result(`Error: inet address is expected rather than "${rest[0]}".`);
  }
  const host = getHost(ctx.network, ctx.hostName);
  const request = trace(ctx.network, ctx.hostName, dstIp);
  const dstText = formatIp(dstIp);
  const effects = [
    { type: 'animate', request, reply: null, ok: request.outcome === 'delivered' },
    { type: 'ran', command: 'ip-route-get', dst: dstText },
  ];
  if (isLocalAddress(host, dstIp)) {
    const lines = [`local ${dstText} dev lo src ${dstText} uid 0`, '    cache <local>'];
    return result(lines.join('\n'), effects);
  }
  const route = lookupRoute(host, dstIp);
  if (route === null) {
    return result('RTNETLINK answers: Network is unreachable', effects);
  }
  const src = sourceFor(host, dstIp);
  const via = route.via !== null ? ` via ${formatIp(route.via)}` : '';
  const lines = [`${dstText}${via} dev ${route.dev} src ${formatIp(src)} uid 0`, '    cache'];
  return result(lines.join('\n'), effects);
}

/**
 * Parses the arguments of `ping`.
 * @param {string[]} args - Arguments after "ping".
 * @returns {{error: string}|{count: number|null, target: string}} Error text or the parsed options.
 */
function parsePingArgs(args) {
  let count = null;
  let target = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    let countText = null;
    if (arg === '-c') {
      i += 1;
      if (i >= args.length) {
        return { error: "ping: option requires an argument -- 'c'" };
      }
      countText = args[i];
    } else if (arg.startsWith('-c') && arg.length > 2) {
      countText = arg.slice(2);
    } else if (arg.startsWith('-') && arg.length > 1) {
      return { error: `ping: invalid option -- '${arg[1]}'` };
    } else if (target === null) {
      target = arg;
    } else {
      return { error: 'ping: usage error: only one destination is supported' };
    }
    if (countText !== null) {
      if (!/^\d+$/.test(countText)) {
        return { error: `ping: invalid argument: '${countText}'` };
      }
      count = Number(countText);
      if (count < 1) {
        return { error: `ping: invalid argument: '${countText}': out of range: 1 <= value <= 9223372036854775807` };
      }
      if (count > PING_COUNT_LIMIT) {
        return { error: `ping: this lab limits -c to ${PING_COUNT_LIMIT} packets` };
      }
    }
  }
  if (target === null) {
    return { error: 'ping: usage error: Destination address required' };
  }
  return { count, target };
}

/**
 * Creates a deterministic pseudo-random generator (mulberry32).
 * @param {number} seed - Integer seed.
 * @returns {function(): number} Function returning a number in [0, 1).
 */
function createRandom(seed) {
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
 * Hashes a string to an unsigned 32-bit integer (used to seed the ping timings).
 * @param {string} text - Text to hash.
 * @returns {number} Unsigned 32-bit hash.
 */
function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

const SSH_USAGE = 'usage: ssh [-l login_name] destination [command]';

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
 * Host names resolve as if they were listed in /etc/hosts (first non-loopback address of the host).
 * @param {string[]} args - Arguments after "ssh".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runSsh(args, ctx) {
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
 * @returns {ShellResult} Output and effects.
 */
function runExit(ctx) {
  const sessions = ctx.sessions || [];
  if (sessions.length <= 1) {
    return result('');
  }
  const current = sessions[sessions.length - 1];
  return result(`logout\nConnection to ${current.ip} closed.`, [
    { type: 'session', action: 'pop' },
    { type: 'ran', command: 'exit', dst: null },
  ]);
}

const ICMP_MESSAGES = {
  host_unreachable: 'Destination Host Unreachable',
  net_unreachable: 'Destination Net Unreachable',
  ttl_exceeded: 'Time to live exceeded',
};

/**
 * Handles `ping [-c N] <ip>`.
 * @param {string[]} args - Arguments after "ping".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runPing(args, ctx) {
  const parsed = parsePingArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  const target = parsed.target;
  const dstIp = parseIp(target);
  if (dstIp === null) {
    return result(`ping: ${target}: Name or service not known`);
  }

  const outcome = ping(ctx.network, ctx.hostName, dstIp);
  const effects = [
    { type: 'animate', request: outcome.request, reply: outcome.reply, ok: outcome.ok },
    { type: 'ran', command: 'ping', dst: formatIp(dstIp) },
  ];
  if (outcome.request.outcome === 'net_unreachable_local') {
    return result('ping: connect: Network is unreachable', effects);
  }

  const sent = parsed.count === null ? 4 : parsed.count;
  const random = createRandom(dstIp ^ hashString(ctx.hostName) ^ (sent << 8));
  const lines = [`PING ${target} (${target}) 56(84) bytes of data.`];

  if (outcome.ok) {
    const links = (outcome.request.hops.length - 1) + (outcome.reply.hops.length - 1);
    const ttl = outcome.reply.ttlLeft;
    const times = [];
    for (let seq = 1; seq <= sent; seq += 1) {
      const time = 0.12 + links * 0.07 + random() * 0.25 + (seq === 1 ? 0.35 : 0);
      times.push(time);
      lines.push(`64 bytes from ${target}: icmp_seq=${seq} ttl=${ttl} time=${time.toFixed(3)} ms`);
    }
    lines.push(...pingFooter(parsed.count === null, target));
    const elapsed = (sent - 1) * 1000 + Math.floor(random() * 10);
    lines.push(`${sent} packets transmitted, ${sent} received, 0% packet loss, time ${elapsed}ms`);
    const min = Math.min(...times);
    const max = Math.max(...times);
    const avg = times.reduce((sum, t) => sum + t, 0) / times.length;
    const variance = times.reduce((sum, t) => sum + (t - avg) * (t - avg), 0) / times.length;
    lines.push(`rtt min/avg/max/mdev = ${min.toFixed(3)}/${avg.toFixed(3)}/${max.toFixed(3)}/${Math.sqrt(variance).toFixed(3)} ms`);
    return result(lines.join('\n'), effects);
  }

  const message = ICMP_MESSAGES[outcome.request.outcome];
  const reporter = outcome.request.reporter;
  if (message !== undefined && reporter !== null) {
    for (let seq = 1; seq <= sent; seq += 1) {
      lines.push(`From ${reporter.ip} icmp_seq=${seq} ${message}`);
    }
  }
  lines.push(...pingFooter(parsed.count === null, target));
  const elapsed = (sent - 1) * 1000 + 20 + Math.floor(random() * 60);
  const errors = message !== undefined ? `+${sent} errors, ` : '';
  lines.push(`${sent} packets transmitted, 0 received, ${errors}100% packet loss, time ${elapsed}ms`);
  return result(lines.join('\n'), effects);
}

/**
 * Lines printed between the last echo and the statistics.
 * @param {boolean} interrupted - True when ping was run without -c (the user presses Ctrl+C).
 * @param {string} target - Destination text.
 * @returns {string[]} The separator lines, ending with the statistics header.
 */
function pingFooter(interrupted, target) {
  return [interrupted ? '^C' : '', `--- ${target} ping statistics ---`];
}
