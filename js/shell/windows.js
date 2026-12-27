/**
 * Windows dialect of the console: parses a command line, calls the engine and formats the output
 * like `ipconfig`, `route`, `ping`, `tracert` and `netsh` do in `cmd`. This is the only module that knows
 * Windows syntax and output formats. Its output is translated, as real Windows is, so it follows
 * the language the game is in when the command runs.
 * @module shell/windows
 */

import {
  parseIp,
  formatIp,
  prefixMask,
  broadcastAddress,
  comparePrefix,
  hasHostBits,
} from '../engine/ip.js';
import {
  getHost,
  findInterface,
  findInterfaceByIp,
  interfaceIp,
  addAddress,
  delAddress,
  addRoute,
  delRoute,
  ping,
  probePath,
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
  SILENT_HOPS_LIMIT,
  hopAnswers,
  replyTtl,
  traceEffect,
} from './common.js';

/** @typedef {import('./common.js').ShellResult} ShellResult */
/** @typedef {import('./common.js').ShellContext} ShellContext */

/** Interface number Windows gives to the first adapter; the next ones follow. */
const FIRST_INTERFACE_NUMBER = 12;
/** Interface number of the loopback. */
const LOOPBACK_NUMBER = 1;
const RULE = '='.repeat(75);
/** Column widths of `route print`: destination, netmask, gateway, interface and metric. */
const ROUTE_WIDTHS = [17, 17, 17, 17, 7];
const METRIC_GATEWAY = 26;
const METRIC_ON_LINK = 281;
const METRIC_LOOPBACK = 331;
/** Metric of an Ethernet adapter, already included in the route metrics above. */
const METRIC_INTERFACE = 25;
/** Lines of `netsh ... show interface <name>` that matter here: the title and the forwarding state. */
const NETSH_USEFUL_LINES = [1, 14];
/** What ssh prints when the machine at the other end loses the address used to enter it. */
export const CONNECTION_LOST = 'client_loop: send disconnect: Connection reset';
/** TTL Windows puts in the packets it sends. */
export const PACKET_TTL = 128;
const DEFAULT_PING_COUNT = 4;
const DEFAULT_MAX_HOPS = 30;
/** Highest value accepted by `tracert -h`. */
const MAX_HOPS_LIMIT = 255;

/** String keys of the ICMP errors as `ping` reports them, by trace outcome. */
const PING_ERROR_KEYS = {
  net_unreachable: 'win.ping.netUnreachable',
  host_unreachable: 'win.ping.hostUnreachable',
  ttl_exceeded: 'win.ping.ttlExpired',
  // Checked on Windows 11: it uses the same text for "prohibited" as for a router without a route.
  prohibited: 'win.ping.netUnreachable',
  route_unreachable: 'win.ping.hostUnreachable',
};

/** String keys of the ICMP errors as `tracert` reports them, by trace outcome. */
const TRACERT_ERROR_KEYS = {
  net_unreachable: 'win.tracert.netUnreachable',
  host_unreachable: 'win.tracert.hostUnreachable',
  prohibited: 'win.tracert.netUnreachable',
  route_unreachable: 'win.tracert.hostUnreachable',
};

/**
 * Prompt of this dialect. Inside an ssh session it says which machine the console is on.
 * @param {string} hostName - Host the console is on.
 * @param {boolean} remote - True inside an ssh session.
 * @returns {string} Prompt text.
 */
export function prompt(hostName, remote) {
  return remote ? `admin@${hostName} C:\\Users\\admin>` : 'C:\\Users\\admin>';
}

/**
 * Executes one command line in the console host. Command names and options are case-insensitive.
 * @param {string} line - Text typed by the player.
 * @param {ShellContext} ctx - Network and console host.
 * @returns {ShellResult} Output text and side effects.
 */
export function execute(line, ctx) {
  const tokens = splitWords(line);
  if (tokens.length === 0) {
    return result('');
  }
  const [command, ...args] = tokens;
  switch (command.toLowerCase()) {
    case 'ipconfig':
      return runIpconfig(args, ctx);
    case 'route':
      return runRoute(args, ctx);
    case 'ping':
      return runPing(args, ctx);
    case 'tracert':
      return runTracert(args, ctx);
    case 'netsh':
      return runNetsh(args, ctx);
    case 'ssh':
      return runSsh(args, ctx);
    case 'exit':
      return runExit(ctx, (ip) => `Connection to ${ip} closed.`);
    case 'cls':
      return result('', [{ type: 'clear' }]);
    case 'help':
      return result(t('win.help'));
    default:
      return result(t('win.unknownCommand', { command }));
  }
}

/**
 * Handles `ipconfig [/all]`.
 * @param {string[]} args - Arguments after "ipconfig".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runIpconfig(args, ctx) {
  const all = args.length === 1 && ['/all', '-all'].includes(args[0].toLowerCase());
  if (args.length > 0 && !all) {
    return result(t('win.ipconfig.badArguments'));
  }
  const host = getHost(ctx.network, ctx.hostName);
  const defaultRoute = host.routes.find((route) => route.prefixLen === 0);
  const lines = ['', t('win.ipconfig.title'), ''];
  host.interfaces.forEach((iface, i) => {
    lines.push('', t('win.ipconfig.adapter', { name: iface.name }), '');
    if (all) {
      const mac = macAddress(ctx.network, host, i).replaceAll(':', '-').toUpperCase();
      lines.push(`${t('win.ipconfig.mac')}${mac}`);
    }
    const hasGateway = defaultRoute !== undefined && defaultRoute.dev === iface.name && defaultRoute.via !== null;
    for (const { ip, prefixLen } of iface.addresses) {
      lines.push(`${t('win.ipconfig.ipv4')}${formatIp(ip)}`, `${t('win.ipconfig.mask')}${formatIp(prefixMask(prefixLen))}`);
    }
    lines.push(`${t('win.ipconfig.gateway')}${hasGateway ? formatIp(defaultRoute.via) : ''}`);
  });
  return result(lines.join('\n'), [{ type: 'ran', command: 'ip-addr', dst: null }]);
}

/**
 * Handles `netsh interface ipv4 show|set interface ...` and `netsh interface ipv4 add|set|delete address ...`, the only
 * parts of `netsh` in this lab.
 * @param {string[]} args - Arguments after "netsh".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runNetsh(args, ctx) {
  if (args.length === 0 || args.some((arg) => ['?', '/?', 'help'].includes(arg.toLowerCase()))) {
    return result(t('win.netsh.usage'));
  }
  const [area, protocol, verb, object, ...rest] = args.map((arg) => arg.toLowerCase());
  const inArea = ['interface', 'int'].includes(area) && ['ipv4', 'ip'].includes(protocol);
  if (inArea && ['add', 'set', 'delete'].includes(verb) && ['address', 'addr'].includes(object)) {
    return netshAddress(verb, rest, ctx);
  }
  if (!inArea || !['show', 'set'].includes(verb) || !['interface', 'int', 'interfaces'].includes(object)) {
    return result(t('win.netsh.unknownCommand', { command: args.join(' ') }));
  }
  const host = getHost(ctx.network, ctx.hostName);
  return verb === 'show' ? netshShow(rest, host) : netshSet(rest, host);
}

/**
 * Mask Windows assumes when none is given: the one of the old address classes.
 * @param {number} ip - Address.
 * @returns {number} Prefix length.
 */
function classPrefix(ip) {
  const first = ip >>> 24;
  if (first < 128) {
    return 8;
  }
  return first < 192 ? 16 : 24;
}

/**
 * Handles `netsh interface ipv4 add|set|delete address <name> ...`. "set" leaves the interface with that address only and,
 * unless a gateway is given, without a default route.
 * @param {string} verb - "add", "set" or "delete".
 * @param {string[]} args - Arguments after "address", in lower case.
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function netshAddress(verb, args, ctx) {
  /** Tags in the order their values are taken when they are written without them. */
  const order = {
    add: ['name', 'address', 'mask', 'gateway'],
    set: ['name', 'source', 'address', 'mask', 'gateway'],
    delete: ['name', 'address', 'gateway'],
  }[verb];
  const values = {};
  for (const arg of args) {
    const split = arg.indexOf('=');
    const typed = split === -1 ? order.find((tag) => values[tag] === undefined) : arg.slice(0, split);
    const tag = typed === 'addr' ? 'address' : typed;
    if (tag === undefined || ![...order, 'store', 'gwmetric'].includes(tag)) {
      return result(t('win.netsh.badArgument', { argument: tag === undefined ? arg : tag }));
    }
    values[tag] = arg.slice(split + 1);
    // An address that carries its prefix length leaves no room for the mask.
    if (tag === 'address' && values.address.includes('/')) {
      values.mask ??= '';
    }
  }
  const badValue = (tag) => result(t('win.netsh.badValue', { value: values[tag], tag }));
  if (values.name === undefined || (values.address === undefined && values.gateway === undefined)) {
    return result(t('win.netsh.missing'));
  }
  const host = getHost(ctx.network, ctx.hostName);
  const iface = netshInterface(values.name, host);
  if (iface === null) {
    return result(t('win.netsh.unknownInterface'));
  }
  if (values.source !== undefined && values.source !== 'static') {
    return badValue('source');
  }
  let ip = null;
  let prefixLen = null;
  if (values.address !== undefined) {
    const [ipText, lengthText] = values.address.split('/');
    ip = parseIp(ipText);
    if (ip === null || (lengthText !== undefined && !/^([1-9]|[12]\d|3[0-2])$/.test(lengthText))) {
      return badValue('address');
    }
    const mask = values.mask ? parseIp(values.mask) : null;
    prefixLen = classPrefix(ip);
    if (lengthText !== undefined) {
      prefixLen = Number(lengthText);
    } else if (values.mask) {
      prefixLen = mask === null ? null : maskLength(mask);
    }
    if (!prefixLen) {
      return badValue('mask');
    }
    // The first and the last address of a network belong to no machine.
    if (verb !== 'delete' && prefixLen < 31 && (!hasHostBits(ip, prefixLen) || broadcastAddress(ip, prefixLen) === ip)) {
      return result(t('win.netsh.invalidAddress'));
    }
  }
  const noGateway = values.gateway === undefined || values.gateway === 'none' || values.gateway === 'all';
  const gateway = noGateway ? null : parseIp(values.gateway);
  if (!noGateway && gateway === null) {
    return badValue('gateway');
  }

  const isDefault = (route) => route.prefixLen === 0 && route.dev === iface.name && route.via !== null;
  if (verb === 'delete') {
    const hasIp = ip === null || iface.addresses.some((address) => address.ip === ip);
    const doomed = values.gateway === undefined ? [] : host.routes.filter((route) => isDefault(route) && (noGateway || route.via === gateway));
    if (!hasIp || (gateway !== null && doomed.length === 0)) {
      return result(t('win.netsh.notFound'));
    }
    host.routes = host.routes.filter((route) => !doomed.includes(route));
    if (ip !== null) {
      delAddress(host, iface.name, ip, null);
    }
    return result('', [{ type: 'mutate', command: 'address' }]);
  }

  if (verb === 'add') {
    // Unlike Linux, Windows does not take the same address twice, not even with another mask.
    if (ip !== null && findInterfaceByIp(host, ip) !== null) {
      return result(t('win.netsh.exists'));
    }
    if (ip !== null) {
      addAddress(host, iface.name, { ip, prefixLen, broadcast: true });
    }
  } else {
    if (ip === null) {
      return result(t('win.netsh.missing'));
    }
    const owner = findInterfaceByIp(host, ip);
    if (owner !== null && owner !== iface) {
      return result(t('win.netsh.exists'));
    }
    const old = iface.addresses.filter((address) => address.ip !== ip || address.prefixLen !== prefixLen);
    addAddress(host, iface.name, { ip, prefixLen, broadcast: true });
    old.forEach((address) => delAddress(host, iface.name, address.ip, address.prefixLen));
    host.routes = host.routes.filter((route) => !isDefault(route));
  }
  if (gateway !== null) {
    addRoute(ctx.network, ctx.hostName, { dst: 0, prefixLen: 0, via: gateway, dev: iface.name }, 'replace');
  }
  return result('', [{ type: 'mutate', command: 'address' }]);
}

/**
 * Finds the interface named in a `netsh` command.
 * @param {string} text - Name or number, in lower case, with or without quotes and the `interface=` or `name=` tag.
 * @param {import('../engine/network.js').Host} host - Host that owns the interfaces.
 * @returns {import('../engine/network.js').Interface|null} The interface, or null when there is none.
 */
function netshInterface(text, host) {
  const name = text.replace(/^(interface|name)=/, '').replaceAll('"', '');
  return host.interfaces.find((iface, i) => iface.name === name || String(FIRST_INTERFACE_NUMBER + i) === name) || null;
}

/**
 * Handles `netsh interface ipv4 show interface [name]`: the list of interfaces or the settings of one.
 * @param {string[]} args - Arguments after "interface", in lower case.
 * @param {import('../engine/network.js').Host} host - Host the console is on.
 * @returns {ShellResult} Output and effects.
 */
function netshShow(args, host) {
  if (args.length === 0) {
    const row = (number, metric, mtu, name) => (
      `${String(number).padStart(3)}  ${String(metric).padStart(10)}  ${String(mtu).padStart(10)}  connected     ${name}`
    );
    const lines = [
      '',
      t('win.netsh.listColumns'),
      '---  ----------  ----------  ------------  ---------------------------',
      row(LOOPBACK_NUMBER, 75, 4294967295, 'Loopback Pseudo-Interface 1'),
      ...host.interfaces.map((iface, i) => row(FIRST_INTERFACE_NUMBER + i, METRIC_INTERFACE, 1500, iface.name)),
      '',
    ];
    return result(lines.join('\n'));
  }
  const iface = netshInterface(args[0], host);
  if (iface === null) {
    return result(t('win.netsh.unknownInterface'));
  }
  const position = host.interfaces.indexOf(iface);
  const output = t('win.netsh.interface', {
    name: iface.name,
    luid: `ethernet_${32768 + position}`,
    number: FIRST_INTERFACE_NUMBER + position,
    metric: METRIC_INTERFACE,
    forwarding: iface.forward ? 'enabled' : 'disabled',
  });
  const dimmed = output.split('\n').map((line, i) => i).filter((i) => !NETSH_USEFUL_LINES.includes(i));
  return result(output, [{ type: 'dim', lines: dimmed }]);
}

/**
 * Handles `netsh interface ipv4 set interface <name> [forwarding=]enabled|disabled [store=active|persistent]`.
 * @param {string[]} args - Arguments after "interface", in lower case.
 * @param {import('../engine/network.js').Host} host - Host the console is on.
 * @returns {ShellResult} Output and effects.
 */
function netshSet(args, host) {
  if (args.length === 0) {
    return result(t('win.netsh.missing'));
  }
  const iface = netshInterface(args[0], host);
  if (iface === null) {
    return result(t('win.netsh.unknownInterface'));
  }
  let enabled = null;
  for (const arg of args.slice(1)) {
    const [tag, value] = arg.includes('=') ? arg.split('=') : ['forwarding', arg];
    // The lab has no reboots, so how long the setting lasts changes nothing.
    const accepted = { forwarding: ['enabled', 'disabled'], store: ['active', 'persistent'] }[tag];
    if (accepted === undefined) {
      return result(t('win.netsh.badArgument', { argument: tag }));
    }
    if (!accepted.includes(value)) {
      return result(t('win.netsh.badValue', { value, tag }));
    }
    if (tag === 'forwarding') {
      enabled = value === 'enabled';
    }
  }
  const changed = enabled !== null && setForwarding(host, enabled, [iface]);
  return result(t('win.netsh.ok'), changed ? [{ type: 'mutate', command: 'forward' }] : []);
}

/**
 * Handles `route ...`.
 * @param {string[]} args - Arguments after "route".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runRoute(args, ctx) {
  const rest = [];
  for (const arg of args) {
    const option = arg.toLowerCase();
    // -p (persistent) and -4 (IPv4 only) change nothing in this lab.
    if (option === '-p' || option === '-4') {
      continue;
    }
    if (option.startsWith('-')) {
      return badArgument(arg);
    }
    rest.push(arg);
  }
  if (rest.length === 0) {
    return result(t('win.route.usage'));
  }
  const [verb, ...tail] = rest;
  switch (verb.toLowerCase()) {
    case 'print':
      return routePrint(tail, ctx);
    case 'add':
      return routeSet('add', tail, ctx);
    case 'change':
      return routeSet('change', tail, ctx);
    case 'delete':
      return routeDelete(tail, ctx);
    default:
      return badArgument(verb);
  }
}

/**
 * Result for an argument `route` does not understand.
 * @param {string} argument - The argument, as typed.
 * @returns {ShellResult} Error output.
 */
function badArgument(argument) {
  return result(t('win.route.badArgument', { argument }));
}

/**
 * Builds the rows of the routing table as Windows lists it: the routes of the host plus the ones
 * Windows creates by itself for the loopback, each own address, broadcast and multicast.
 * @param {import('../engine/network.js').Host} host - The host.
 * @returns {{dst: number, prefixLen: number, via: (number|null), ip: number, metric: number, automatic: boolean}[]}
 *   Rows in display order; `ip` is the address of the interface the route leaves through and `automatic`
 *   marks the rows that only Windows lists, which do not matter in the lab.
 */
function routeRows(host) {
  const rows = [];
  const onLink = (dst, prefixLen, ip, metric) => {
    rows.push({ dst, prefixLen, via: null, ip, metric, automatic: true });
  };
  const loopback = parseIp('127.0.0.1');
  const multicast = parseIp('224.0.0.0');
  const broadcast = parseIp('255.255.255.255');
  onLink(parseIp('127.0.0.0'), 8, loopback, METRIC_LOOPBACK);
  onLink(loopback, 32, loopback, METRIC_LOOPBACK);
  onLink(parseIp('127.255.255.255'), 32, loopback, METRIC_LOOPBACK);
  onLink(multicast, 4, loopback, METRIC_LOOPBACK);
  onLink(broadcast, 32, loopback, METRIC_LOOPBACK);
  for (const iface of host.interfaces) {
    for (const { ip, prefixLen } of iface.addresses) {
      onLink(ip, 32, ip, METRIC_ON_LINK);
      onLink(broadcastAddress(ip, prefixLen), 32, ip, METRIC_ON_LINK);
    }
    if (iface.addresses.length > 0) {
      onLink(multicast, 4, iface.addresses[0].ip, METRIC_ON_LINK);
      onLink(broadcast, 32, iface.addresses[0].ip, METRIC_ON_LINK);
    }
  }
  for (const route of host.routes) {
    rows.push({
      dst: route.dst,
      prefixLen: route.prefixLen,
      via: route.via,
      ip: route.src ?? interfaceIp(host, findInterface(host, route.dev)),
      metric: route.via === null ? METRIC_ON_LINK : METRIC_GATEWAY,
      automatic: false,
    });
  }
  // The sort is stable: rows with the same prefix keep the order above (loopback first).
  return rows.sort((a, b) => comparePrefix(a.dst, a.prefixLen, b.dst, b.prefixLen));
}

/**
 * Turns a `route print` destination pattern (with * and ?) into a regular expression.
 * @param {string} pattern - Pattern as typed.
 * @returns {RegExp} Expression that matches the whole destination text.
 */
function patternRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replaceAll('*', '.*').replaceAll('?', '.')}$`);
}

/**
 * Handles `route print [pattern]`.
 * @param {string[]} args - Arguments after "print".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function routePrint(args, ctx) {
  if (args.length > 1) {
    return badArgument(args[1]);
  }
  const host = getHost(ctx.network, ctx.hostName);
  const match = args.length === 1 ? patternRegExp(args[0]) : null;
  const rows = routeRows(host).filter((row) => match === null || match.test(formatIp(row.dst)));

  /** Lines of the automatic rows, shown greyed out so that the useful ones stand out. */
  const dimmed = [];
  const lines = [RULE, t('win.route.interfaceList')];
  host.interfaces.forEach((iface, i) => {
    const number = String(FIRST_INTERFACE_NUMBER + i).padStart(3);
    lines.push(`${number}...${macAddress(ctx.network, host, i).replaceAll(':', ' ')} ......${iface.name}`);
  });
  lines.push(
    `${String(LOOPBACK_NUMBER).padStart(3)}${'.'.repeat(27)}Software Loopback Interface 1`,
    RULE,
    '',
    t('win.route.tableTitle'),
    RULE,
    t('win.route.active'),
  );
  if (rows.length === 0) {
    lines.push(t('win.route.none'));
  } else {
    lines.push(t('win.route.columns'));
    for (const row of rows) {
      const cells = [
        formatIp(row.dst),
        formatIp(prefixMask(row.prefixLen)),
        // Windows puts "On-link" one column to the left of an address.
        row.via === null ? `${t('win.route.onLink').padStart(ROUTE_WIDTHS[2] - 1)} ` : formatIp(row.via),
        formatIp(row.ip),
        String(row.metric),
      ];
      if (row.automatic) {
        dimmed.push(lines.length);
      }
      lines.push(cells.map((cell, i) => cell.padStart(ROUTE_WIDTHS[i])).join(''));
    }
  }
  lines.push(RULE, t('win.route.persistent'), t('win.route.none'));
  return result(lines.join('\n'), [
    { type: 'dim', lines: dimmed },
    { type: 'ran', command: 'ip-route-show', dst: null },
  ]);
}

/**
 * Returns the prefix length of a netmask.
 * @param {number} mask - Netmask as an unsigned 32-bit value.
 * @returns {number|null} Length 0..32, or null when the ones of the mask are not contiguous.
 */
function maskLength(mask) {
  for (let length = 0; length <= 32; length += 1) {
    if (prefixMask(length) === mask) {
      return length;
    }
  }
  return null;
}

/**
 * Parses what follows `route add|change|delete`: a destination and then, optionally, `mask <mask>`,
 * a gateway, `metric <n>` and `if <n>`.
 * @param {string[]} args - Arguments after the verb.
 * @returns {{error: string}|{badMask: true}|{dst: number, prefixLen: number, hasMask: boolean, gateway: (number|null), ifNumber: (number|null)}}
 *   Error text, a mask that does not fit the destination, or the parsed values (`prefixLen` is 32 without a mask).
 */
function parseRouteArgs(args) {
  if (args.length === 0) {
    return { error: t('win.route.usage') };
  }
  const dst = parseIp(args[0]);
  if (dst === null) {
    return { error: t('win.route.badArgument', { argument: args[0] }) };
  }
  const spec = { dst, prefixLen: 32, hasMask: false, gateway: null, ifNumber: null };
  for (let i = 1; i < args.length; i += 1) {
    const key = args[i].toLowerCase();
    if (key === 'mask' || key === 'metric' || key === 'if') {
      i += 1;
      const value = args[i];
      if (value === undefined) {
        return { error: t('win.route.usage') };
      }
      if (key === 'mask') {
        const mask = parseIp(value);
        if (mask === null) {
          return { error: t('win.route.badArgument', { argument: value }) };
        }
        const length = maskLength(mask);
        if (length === null) {
          return { badMask: true };
        }
        spec.prefixLen = length;
        spec.hasMask = true;
      } else if (!/^\d+$/.test(value)) {
        return { error: t('win.route.badArgument', { argument: value }) };
      } else if (key === 'if') {
        spec.ifNumber = Number(value);
      }
    } else if (spec.gateway === null) {
      spec.gateway = parseIp(args[i]);
      if (spec.gateway === null) {
        return { error: t('win.route.badGatewayAddress', { argument: args[i] }) };
      }
    } else {
      return { error: t('win.route.badArgument', { argument: args[i] }) };
    }
  }
  if (hasHostBits(spec.dst, spec.prefixLen)) {
    return { badMask: true };
  }
  return spec;
}

/**
 * Result of a route change that could not be made.
 * @param {string} failureKey - String key of the sentence that says which operation failed.
 * @param {string} reasonKey - String key of the reason.
 * @returns {ShellResult} Error output.
 */
function routeFailure(failureKey, reasonKey) {
  return result(t(failureKey, { reason: t(reasonKey) }));
}

/**
 * Handles `route add` and `route change`. A gateway that is one of the machine's own addresses
 * means an on-link route on that interface.
 * @param {string} verb - "add" or "change".
 * @param {string[]} args - Arguments after the verb.
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function routeSet(verb, args, ctx) {
  const failureKey = verb === 'add' ? 'win.route.addFailed' : 'win.route.changeFailed';
  const parsed = parseRouteArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  if ('badMask' in parsed) {
    return routeFailure(failureKey, 'win.route.badMask');
  }
  const { dst, prefixLen, gateway, ifNumber } = parsed;
  if (gateway === null) {
    return result(t('win.route.usage'));
  }
  const host = getHost(ctx.network, ctx.hostName);
  const own = findInterfaceByIp(host, gateway) ?? undefined;
  let dev = null;
  if (ifNumber !== null) {
    const iface = host.interfaces[ifNumber - FIRST_INTERFACE_NUMBER];
    if (iface === undefined || (own !== undefined && own !== iface)) {
      return routeFailure(failureKey, 'win.route.badGateway');
    }
    dev = iface.name;
  }
  const spec = { dst, prefixLen, via: own === undefined ? gateway : null, dev: own === undefined ? dev : own.name };
  const existing = host.routes.find((route) => route.dst === dst && route.prefixLen === prefixLen);
  if (verb === 'change' && existing === undefined) {
    return routeFailure(failureKey, 'win.route.notFound');
  }
  const mode = verb === 'add' ? 'add' : 'replace';
  const outcome = addRoute(ctx.network, ctx.hostName, spec, mode);
  if (outcome.ok) {
    return result(t('win.route.ok'), [{ type: 'mutate', command: mode }]);
  }
  if (outcome.error !== 'EXISTS') {
    return routeFailure(failureKey, 'win.route.badGateway');
  }
  const same = existing.via === spec.via && (spec.via !== null || existing.dev === spec.dev);
  // Real Windows would keep both routes; the engine holds one per prefix, so the game says so itself.
  return same ? routeFailure(failureKey, 'win.route.exists') : result(t('win.route.conflict'));
}

/**
 * Handles `route delete <net> [mask <mask>] [gateway]`. Without a mask, every route to that
 * destination address goes.
 * @param {string[]} args - Arguments after "delete".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function routeDelete(args, ctx) {
  const parsed = parseRouteArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  if ('badMask' in parsed) {
    return routeFailure('win.route.deleteFailed', 'win.route.badMask');
  }
  const { dst, prefixLen, hasMask, gateway } = parsed;
  const host = getHost(ctx.network, ctx.hostName);
  const matches = host.routes.filter((route) => route.dst === dst
    && (!hasMask || route.prefixLen === prefixLen)
    && (gateway === null || (route.via ?? route.src ?? interfaceIp(host, findInterface(host, route.dev))) === gateway));
  if (matches.length === 0) {
    return routeFailure('win.route.deleteFailed', 'win.route.notFound');
  }
  for (const route of matches) {
    delRoute(ctx.network, ctx.hostName, { dst: route.dst, prefixLen: route.prefixLen });
  }
  return result(t('win.route.ok'), [{ type: 'mutate', command: 'del' }]);
}

/**
 * Parses the arguments of `ping [-n N] <ip>`.
 * @param {string[]} args - Arguments after "ping".
 * @returns {{error: string}|{count: number, target: string}} Error text or the parsed options.
 */
function parsePingArgs(args) {
  let count = DEFAULT_PING_COUNT;
  let target = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.toLowerCase() === '-n') {
      i += 1;
      const value = args[i];
      if (value === undefined) {
        return { error: t('win.ping.needValue', { option: arg }) };
      }
      count = Number(value);
      if (!/^\d+$/.test(value) || count < 1 || count > PING_COUNT_LIMIT) {
        return { error: t('win.ping.badCount', { option: arg, max: PING_COUNT_LIMIT }) };
      }
    } else if (arg.startsWith('-') || target !== null) {
      return { error: t('win.ping.badOption', { option: arg }) };
    } else {
      target = arg;
    }
  }
  if (target === null) {
    return { error: t('win.ping.noTarget') };
  }
  return { count, target };
}

/**
 * Handles `ping`.
 * @param {string[]} args - Arguments after "ping".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runPing(args, ctx) {
  const parsed = parsePingArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  const { count, target } = parsed;
  const dstIp = parseIp(target);
  if (dstIp === null) {
    return result(t('win.ping.unknownHost', { target }));
  }

  const outcome = ping(ctx.network, ctx.hostName, dstIp);
  // Lost without any error: the text does not say where, so the drawing must not either.
  const silent = !outcome.ok && outcome.request.outcome !== 'net_unreachable_local' && !outcome.errorHeard;
  const effects = [
    { type: 'animate', request: outcome.request, reply: outcome.reply, ok: outcome.ok, silent, initialTtl: PACKET_TTL },
    { type: 'ran', command: 'ping', dst: formatIp(dstIp), ok: outcome.ok },
  ];
  const lines = ['', t('win.ping.header', { target })];
  /** Round trip times in ms of the echo replies that came back. */
  const times = [];
  /** Answers of any kind: Windows counts an ICMP error as a packet received. */
  let received = 0;

  if (outcome.ok) {
    const ttl = replyTtl(ctx, outcome, PACKET_TTL);
    const random = createRandom(dstIp ^ hashString(ctx.hostName) ^ (count << 8));
    for (let i = 0; i < count; i += 1) {
      const ms = random() < 0.2 ? 1 : 0;
      times.push(ms);
      const time = t(ms === 0 ? 'win.ping.timeBelow' : 'win.ping.timeOne');
      lines.push(t('win.ping.reply', { ip: formatIp(dstIp), time, ttl }));
    }
    received = count;
  } else if (outcome.request.outcome === 'net_unreachable_local') {
    lines.push(...Array(count).fill(t('win.ping.transmitFailed')));
  } else if (outcome.errorHeard) {
    const errorKey = PING_ERROR_KEYS[outcome.request.outcome];
    lines.push(...Array(count).fill(t(errorKey, { ip: outcome.request.reporter.ip })));
    received = count;
  } else {
    // Dropped on the way, or the reply or the error was lost: silence.
    lines.push(...Array(count).fill(t('win.timeout')));
  }

  const lost = count - received;
  lines.push(
    '',
    t('win.ping.statistics', { target }),
    t('win.ping.packets', { sent: count, received, lost, percent: Math.round((100 * lost) / count) }),
  );
  if (times.length > 0) {
    const average = Math.floor(times.reduce((sum, ms) => sum + ms, 0) / times.length);
    lines.push(
      t('win.ping.times'),
      t('win.ping.summary', { min: Math.min(...times), max: Math.max(...times), average }),
    );
  }
  return result(lines.join('\n'), effects);
}

/**
 * Parses the arguments of `tracert [-d] [-h N] <ip>`.
 * @param {string[]} args - Arguments after "tracert".
 * @returns {{error: string}|{maxHops: number, target: string}} Error text or the parsed options.
 */
function parseTracertArgs(args) {
  let maxHops = DEFAULT_MAX_HOPS;
  let target = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const option = arg.toLowerCase();
    if (option === '-h') {
      i += 1;
      const value = args[i] ?? '';
      maxHops = Number(value);
      if (!/^\d+$/.test(value) || maxHops < 1 || maxHops > MAX_HOPS_LIMIT) {
        return { error: t('win.tracert.badValue', { option: arg }) };
      }
    } else if (option === '-d') {
      // Do not resolve addresses to names: the lab has no names to resolve.
      continue;
    } else if (arg.startsWith('-') || target !== null) {
      return { error: t('win.tracert.badOption', { option: arg }) };
    } else {
      target = arg;
    }
  }
  if (target === null) {
    return { error: t('win.tracert.usage') };
  }
  return { maxHops, target };
}

/**
 * Handles `tracert`.
 * @param {string[]} args - Arguments after "tracert".
 * @param {ShellContext} ctx - Shell context.
 * @returns {ShellResult} Output and effects.
 */
function runTracert(args, ctx) {
  const parsed = parseTracertArgs(args);
  if ('error' in parsed) {
    return result(parsed.error);
  }
  const { maxHops, target } = parsed;
  const dstIp = parseIp(target);
  if (dstIp === null) {
    return result(t('win.tracert.unknownHost', { target }));
  }

  const probe = probePath(ctx.network, ctx.hostName, dstIp);
  const { request } = probe;
  const heard = hopAnswers(ctx.network, dstIp, probe);
  const effects = [
    traceEffect(probe, heard, maxHops),
    { type: 'ran', command: 'tracert', dst: formatIp(dstIp) },
  ];
  const lines = ['', t('win.tracert.header', { target, hops: maxHops }), ''];
  const done = ['', t('win.tracert.done')];
  if (request.outcome === 'net_unreachable_local') {
    lines.push(`  1  ${t('win.tracert.generalFailure')}`, ...done);
    return result(lines.join('\n'), effects);
  }

  const last = heard[heard.length - 1];
  // The trace is over when the destination or an error answers; otherwise tracert keeps asking.
  const finished = Boolean(last) && (last.error !== undefined || request.outcome === 'delivered');
  const random = createRandom(dstIp ^ hashString(ctx.hostName));
  const column = () => (random() < 0.2 ? '1 ms' : '<1 ms').padStart(9);
  let silent = 0;
  for (let ttl = 1; ttl <= maxHops && !(finished && ttl > heard.length); ttl += 1) {
    const number = String(ttl).padStart(3);
    const answer = heard[ttl - 1];
    if (!answer) {
      lines.push(`${number}     *        *        *     ${t('win.timeout')}`);
      silent += 1;
      if (silent === SILENT_HOPS_LIMIT) {
        lines.push('^C');
        return result(lines.join('\n'), effects);
      }
    } else {
      silent = 0;
      lines.push(answer.error === undefined
        ? `${number}${column()}${column()}${column()}  ${answer.ip} `
        : `${number}  ${answer.ip} ${t(TRACERT_ERROR_KEYS[answer.error])}`);
    }
  }
  lines.push(...done);
  return result(lines.join('\n'), effects);
}
