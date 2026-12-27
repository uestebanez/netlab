/**
 * Linux dialect of the console: parses a command line, calls the engine and formats
 * the output exactly like iproute2, iputils-ping, traceroute and sysctl. This is the only module that
 * knows Linux syntax and output formats.
 * @module shell/linux
 */

import {
  parseIp,
  formatIp,
  formatCidr,
  formatPrefix,
  networkAddress,
  parseCidr,
  parsePrefix,
  broadcastAddress,
} from '../engine/ip.js';
import {
  DROP_TYPES,
  getHost,
  findInterface,
  findHostByIp,
  isLocalAddress,
  MAIN_TABLE,
  selectRoute,
  getTable,
  addRule,
  delRule,
  sourceFor,
  addAddress,
  delAddress,
  addRoute,
  delRoute,
  sortedRoutes,
  ping,
  probePath,
  isForwarding,
  setForwarding,
  INITIAL_TTL,
} from '../engine/network.js';
import { t } from '../i18n.js';
import {
  PING_COUNT_LIMIT,
  SILENT_HOPS_LIMIT,
  LOCAL_ERRORS,
  result,
  splitWords,
  createRandom,
  hashString,
  macAddress,
  resolveHost,
  hopAnswers,
  replyTtl,
  traceEffect,
  runSsh,
  runExit,
} from './common.js';

/** @typedef {import('./common.js').ShellResult} ShellResult */
/** @typedef {import('./common.js').ShellContext} ShellContext */

const INCOMPLETE = 'Command line is not complete. Try option "help"';

const IP_USAGE = [
  'Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }',
  'where  OBJECT := { address | route | rule }',
].join('\n');

const ADDRESS_USAGE = [
  'Usage: ip address [ show [ dev IFNAME ] ]',
  '       ip address { add | del } ADDRESS[/LEN] dev IFNAME',
].join('\n');

/** What ssh prints when the machine at the other end loses the address used to enter it. */
export const CONNECTION_LOST = 'client_loop: send disconnect: Broken pipe';
/** TTL Linux puts in the packets it sends. */
export const PACKET_TTL = INITIAL_TTL;

const ROUTE_USAGE = [
  'Usage: ip route show [ table TABLE_ID ]',
  '       ip route get ADDRESS [ from ADDRESS iif IFNAME ]',
  '       ip route { add | del | replace } PREFIX [ via ADDRESS ] [ dev IFNAME ] [ table TABLE_ID ]',
  '       ip route { add | del | replace } { blackhole | prohibit | unreachable } PREFIX [ table TABLE_ID ]',
  'PREFIX := { ADDRESS[/LEN] | default }',
  'TABLE_ID := [ main | default | NUMBER ]',
].join('\n');

const RULE_USAGE = [
  'Usage: ip rule { add | del } SELECTOR ACTION',
  '       ip rule [ list ]',
  'SELECTOR := [ from PREFIX ] [ to PREFIX ] [ pref NUMBER ]',
  'ACTION := [ table TABLE_ID ]',
  'TABLE_ID := [ main | default | NUMBER ]',
].join('\n');

/** Table with the addresses of the machine itself. Its rule is always the first one, and this lab does not let it be changed. */
const LOCAL_TABLE = 'local';
/** Numbers of the tables that have a name. */
const TABLE_NAMES = { 253: 'default', 254: MAIN_TABLE, 255: LOCAL_TABLE };
/** Highest number of a table and of a priority. */
const MAX_NUMBER = 4294967295;

/** The only kernel setting of this lab: whether the host forwards packets. */
const FORWARD_KEY = 'net.ipv4.ip_forward';

const SYSCTL_USAGE = [
  'Usage:',
  ' sysctl [-n] VARIABLE',
  ' sysctl [-w] VARIABLE=VALUE',
  `In this lab the only VARIABLE is ${FORWARD_KEY}.`,
].join('\n');

const UNSUPPORTED_ADDRESS = ['flush', 'change', 'replace', 'save', 'restore'];
const UNSUPPORTED_ROUTE = ['flush', 'change', 'append', 'prepend', 'test', 'save', 'restore'];
/** Route types that exist in the real one and are left out of this lab. */
const UNSUPPORTED_ROUTE_TYPES = ['unicast', 'local', 'broadcast', 'anycast', 'multicast', 'throw', 'nat', 'xresolve'];
const UNSUPPORTED_RULE = ['flush', 'save', 'restore'];
/** Words of `ip rule` that exist in the real one and are left out of this lab. */
const UNSUPPORTED_SELECTORS = ['not', 'iif', 'oif', 'dev', 'tos', 'fwmark', 'ipproto', 'sport', 'dport', 'uidrange', 'goto', 'type',
  'blackhole', 'prohibit', 'unreachable', 'protocol', 'suppress_prefixlength'];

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

const TRACEROUTE_USAGE = 'Usage: traceroute [-n] [-m max_ttl] host';
const DEFAULT_MAX_TTL = 30;
/** Highest value accepted by `traceroute -m`. */
const MAX_TTL_LIMIT = 255;
/** What `traceroute` appends to each time of a hop that answers with an ICMP error, by trace outcome. */
const TRACEROUTE_ERROR_FLAGS = {
  net_unreachable: ' !N',
  host_unreachable: ' !H',
  prohibited: ' !X',
  route_unreachable: ' !H',
};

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
    case 'traceroute':
      return runTraceroute(args, ctx);
    case 'sysctl':
      return runSysctl(args, ctx);
    case 'ssh':
      return runSsh(args, ctx, true);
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
  if (abbrev(object, 'rule', 2)) {
    return ipRule(tail, ctx);
  }
  return result(`Object "${object}" is unknown, try "ip help".`);
}

/**
 * Handles `ip address add|del ADDRESS[/LEN] dev IF`.
 * @param {string} verb - "add" or "del".
 * @param {string[]} args - Arguments after the subcommand.
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function addressChange(verb, args, ctx) {
  let address = null;
  let text = null;
  let dev = null;
  let broadcast = false;
  for (let i = 0; i < args.length; i += 1) {
    const key = args[i];
    if (['dev', 'brd', 'broadcast', 'local'].includes(key)) {
      i += 1;
      if (i >= args.length) {
        return result(INCOMPLETE);
      }
    }
    if (key === 'dev') {
      if (dev !== null) {
        return result(`Error: duplicate "dev": "${args[i]}" is the second value.`);
      }
      dev = args[i];
    } else if (key === 'brd' || key === 'broadcast') {
      broadcast = true;
    } else {
      if (address !== null) {
        return result(`Error: either "local" is duplicate, or "${args[i]}" is a garbage.`);
      }
      text = args[i];
      address = parseCidr(text.includes('/') ? text : `${text}/32`);
      if (address === null) {
        return result(`Error: any valid prefix is expected rather than "${text}".`);
      }
    }
  }
  if (dev === null) {
    return result('Not enough information: "dev" argument is required.');
  }
  const host = getHost(ctx.network, ctx.hostName);
  if (findInterface(host, dev) === null) {
    return result(`Cannot find device "${dev}"`);
  }
  if (address === null) {
    return result(INCOMPLETE);
  }
  const { ip, prefixLen } = address;
  // As iproute2 does: without a mask, "del" removes that address whatever its mask is, and complains.
  const wildcard = verb === 'del' && !text.includes('/');
  const warning = wildcard
    ? [
      'Warning: Executing wildcard deletion to stay compatible with old scripts.',
      `         Explicitly specify the prefix length (${text}/32) to avoid this warning.`,
      '         This special behaviour is likely to disappear in further releases,',
      '         fix your scripts!',
    ].join('\n')
    : '';
  const outcome = verb === 'add'
    ? addAddress(host, dev, { ip, prefixLen, broadcast })
    : delAddress(host, dev, ip, wildcard ? null : prefixLen);
  if (outcome.ok) {
    return result(warning, [{ type: 'mutate', command: 'address' }]);
  }
  return result(outcome.error === 'EXISTS' ? 'Error: ipv4: Address already assigned.' : 'Error: ipv4: Address not found.');
}

/**
 * Handles `ip address [show [dev IF]]` and passes on the subcommands that change addresses.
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
    } else if (abbrev(sub, 'add', 1)) {
      return addressChange('add', rest.slice(1), ctx);
    } else if (abbrev(sub, 'delete', 1)) {
      return addressChange('del', rest.slice(1), ctx);
    } else if (UNSUPPORTED_ADDRESS.includes(sub)) {
      return result(`ip: "${sub}" is not available in this lab.`);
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
    iface.addresses.forEach(({ ip, prefixLen, broadcast }, position) => {
      const brd = broadcast && prefixLen <= 30 ? ` brd ${formatIp(broadcastAddress(ip, prefixLen))}` : '';
      const isSecondary = iface.addresses.slice(0, position).some((other) => other.prefixLen === prefixLen
        && networkAddress(other.ip, prefixLen) === networkAddress(ip, prefixLen));
      lines.push(`    inet ${formatCidr(ip, prefixLen)}${brd} scope global ${isSecondary ? 'secondary ' : ''}${iface.name}`);
      lines.push('       valid_lft forever preferred_lft forever');
    });
    blocks.push(lines.join('\n'));
  });
  if (blocks.length === 0) {
    return result(`Device "${filter}" does not exist.`);
  }
  return result(blocks.join('\n'), [{ type: 'ran', command: 'ip-addr', dst: null }]);
}

/**
 * Reads the name or the number of a routing table.
 * @param {string} text - Text such as "100", "main" or "254".
 * @returns {string|null} Name of the table (its number when it has none), or null when it is not valid.
 */
function parseTable(text) {
  if (Object.values(TABLE_NAMES).includes(text)) {
    return text;
  }
  if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > MAX_NUMBER) {
    return null;
  }
  return TABLE_NAMES[Number(text)] ?? String(Number(text));
}

/**
 * Formats a route like `ip route show`.
 * @param {import('../engine/network.js').Route} route - Route to format.
 * @returns {string} One line of output.
 */
function formatRoute(route) {
  if (route.drop !== null) {
    return `${route.drop} ${formatPrefix(route.dst, route.prefixLen)}`;
  }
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
    return routeShow([], ctx);
  }
  const sub = args[0];
  const tail = args.slice(1);
  if (sub === 'help') {
    return result(ROUTE_USAGE);
  }
  if (abbrev(sub, 'show', 1) || abbrev(sub, 'list', 1) || sub === 'lst') {
    return routeShow(tail, ctx);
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
 * Handles `ip route [show [table TABLE_ID]]`: prints a routing table, the main one by default.
 * @param {string[]} args - Arguments after "show".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function routeShow(args, ctx) {
  let table = MAIN_TABLE;
  if (args.length > 0) {
    if (!['table', 'lookup'].includes(args[0]) || args.length > 2) {
      return result('ip: "ip route show" only accepts "table TABLE_ID" in this lab.');
    }
    if (args.length === 1) {
      return result(INCOMPLETE);
    }
    if (['all', LOCAL_TABLE, '255'].includes(args[1])) {
      return result(`ip: table "${args[1]}" is not available in this lab.`);
    }
    table = parseTable(args[1]);
    if (table === null) {
      return result(`Error: argument "${args[1]}" is wrong: table id value is invalid`);
    }
  }
  const routes = getTable(getHost(ctx.network, ctx.hostName), table);
  if (routes === null) {
    return result('Error: ipv4: FIB table does not exist.\nDump terminated');
  }
  return result(sortedRoutes(routes).map(formatRoute).join('\n'), [{ type: 'ran', command: 'ip-route-show', dst: null, table }]);
}

/**
 * Parses the arguments of `ip route add|del|replace`.
 * @param {string[]} args - Arguments after the subcommand.
 * @param {import('../engine/network.js').Host} host - Host whose devices are checked.
 * @returns {{error: string}|{spec: import('../engine/network.js').RouteSpec}} Error text or the parsed specification.
 */
function parseRouteArgs(args, host) {
  if (UNSUPPORTED_ROUTE_TYPES.includes(args[0])) {
    return { error: `ip: route type "${args[0]}" is not available in this lab.` };
  }
  const drop = DROP_TYPES.includes(args[0]) ? args[0] : null;
  if (drop !== null) {
    args = args.slice(1);
  }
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
  const spec = { dst: prefix.dst, prefixLen: prefix.prefixLen, via: null, dev: null, drop, table: MAIN_TABLE };
  let i = 1;
  while (i < args.length) {
    const key = args[i];
    i += 1;
    if (!['via', 'dev', 'table'].includes(key)) {
      return { error: `Error: either "to" is duplicate, or "${key}" is a garbage.` };
    }
    if (i >= args.length) {
      return { error: INCOMPLETE };
    }
    const value = args[i];
    i += 1;
    if (key === 'table') {
      if (value === LOCAL_TABLE || value === '255') {
        return { error: `ip: table "${value}" is not available in this lab.` };
      }
      spec.table = parseTable(value);
      if (spec.table === null) {
        return { error: `Error: argument "${value}" is wrong: "table" value is invalid` };
      }
    } else if (key === 'via') {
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
    const { dst, prefixLen, drop } = parsed.spec;
    return result('', [
      { type: 'mutate', command: verb },
      { type: 'ran', command: `ip-route-${verb}`, dst: formatPrefix(dst, prefixLen), drop },
    ]);
  }
  switch (outcome.error) {
    case 'EXISTS':
      return result('RTNETLINK answers: File exists');
    case 'NOT_FOUND':
      return result('RTNETLINK answers: No such process');
    case 'NO_TABLE':
      return result('Error: FIB table does not exist.');
    case 'INVALID_GATEWAY':
      return result('Error: Nexthop has invalid gateway.');
    case 'DROP_WITH_NEXTHOP':
      return result('Error: Gateway, device and multipath can not be specified for this route type.');
    case 'NO_DEVICE':
      return result('RTNETLINK answers: No such device');
    default:
      return result(`Cannot find device "${parsed.spec.dev}"`);
  }
}

/**
 * Handles `ip rule ...`.
 * @param {string[]} args - Arguments after "rule".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function ipRule(args, ctx) {
  const [sub, ...tail] = args;
  if (sub === undefined || abbrev(sub, 'show', 1) || abbrev(sub, 'list', 1) || sub === 'lst') {
    return tail.length === 0 ? ruleShow(ctx) : result('ip: "ip rule show" takes no filters in this lab.');
  }
  if (sub === 'help') {
    return result(RULE_USAGE);
  }
  if (abbrev(sub, 'add', 1)) {
    return ruleChange('add', tail, ctx);
  }
  if (abbrev(sub, 'delete', 1)) {
    return ruleChange('del', tail, ctx);
  }
  if (UNSUPPORTED_RULE.includes(sub)) {
    return result(`ip: "${sub}" is not available in this lab.`);
  }
  return result(`Command "${sub}" is unknown, try "ip rule help".`);
}

/**
 * Prints the rules in the order they are read.
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function ruleShow(ctx) {
  const local = { priority: 0, from: null, to: null, table: LOCAL_TABLE };
  // Unlike a route, a rule keeps the host bits it was written with.
  const selectorText = ({ ip, prefixLen }) => (prefixLen === 32 ? formatIp(ip) : formatCidr(ip, prefixLen));
  const lines = [local, ...getHost(ctx.network, ctx.hostName).rules].map(({ priority, from, to, table }) => {
    const source = from === null ? 'all' : selectorText(from);
    const target = to === null ? '' : ` to ${selectorText(to)}`;
    return `${priority}:\tfrom ${source}${target} lookup ${table}`;
  });
  return result(lines.join('\n'), [{ type: 'ran', command: 'ip-rule-show', dst: null }]);
}

/**
 * Reads the addresses a rule applies to.
 * @param {string} text - Text such as "10.40.2.0/24", "10.40.2.20" or "all".
 * @returns {{error: string}|{selector: (import('../engine/network.js').RuleSelector|null)}} Error text or the addresses (null for all).
 */
function parseSelector(text) {
  if (['all', 'any', 'default', '0/0'].includes(text)) {
    return { selector: null };
  }
  const selector = parseCidr(text.includes('/') ? text : `${text}/32`);
  if (selector === null) {
    return { error: `Error: any valid prefix is expected rather than "${text}".` };
  }
  return { selector: selector.prefixLen === 0 ? null : selector };
}

/**
 * Parses the arguments of `ip rule add|del`.
 * @param {string[]} args - Arguments after the subcommand.
 * @returns {{error: string}|{spec: {priority: (number|null), from: (import('../engine/network.js').RuleSelector|null), to: (import('../engine/network.js').RuleSelector|null), table: (string|null)}}}
 *   Error text or what was said of the rule, null for the rest.
 */
function parseRuleArgs(args) {
  const spec = { priority: null, from: null, to: null, table: null };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    const value = args[i + 1];
    const isPriority = ['priority', 'preference', 'order'].some((word) => abbrev(key, word, word === 'order' ? 5 : 4));
    if (UNSUPPORTED_SELECTORS.includes(key)) {
      return { error: `ip: "${key}" is not available in this lab.` };
    }
    if (!isPriority && !['from', 'to', 'table', 'lookup'].includes(key)) {
      return { error: `Error: argument "${key}" is wrong: Failed to parse rule type` };
    }
    if (value === undefined) {
      return { error: INCOMPLETE };
    }
    if (isPriority) {
      if (!/^\d+$/.test(value) || Number(value) > MAX_NUMBER) {
        return { error: `Error: argument "${value}" is wrong: preference value is invalid` };
      }
      spec.priority = Number(value);
    } else if (key === 'from' || key === 'to') {
      const parsed = parseSelector(value);
      if ('error' in parsed) {
        return parsed;
      }
      spec[key] = parsed.selector;
    } else {
      spec.table = parseTable(value);
      if (spec.table === null) {
        return { error: `Error: argument "${value}" is wrong: invalid table ID` };
      }
    }
  }
  if (spec.table === LOCAL_TABLE || spec.priority === 0) {
    return { error: 'ip: the rule of the "local" table cannot be changed in this lab.' };
  }
  return { spec };
}

/**
 * Handles `ip rule add|del`.
 * @param {string} verb - "add" or "del".
 * @param {string[]} args - Arguments after the subcommand.
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function ruleChange(verb, args, ctx) {
  if (args.length === 0) {
    return result(`"ip rule ${verb}" requires arguments.`);
  }
  const parsed = parseRuleArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  const host = getHost(ctx.network, ctx.hostName);
  const { spec } = parsed;
  const outcome = verb === 'add' ? addRule(host, { ...spec, table: spec.table ?? MAIN_TABLE }) : delRule(host, spec);
  if (outcome.ok) {
    return result('', [{ type: 'mutate', command: 'rule' }]);
  }
  return result(`RTNETLINK answers: ${outcome.error === 'EXISTS' ? 'File exists' : 'No such file or directory'}`);
}

/**
 * Parses the arguments of `ip route get`.
 * @param {string[]} args - Arguments after "get".
 * @returns {{error: string}|{dstIp: number, srcIp: (number|null), iif: (string|null)}} Error text, or the addresses of the packet and
 *   the interface it would come in through (null for what was not said).
 */
function parseGetArgs(args) {
  const parsed = { dstIp: null, srcIp: null, iif: null };
  for (let i = 0; i < args.length; i += 1) {
    const key = ['to', 'from', 'iif'].includes(args[i]) ? args[i] : null;
    if (key !== null) {
      i += 1;
      if (i >= args.length) {
        return { error: INCOMPLETE };
      }
    }
    if (key === 'iif') {
      parsed.iif = args[i];
    } else {
      const ip = parseIp(args[i]);
      if (ip === null) {
        return { error: `Error: inet address is expected rather than "${args[i]}".` };
      }
      parsed[key === 'from' ? 'srcIp' : 'dstIp'] = ip;
    }
  }
  return parsed.dstIp === null ? { error: 'need at least a destination address' } : parsed;
}

/**
 * Handles `ip route get <ip> [from <ip> iif <interface>]`. It only reads the tables of this machine: nothing is sent, so the
 * drawing gets a "lookup" with what the command knows and not the path of a packet. With `from` and `iif` it answers for a
 * packet of another machine that comes in through that interface.
 * @param {string[]} args - Arguments after "get".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function routeGet(args, ctx) {
  const parsed = parseGetArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  const { dstIp, srcIp, iif } = parsed;
  const host = getHost(ctx.network, ctx.hostName);
  if (iif !== null && findInterface(host, iif) === null) {
    return result(`Cannot find device "${iif}"`);
  }
  const isOwnSource = srcIp !== null && isLocalAddress(host, srcIp);
  // The kernel refuses a packet that comes in without a source, or with one of the addresses of the machine.
  if (iif !== null && (srcIp === null || isOwnSource)) {
    return result('RTNETLINK answers: Invalid argument');
  }
  const dstText = formatIp(dstIp);
  const local = isLocalAddress(host, dstIp);
  // It cannot send with an address that is not its own.
  const isImpossible = iif === null && srcIp !== null && !isOwnSource;
  if (iif !== null && !local && !findInterface(host, iif).forward) {
    return result('RTNETLINK answers: No route to host');
  }
  const ownSource = sourceFor(host, dstIp);
  const selected = local || isImpossible ? null : selectRoute(host, dstIp, srcIp ?? ownSource);
  const route = selected === null ? null : selected.route;
  let failure = null;
  if (route === null) {
    failure = 'net_unreachable_local';
  } else if (route.drop !== null) {
    failure = DROP_FAILURES[route.drop];
  }
  const from = srcIp === null ? '' : ` from ${formatIp(srcIp)}`;
  const uid = iif === null ? ' uid 0' : '';
  const cache = iif === null ? '' : ` iif ${iif}`;
  const effects = [
    {
      type: 'lookup',
      host: ctx.hostName,
      local,
      dev: route === null ? null : route.dev,
      via: route === null || route.via === null ? null : formatIp(route.via),
      failure,
    },
    { type: 'ran', command: 'ip-route-get', dst: dstText, src: srcIp === null ? null : formatIp(srcIp) },
  ];
  if (local) {
    const source = srcIp === null ? ` src ${dstText}` : ' table local';
    return result(`local ${dstText}${from} dev lo${source}${uid}\n    cache <local>${cache}`, effects);
  }
  if (route === null || route.drop !== null) {
    return result(`RTNETLINK answers: ${LOCAL_ERRORS[failure]}`, effects);
  }
  const via = route.via !== null ? ` via ${formatIp(route.via)}` : '';
  const table = selected.table === MAIN_TABLE ? '' : ` table ${selected.table}`;
  const src = srcIp === null ? ` src ${formatIp(ownSource)}` : '';
  return result(`${dstText}${from}${via} dev ${route.dev}${table}${src}${uid}\n    cache${cache}`, effects);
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

/** Trace outcome that tells the same as the answer of `ip route get`, by type of the route that throws the packet away. */
const DROP_FAILURES = {
  blackhole: 'blackhole_local',
  prohibit: 'prohibited_local',
  unreachable: 'route_unreachable_local',
};

const ICMP_MESSAGES = {
  host_unreachable: 'Destination Host Unreachable',
  net_unreachable: 'Destination Net Unreachable',
  ttl_exceeded: 'Time to live exceeded',
  prohibited: 'Packet filtered',
  route_unreachable: 'Destination Host Unreachable',
};

/** What `ping` makes of a "Permission denied": it takes it for a broadcast address. */
const PING_DENIED = 'ping: Do you want to ping broadcast? Then -b. If not, check your local firewall rules';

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
  // Lost without any error: the text does not say where, so the drawing must not either.
  const silent = !outcome.ok && !Object.hasOwn(LOCAL_ERRORS, outcome.request.outcome) && !outcome.errorHeard;
  const effects = [
    { type: 'animate', request: outcome.request, reply: outcome.reply, ok: outcome.ok, silent, initialTtl: INITIAL_TTL },
    { type: 'ran', command: 'ping', dst: formatIp(dstIp), ok: outcome.ok },
  ];
  if (Object.hasOwn(LOCAL_ERRORS, outcome.request.outcome)) {
    const isDenied = outcome.request.outcome === 'prohibited_local';
    return result(isDenied ? PING_DENIED : `ping: connect: ${LOCAL_ERRORS[outcome.request.outcome]}`, effects);
  }

  const sent = parsed.count === null ? 4 : parsed.count;
  const random = createRandom(dstIp ^ hashString(ctx.hostName) ^ (sent << 8));
  const lines = [`PING ${target} (${target}) 56(84) bytes of data.`];

  if (outcome.ok) {
    const links = (outcome.request.hops.length - 1) + (outcome.reply.hops.length - 1);
    const ttl = replyTtl(ctx, outcome, PACKET_TTL);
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

  if (outcome.errorHeard) {
    const { reporter } = outcome.request;
    for (let seq = 1; seq <= sent; seq += 1) {
      lines.push(`From ${reporter.ip} icmp_seq=${seq} ${ICMP_MESSAGES[outcome.request.outcome]}`);
    }
  }
  lines.push(...pingFooter(parsed.count === null, target));
  const elapsed = (sent - 1) * 1000 + 20 + Math.floor(random() * 60);
  const errors = outcome.errorHeard ? `+${sent} errors, ` : '';
  lines.push(`${sent} packets transmitted, 0 received, ${errors}100% packet loss, time ${elapsed}ms`);
  return result(lines.join('\n'), effects);
}

/**
 * Parses the arguments of `traceroute [-n] [-m max_ttl] host`. `argc` in the messages is the
 * position of the offending word, counted from 1 after the command name.
 * @param {string[]} args - Arguments after "traceroute".
 * @returns {{error: string}|{numeric: boolean, maxTtl: number, target: string, argc: number}} Error
 *   text or the parsed options (`argc` is the position of the destination).
 */
function parseTracerouteArgs(args) {
  let numeric = false;
  let maxTtl = DEFAULT_MAX_TTL;
  let target = null;
  let argc = 0;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '-n') {
      numeric = true;
    } else if (arg.startsWith('-m')) {
      let value = arg.slice(2);
      if (value === '') {
        i += 1;
        if (i >= args.length) {
          return { error: `Option \`-m' (argc ${i}) requires an argument: \`-m max_ttl'` };
        }
        value = args[i];
      }
      if (!/^\d+$/.test(value)) {
        return { error: `Cannot handle \`-m' option with arg \`${value}' (argc ${i + 1})` };
      }
      maxTtl = Number(value);
      if (maxTtl < 1) {
        return { error: 'first hop out of range' };
      }
      if (maxTtl > MAX_TTL_LIMIT) {
        return { error: `max hops cannot be more than ${MAX_TTL_LIMIT}` };
      }
    } else if (arg.startsWith('-') && arg.length > 1) {
      return { error: `Bad option \`${arg}' (argc ${i + 1})` };
    } else if (target === null) {
      target = arg;
      argc = i + 1;
    } else {
      return { error: `Extra arg \`${arg}' (position 2, argc ${i + 1})` };
    }
  }
  if (target === null) {
    return { error: TRACEROUTE_USAGE };
  }
  return { numeric, maxTtl, target, argc };
}

/**
 * Names a router or destination as `traceroute` does: the name its address resolves to and the
 * address, or the address alone.
 * @param {import('../engine/network.js').Network} network - The network.
 * @param {string} ip - Address that answered (IP text).
 * @param {boolean} numeric - True with `-n`: no names.
 * @returns {string} "R1 (10.0.1.1)" or "10.0.1.1".
 */
function hopName(network, ip, numeric) {
  if (numeric) {
    return ip;
  }
  // Only the loopback addresses belong to no interface.
  const owner = findHostByIp(network, parseIp(ip));
  return `${owner === null ? 'localhost' : owner.host.name} (${ip})`;
}

/**
 * Handles `traceroute`.
 * @param {string[]} args - Arguments after "traceroute".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runTraceroute(args, ctx) {
  const parsed = parseTracerouteArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  const { numeric, maxTtl, target, argc } = parsed;
  const dstIp = resolveHost(ctx.network, target);
  if (dstIp === null) {
    return result([
      `${target}: Name or service not known`,
      `Cannot handle "host" cmdline arg \`${target}' on position 1 (argc ${argc})`,
    ].join('\n'));
  }

  const probe = probePath(ctx.network, ctx.hostName, dstIp);
  const { request } = probe;
  const dstText = formatIp(dstIp);
  const heard = hopAnswers(ctx.network, dstIp, probe);
  const effects = [
    traceEffect(probe, heard, maxTtl),
    { type: 'ran', command: 'traceroute', dst: dstText },
  ];
  const lines = [`traceroute to ${target} (${dstText}), ${maxTtl} hops max, 60 byte packets`];
  if (Object.hasOwn(LOCAL_ERRORS, request.outcome)) {
    lines.push(`connect: ${LOCAL_ERRORS[request.outcome]}`);
    return result(lines.join('\n'), effects);
  }

  const last = heard[heard.length - 1];
  // The trace is over when the destination or an error answers; otherwise traceroute keeps asking.
  const finished = Boolean(last) && (last.error !== undefined || request.outcome === 'delivered');
  const random = createRandom(dstIp ^ hashString(ctx.hostName));
  let silent = 0;
  for (let ttl = 1; ttl <= maxTtl && !(finished && ttl > heard.length); ttl += 1) {
    const number = String(ttl).padStart(2);
    const answer = heard[ttl - 1];
    if (!answer) {
      lines.push(`${number}  * * *`);
      silent += 1;
      if (silent === SILENT_HOPS_LIMIT) {
        lines.push('^C');
        break;
      }
    } else {
      silent = 0;
      const flag = answer.error === undefined ? '' : TRACEROUTE_ERROR_FLAGS[answer.error];
      // "Host unreachable" only comes once ARP gives up, about three seconds later.
      const time = () => {
        const ms = answer.error === 'host_unreachable' ? 3000 + random() * 60 : 0.25 + ttl * 0.14 + random() * 0.1;
        return `  ${ms.toFixed(3)} ms${flag}`;
      };
      lines.push(`${number}  ${hopName(ctx.network, answer.ip, numeric)}${time()}${time()}${time()}`);
    }
  }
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
