/**
 * Linux dialect of the console: parses a command line, calls the engine and formats
 * the output exactly like iproute2, iputils-ping and sysctl. This is the only module that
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
  lookupRoute,
  sourceFor,
  addRoute,
  delRoute,
  sortedRoutes,
  ping,
  isForwarding,
  setForwarding,
} from '../engine/network.js';
import { t } from '../i18n.js';
import {
  PING_COUNT_LIMIT,
  result,
  splitWords,
  createRandom,
  hashString,
  macAddress,
  runSsh,
  runExit,
} from './common.js';

/** @typedef {import('./common.js').ShellResult} ShellResult */
/** @typedef {import('./common.js').ShellContext} ShellContext */

const INCOMPLETE = 'Command line is not complete. Try option "help"';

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

/** The only kernel setting of this lab: whether the host forwards packets. */
const FORWARD_KEY = 'net.ipv4.ip_forward';

const SYSCTL_USAGE = [
  'Usage:',
  ' sysctl [-n] VARIABLE',
  ' sysctl [-w] VARIABLE=VALUE',
  `In this lab the only VARIABLE is ${FORWARD_KEY}.`,
].join('\n');

const UNSUPPORTED_ADDRESS = ['add', 'del', 'delete', 'flush', 'change', 'replace'];
const UNSUPPORTED_ROUTE = ['flush', 'change', 'append', 'prepend', 'test', 'save', 'restore'];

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
 * Prompt of this dialect.
 * @param {string} hostName - Host the console is on.
 * @returns {string} Prompt text ("root@A:~# ").
 */
export function prompt(hostName) {
  return `root@${hostName}:~# `;
}

/**
 * Executes one command line in the console host.
 * @param {string} line - Text typed by the player.
 * @param {ShellContext} ctx - Network and console host.
 * @returns {ShellResult} Output text and side effects.
 */
export function execute(line, ctx) {
  let tokens = splitWords(line);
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
    case 'sysctl':
      return runSysctl(args, ctx);
    case 'ssh':
      return runSsh(args, ctx);
    case 'exit':
      return runExit(ctx, (ip) => `logout\nConnection to ${ip} closed.`);
    case 'clear':
      return result('', [{ type: 'clear' }]);
    case 'help':
      return result(t('shell.help'));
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
      `    link/ether ${macAddress(network, host, i)} brd ff:ff:ff:ff:ff:ff`,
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
 * Handles `ip route get <ip>`. It only reads the table of this machine: nothing is sent, so the drawing gets a "lookup"
 * with what the command knows and not the path of a packet.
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
  const dstText = formatIp(dstIp);
  const local = isLocalAddress(host, dstIp);
  const route = local ? null : lookupRoute(host, dstIp);
  const effects = [
    {
      type: 'lookup',
      host: ctx.hostName,
      local,
      dev: route === null ? null : route.dev,
      via: route === null || route.via === null ? null : formatIp(route.via),
    },
    { type: 'ran', command: 'ip-route-get', dst: dstText },
  ];
  if (local) {
    const lines = [`local ${dstText} dev lo src ${dstText} uid 0`, '    cache <local>'];
    return result(lines.join('\n'), effects);
  }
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
 * Handles `sysctl [-n] VARIABLE` and `sysctl [-w] VARIABLE=VALUE`, one or several at a time.
 * @param {string[]} args - Arguments after "sysctl".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runSysctl(args, ctx) {
  const options = args.filter((arg) => arg.startsWith('-'));
  const settings = args.filter((arg) => !arg.startsWith('-'));
  const unknown = options.find((option) => option !== '-w' && option !== '-n');
  if (unknown !== undefined) {
    return result(`sysctl: option "${unknown}" is not available in this lab.\n${SYSCTL_USAGE}`);
  }
  if (settings.length === 0) {
    return result(SYSCTL_USAGE);
  }
  const host = getHost(ctx.network, ctx.hostName);
  const lines = [];
  let changed = false;
  for (const setting of settings) {
    const [name, ...rest] = setting.split('=');
    const value = rest.length === 0 ? null : rest.join('=');
    if (value === null && options.includes('-w')) {
      lines.push(`sysctl: "${setting}" must be of the form name=value`);
    } else if (name.replaceAll('/', '.') !== FORWARD_KEY) {
      lines.push(`sysctl: cannot stat /proc/sys/${name.replaceAll('.', '/')}: No such file or directory`);
    } else if (value !== null && !/^\d+$/.test(value)) {
      lines.push(`sysctl: setting key "${name}": Invalid argument`);
    } else {
      if (value !== null) {
        changed = setForwarding(host, Number(value) !== 0) || changed;
      }
      const shown = value === null ? Number(isForwarding(host)) : value;
      lines.push(options.includes('-n') ? `${shown}` : `${FORWARD_KEY} = ${shown}`);
    }
  }
  return result(lines.join('\n'), changed ? [{ type: 'mutate', command: 'forward' }] : []);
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
