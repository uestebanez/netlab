/**
 * Network model built from a level definition: hosts, interfaces, L2 segments and
 * routing tables, plus route table operations and the hop-by-hop packet path.
 * This module knows nothing about the DOM or about command syntax and can be
 * imported from Node as well as from the browser.
 * @module engine/network
 */

import {
  parseIp,
  parseCidr,
  parsePrefix,
  formatIp,
  networkAddress,
  contains,
  comparePrefix,
} from './ip.js';

/** Initial TTL of every simulated packet. */
export const INITIAL_TTL = 64;

/** Safety bound on the number of hops walked by a single trace. */
const MAX_TRACE_STEPS = 80;

/**
 * An address of an interface.
 * @typedef {Object} InterfaceAddress
 * @property {number} ip - The address, as an unsigned 32-bit integer.
 * @property {number} prefixLen - Prefix length of its network.
 * @property {boolean} broadcast - True when it was set with its broadcast address (only `ip addr` shows it).
 */

/**
 * A network interface of a host.
 * @typedef {Object} Interface
 * @property {string} name - Device name ("eth0").
 * @property {InterfaceAddress[]} addresses - Its addresses, oldest first (none at all is possible).
 * @property {string} segment - Id of the segment (L2 link) the interface is attached to.
 * @property {boolean} forward - True when packets that arrive here for other hosts are passed on. Linux has one switch per host, Windows one per interface.
 */

/**
 * A routing table entry. Addresses are unsigned 32-bit integers.
 * @typedef {Object} Route
 * @property {number} dst - Network address of the destination prefix (0 for default).
 * @property {number} prefixLen - Prefix length 0..32 (0 is the default route).
 * @property {number|null} via - Gateway address, or null for a direct (on-link) route.
 * @property {string} dev - Egress device name.
 * @property {string} proto - "kernel" for connected routes, "boot" for routes added by hand.
 * @property {string} scope - "link" for on-link routes, "global" for routes with a gateway.
 * @property {number|null} src - Preferred source address, or null.
 */

/**
 * A machine of the lab: an end host or a router.
 * @typedef {Object} Host
 * @property {string} name - Host name ("A", "R1").
 * @property {Interface[]} interfaces - Network interfaces, without the loopback.
 * @property {Route[]} routes - Routing table, connected routes included.
 */

/**
 * An L2 link (a LAN). Membership is explicit: it lives in the interfaces' `segment` field.
 * @typedef {Object} Segment
 * @property {string} id - Segment id.
 * @property {string} label - Subnet label shown in the drawing.
 */

/**
 * The whole simulated network. Plain data only, so it can be cloned with JSON.
 * @typedef {Object} Network
 * @property {Segment[]} segments - All segments.
 * @property {Host[]} hosts - All hosts.
 */

/**
 * One step of a packet path.
 * @typedef {Object} Hop
 * @property {string} host - Name of the host visited.
 * @property {string|null} inIface - Interface the packet arrived on (null at the origin).
 * @property {string|null} outIface - Interface the packet left on (null when it stopped here or was delivered).
 * @property {string|null} nextHop - Next hop IP text, when a route was used.
 * @property {number} ttl - TTL the packet had when it arrived at this host.
 */

/**
 * Outcome of a packet trace.
 * @typedef {Object} TraceResult
 * @property {string} outcome - "delivered" | "net_unreachable_local" | "net_unreachable" | "host_unreachable" | "ttl_exceeded" | "dropped".
 * @property {Hop[]} hops - Hosts visited, origin first. The last hop is where the packet stopped.
 * @property {{host: string, ip: string}|null} reporter - Who sends the ICMP error and from which IP (null when none).
 * @property {number} ttlLeft - TTL when the trace ended.
 */

/**
 * Result of a simulated ping (request path plus reply path).
 * @typedef {Object} PingResult
 * @property {boolean} ok - True when the request was delivered and the reply came back.
 * @property {string|null} srcIp - Source IP chosen by the origin, or null when there is no route.
 * @property {TraceResult} request - Path of the echo request.
 * @property {TraceResult|null} reply - Path of the echo reply, or null when the request was not delivered.
 * @property {boolean} errorHeard - True when somebody reports an ICMP error and it gets back to the origin.
 */

/**
 * Result of a route table change.
 * @typedef {Object} RouteChangeResult
 * @property {boolean} ok - True when the table was changed.
 * @property {string} [error] - "EXISTS" | "NOT_FOUND" | "INVALID_GATEWAY" | "NO_DEVICE" | "UNKNOWN_DEVICE" when not ok.
 */

/**
 * Result of an address change.
 * @typedef {Object} AddressChangeResult
 * @property {boolean} ok - True when the addresses were changed.
 * @property {string} [error] - "EXISTS" | "NOT_FOUND" | "UNKNOWN_DEVICE" when not ok.
 */

/**
 * Description of a route to add or delete.
 * @typedef {Object} RouteSpec
 * @property {number} dst - Network address of the prefix.
 * @property {number} prefixLen - Prefix length 0..32.
 * @property {number|null} [via] - Gateway address, if any.
 * @property {string|null} [dev] - Device name, if any.
 */

/**
 * A goal of a level.
 * @typedef {Object} Goal
 * @property {string} type - "ping", "noPing", "noLoop", "routeExists", "routeAbsent", "addressExists", "addressAbsent", "maxStaticRoutes", "forwardingOff", "commandRun", "all" (every one of its `goals` holds) or "maskTried" (a mask between `min` and `max` was chosen in the mask control).
 * @property {string|string[]} [command] - Command that must have run successfully in this level: "ip-addr", "ip-route-show", "ip-route-get", "tracert", "traceroute", "ping", "ssh" or "exit", or a list of which any one is enough (commandRun). Unlike the other goals it looks at what the player typed, not at the network state.
 * @property {string} [dst] - Prefix text, "default" or CIDR (routeExists, routeAbsent); for commandRun, the destination IP the command must have targeted (optional).
 * @property {boolean} [constraint] - True when the goal is a condition that must stay true (shown apart, ticked from the start).
 * @property {number} [max] - Maximum number of non-kernel routes on `host` (maxStaticRoutes); longest prefix that counts (maskTried).
 * @property {Goal[]} [goals] - Goals that share one line of text (all).
 * @property {number} [min] - Shortest prefix that counts (maskTried).
 * @property {string} [from] - Origin host (ping, noPing, noLoop).
 * @property {string|string[]} [to] - Destination IP text (ping, noPing); for noLoop it may also be a list, and a packet to none of them may end in a routing loop.
 * @property {string[]} [via] - Hosts that must be on the request path (ping).
 * @property {string[]} [notVia] - Hosts that must not be on the request path (ping).
 * @property {string} [host] - Host the goal looks at (routeExists, routeAbsent, addressExists, addressAbsent, maxStaticRoutes, forwardingOff).
 * @property {string} [address] - Address with its mask, "10.0.1.10/24" (addressExists, addressAbsent). With another mask it is another address.
 * @property {boolean} [only] - True when it must be the only address of the host (addressExists).
 * @property {string} [gateway] - Gateway IP text: the route must go through it (routeExists), or only a route to `dst` through this gateway counts as present, so correcting it is as good as deleting it (routeAbsent).
 */

/**
 * A level definition as stored in levels/<id>.json.
 * @typedef {Object} Level
 * @property {string} id - Level id.
 * @property {string} title - Level title (Spanish).
 * @property {string} console - Name of the host whose console the player uses.
 * @property {{id: string, label: string, from: number[], to: number[]}[]} segments - Segments with drawing coordinates.
 * @property {{name: string, pos: number[], forward: boolean, hidden?: boolean, connectedRoutes?: boolean, interfaces: {name: string, address?: string, segment: string}[], routes: string[]}[]} hosts - Hosts. `connectedRoutes: false` starts the host without the routes of its own networks, as if someone had deleted them. A `hidden` host is drawn as "???" until it is discovered.
 *   An interface without `address` starts without one.
 * @property {{title: string, body: string}[]} intro - Intro cards (basic HTML bodies).
 * @property {Goal[]} goals - Goals; all must hold.
 * @property {string[]} goalText - Spanish text of each goal.
 * @property {import('../ui/mask-lab.js').MaskLabData} [maskLab] - Shows the mask control under the goals, with these addresses.
 * @property {string} hint - Spanish hint.
 * @property {string} outro - Spanish closing sentence.
 * @property {{text: string, waiting: string, done: string[]}} [task] - What the player is trying to do in the story:
 *   the task, why it is stuck and what happens, line by line, when the goals are met.
 * @property {string} [logTitle] - Small title over the text of the log in the victory card ("Registro recuperado" by default).
 * @property {number} optimal - Minimum number of state-changing commands (unused by the game).
 * @property {boolean} [optional] - True for tutorial levels the player may skip (the intro then offers "Ir al <next group tab>").
 */

/**
 * Parses a static route written like the arguments of `ip route add`.
 * @param {string} text - Text such as "default via 10.0.1.1" or "10.0.2.0/24 dev eth0".
 * @returns {RouteSpec} Parsed specification.
 * @throws {Error} When the text is not a valid route.
 */
function parseRouteText(text) {
  const tokens = text.trim().split(/\s+/);
  const prefix = parsePrefix(tokens[0]);
  if (!prefix.ok) {
    throw new Error(`invalid route "${text}"`);
  }
  const spec = { dst: prefix.dst, prefixLen: prefix.prefixLen, via: null, dev: null };
  for (let i = 1; i < tokens.length; i += 2) {
    const key = tokens[i];
    const value = tokens[i + 1];
    if (value === undefined) {
      throw new Error(`invalid route "${text}"`);
    }
    if (key === 'via') {
      const ip = parseIp(value);
      if (ip === null) {
        throw new Error(`invalid gateway in route "${text}"`);
      }
      spec.via = ip;
    } else if (key === 'dev') {
      spec.dev = value;
    } else {
      throw new Error(`unknown keyword "${key}" in route "${text}"`);
    }
  }
  return spec;
}

/**
 * Builds the simulated network of a level: hosts, interfaces, implicit connected
 * routes and the level's static routes.
 * @param {Level} level - Level definition.
 * @returns {Network} A fresh network, independent of the level object.
 * @throws {Error} When the level data is inconsistent.
 */
export function createNetwork(level) {
  const segments = level.segments.map((s) => ({ id: s.id, label: s.label }));
  /** @type {Network} */
  const network = { segments, hosts: [] };

  for (const def of level.hosts) {
    /** @type {Host} */
    const host = { name: def.name, interfaces: [], routes: [] };
    for (const ifDef of def.interfaces) {
      const parsed = ifDef.address === undefined ? null : parseCidr(ifDef.address);
      if (parsed === null && ifDef.address !== undefined) {
        throw new Error(`level ${level.id}: host ${def.name}: invalid address "${ifDef.address}"`);
      }
      if (!segments.some((s) => s.id === ifDef.segment)) {
        throw new Error(`level ${level.id}: host ${def.name}: unknown segment "${ifDef.segment}"`);
      }
      const iface = { name: ifDef.name, addresses: [], segment: ifDef.segment, forward: Boolean(def.forward) };
      host.interfaces.push(iface);
      if (parsed !== null) {
        assignAddress(host, iface, { ip: parsed.ip, prefixLen: parsed.prefixLen, broadcast: true });
      }
    }
    if (def.connectedRoutes === false) {
      host.routes = [];
    }
    network.hosts.push(host);
  }

  for (const def of level.hosts) {
    for (const text of def.routes || []) {
      const result = addRoute(network, def.name, parseRouteText(text), 'add');
      if (!result.ok) {
        throw new Error(`level ${level.id}: host ${def.name}: cannot add route "${text}" (${result.error})`);
      }
    }
  }
  return network;
}

/**
 * Deep-copies a network (used for undo snapshots).
 * @param {Network} network - Network to copy.
 * @returns {Network} Independent copy.
 */
export function cloneNetwork(network) {
  return JSON.parse(JSON.stringify(network));
}

/**
 * Finds a host by name.
 * @param {Network} network - The network.
 * @param {string} name - Host name.
 * @returns {Host} The host.
 * @throws {Error} When no host has that name.
 */
export function getHost(network, name) {
  const host = network.hosts.find((h) => h.name === name);
  if (host === undefined) {
    throw new Error(`unknown host "${name}"`);
  }
  return host;
}

/**
 * Finds an interface of a host by device name.
 * @param {Host} host - The host.
 * @param {string} name - Device name ("eth0").
 * @returns {Interface|null} The interface, or null when it does not exist.
 */
export function findInterface(host, name) {
  return host.interfaces.find((i) => i.name === name) || null;
}

/**
 * Address a host signs with when it sends through an interface: the oldest one of that interface or, when it has none,
 * the first one of the machine.
 * @param {Host} host - The host.
 * @param {Interface} iface - Interface of that host.
 * @returns {number|null} The address, or null when the machine has none.
 */
export function interfaceIp(host, iface) {
  const all = [...iface.addresses, ...host.interfaces.flatMap((other) => other.addresses)];
  return all.length === 0 ? null : all[0].ip;
}

/**
 * Finds the interface of a host that has an address.
 * @param {Host} host - The host.
 * @param {number} ip - Address to look for.
 * @returns {Interface|null} The interface, or null when the address is not one of its own.
 */
export function findInterfaceByIp(host, ip) {
  return host.interfaces.find((iface) => iface.addresses.some((address) => address.ip === ip)) || null;
}

/**
 * Tells whether two addresses with mask name the same network.
 * @param {InterfaceAddress} a - One address.
 * @param {InterfaceAddress} b - The other one.
 * @returns {boolean} True when both the network and the mask are equal.
 */
function sameNetwork(a, b) {
  return a.prefixLen === b.prefixLen && networkAddress(a.ip, a.prefixLen) === networkAddress(b.ip, b.prefixLen);
}

/**
 * Gives an address to an interface, with the route to its network that the kernel adds by itself. There is no such route
 * for a /32, nor a second one for another address of a network the interface is already in.
 * @param {Host} host - Host that owns the interface (modified in place).
 * @param {Interface} iface - The interface.
 * @param {InterfaceAddress} address - The address.
 * @returns {void}
 */
function assignAddress(host, iface, address) {
  if (address.prefixLen < 32 && !iface.addresses.some((other) => sameNetwork(other, address))) {
    host.routes.push({
      dst: networkAddress(address.ip, address.prefixLen),
      prefixLen: address.prefixLen,
      via: null,
      dev: iface.name,
      proto: 'kernel',
      scope: 'link',
      src: address.ip,
    });
  }
  iface.addresses.push(address);
}

/**
 * Adds an address to an interface. The same address with another mask counts as a different one, as in Linux.
 * @param {Host} host - Host to change (modified in place).
 * @param {string} dev - Interface name.
 * @param {InterfaceAddress} address - Address to add.
 * @returns {AddressChangeResult} Success, or the error code.
 */
export function addAddress(host, dev, address) {
  const iface = findInterface(host, dev);
  if (iface === null) {
    return { ok: false, error: 'UNKNOWN_DEVICE' };
  }
  if (iface.addresses.some((other) => other.ip === address.ip && other.prefixLen === address.prefixLen)) {
    return { ok: false, error: 'EXISTS' };
  }
  assignAddress(host, iface, address);
  return { ok: true };
}

/**
 * Removes an address from an interface, with the route of its network unless another address is still in it. As in the
 * kernel, an interface left without addresses also loses every route that leaves through it.
 * @param {Host} host - Host to change (modified in place).
 * @param {string} dev - Interface name.
 * @param {number} ip - Address to remove.
 * @param {number|null} prefixLen - Its prefix length, or null to remove the first one with that ip.
 * @returns {AddressChangeResult} Success, or the error code.
 */
export function delAddress(host, dev, ip, prefixLen) {
  const iface = findInterface(host, dev);
  if (iface === null) {
    return { ok: false, error: 'UNKNOWN_DEVICE' };
  }
  const index = iface.addresses.findIndex((other) => other.ip === ip && (prefixLen === null || other.prefixLen === prefixLen));
  if (index === -1) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  const [removed] = iface.addresses.splice(index, 1);
  if (iface.addresses.length === 0) {
    host.routes = host.routes.filter((route) => route.dev !== dev);
    return { ok: true };
  }
  const route = host.routes.findIndex((r) => r.proto === 'kernel' && r.dev === dev
    && r.prefixLen === removed.prefixLen && r.dst === networkAddress(removed.ip, removed.prefixLen));
  if (route !== -1) {
    const heir = iface.addresses.find((other) => sameNetwork(other, removed));
    if (heir === undefined) {
      host.routes.splice(route, 1);
    } else {
      host.routes[route].src = heir.ip;
    }
  }
  return { ok: true };
}

/**
 * Tells whether a host has an address with exactly the given mask.
 * @param {Network} network - The network.
 * @param {string} hostName - Host to inspect.
 * @param {string} addressText - Address with mask, such as "10.0.1.10/24".
 * @returns {boolean} True when one of its interfaces has it.
 */
export function hasAddress(network, hostName, addressText) {
  const wanted = parseCidr(addressText);
  return wanted !== null && getHost(network, hostName).interfaces.some((iface) => (
    iface.addresses.some((address) => address.ip === wanted.ip && address.prefixLen === wanted.prefixLen)));
}

/**
 * Tells whether an address belongs to the host itself (its interfaces or the loopback 127.0.0.0/8).
 * @param {Host} host - The host.
 * @param {number} ip - Address to test.
 * @returns {boolean} True when packets for ip are delivered locally.
 */
export function isLocalAddress(host, ip) {
  return findInterfaceByIp(host, ip) !== null || contains(parseIp('127.0.0.0'), 8, ip);
}

/**
 * Finds the host and interface that own an address.
 * @param {Network} network - The network.
 * @param {number} ip - Address to look for.
 * @returns {{host: Host, iface: Interface}|null} The owner, or null when nobody has that address.
 */
export function findHostByIp(network, ip) {
  for (const host of network.hosts) {
    const iface = findInterfaceByIp(host, ip);
    if (iface !== null) {
      return { host, iface };
    }
  }
  return null;
}

/**
 * Longest prefix match over the host's routes.
 * @param {Host} host - The host whose table is searched.
 * @param {number} dstIp - Destination address.
 * @returns {Route|null} The winning route, or null when nothing matches.
 */
export function lookupRoute(host, dstIp) {
  let best = null;
  for (const route of host.routes) {
    if (!contains(route.dst, route.prefixLen, dstIp)) {
      continue;
    }
    if (best === null || route.prefixLen > best.prefixLen) {
      best = route;
    }
  }
  return best;
}

/**
 * Returns the routes of a host in display order: default first, then by address ascending.
 * @param {Host} host - The host.
 * @returns {Route[]} A sorted copy of the table.
 */
export function sortedRoutes(host) {
  return host.routes.slice().sort((a, b) => comparePrefix(a.dst, a.prefixLen, b.dst, b.prefixLen));
}

/**
 * Chooses the source address a host uses to reach a destination.
 * @param {Host} host - The sending host.
 * @param {number} dstIp - Destination address.
 * @returns {number|null} Source address, or null when there is no route or the machine has no address.
 */
export function sourceFor(host, dstIp) {
  if (isLocalAddress(host, dstIp)) {
    return dstIp;
  }
  const route = lookupRoute(host, dstIp);
  if (route === null) {
    return null;
  }
  if (route.src !== null) {
    return route.src;
  }
  const iface = findInterface(host, route.dev);
  return iface === null ? null : interfaceIp(host, iface);
}

/**
 * Chooses the address a router signs its ICMP errors with. Like Linux by default, it is the one of the interface the
 * error leaves through on its way to the sender, so the same router always shows the same address to the same sender.
 * @param {Host} router - Host that sends the error.
 * @param {number|null} senderIp - Source address of the packet that failed.
 * @param {string} inIface - Interface the packet came in through: its address is used when there is no way back.
 * @returns {number} Source address of the error.
 */
export function errorSource(router, senderIp, inIface) {
  const chosen = senderIp === null ? null : sourceFor(router, senderIp);
  return chosen === null ? interfaceIp(router, findInterface(router, inIface)) : chosen;
}

/**
 * Validates a gateway like the kernel does: it must be reachable through an on-link
 * route (a route without gateway), optionally restricted to one device, and must not
 * be one of the host's own addresses.
 * @param {Host} host - The host adding the route.
 * @param {number} via - Gateway address.
 * @param {string|null} dev - Device requested by the user, or null to infer it.
 * @returns {string|null} Device the gateway is reached through, or null when invalid.
 */
function resolveGateway(host, via, dev) {
  if (findInterfaceByIp(host, via) !== null) {
    return null;
  }
  let best = null;
  for (const route of host.routes) {
    if (route.via !== null) {
      continue;
    }
    if (dev !== null && route.dev !== dev) {
      continue;
    }
    if (!contains(route.dst, route.prefixLen, via)) {
      continue;
    }
    if (best === null || route.prefixLen > best.prefixLen) {
      best = route;
    }
  }
  return best === null ? null : best.dev;
}

/**
 * Finds the index of the route with the given prefix.
 * @param {Host} host - The host.
 * @param {number} dst - Network address.
 * @param {number} prefixLen - Prefix length.
 * @returns {number} Index into host.routes, or -1.
 */
function findRouteIndex(host, dst, prefixLen) {
  return host.routes.findIndex((r) => r.dst === dst && r.prefixLen === prefixLen);
}

/**
 * Adds (or replaces) a route in a host's table, applying the kernel's validation.
 * @param {Network} network - The network (modified in place).
 * @param {string} hostName - Host whose table changes.
 * @param {RouteSpec} spec - Route to add.
 * @param {string} mode - "add" (fails if the prefix exists) or "replace" (add or overwrite).
 * @returns {RouteChangeResult} Success, or the error code.
 */
export function addRoute(network, hostName, spec, mode) {
  const host = getHost(network, hostName);
  const via = spec.via === undefined ? null : spec.via;
  let dev = spec.dev === undefined ? null : spec.dev;
  if (dev !== null && findInterface(host, dev) === null) {
    return { ok: false, error: 'UNKNOWN_DEVICE' };
  }
  if (via === null && dev === null) {
    return { ok: false, error: 'NO_DEVICE' };
  }
  let scope = 'link';
  if (via !== null) {
    const gatewayDev = resolveGateway(host, via, dev);
    if (gatewayDev === null) {
      return { ok: false, error: 'INVALID_GATEWAY' };
    }
    dev = gatewayDev;
    scope = 'global';
  }
  const index = findRouteIndex(host, spec.dst, spec.prefixLen);
  if (index !== -1) {
    if (mode !== 'replace') {
      return { ok: false, error: 'EXISTS' };
    }
    host.routes.splice(index, 1);
  }
  host.routes.push({
    dst: spec.dst,
    prefixLen: spec.prefixLen,
    via,
    dev,
    proto: 'boot',
    scope,
    src: null,
  });
  return { ok: true };
}

/**
 * Deletes a route from a host's table. If spec carries a gateway or a device,
 * they must match the stored route.
 * @param {Network} network - The network (modified in place).
 * @param {string} hostName - Host whose table changes.
 * @param {RouteSpec} spec - Route to delete.
 * @returns {RouteChangeResult} Success, or the error code.
 */
export function delRoute(network, hostName, spec) {
  const host = getHost(network, hostName);
  const dev = spec.dev === undefined ? null : spec.dev;
  const via = spec.via === undefined ? null : spec.via;
  if (dev !== null && findInterface(host, dev) === null) {
    return { ok: false, error: 'UNKNOWN_DEVICE' };
  }
  const index = findRouteIndex(host, spec.dst, spec.prefixLen);
  if (index === -1) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  const route = host.routes[index];
  if ((via !== null && route.via !== via) || (dev !== null && route.dev !== dev)) {
    return { ok: false, error: 'NOT_FOUND' };
  }
  host.routes.splice(index, 1);
  return { ok: true };
}

/**
 * Tells whether a host has a route with exactly the given destination prefix.
 * @param {Network} network - The network.
 * @param {string} hostName - Host to inspect.
 * @param {string} prefixText - "default" or a prefix such as "10.0.2.0/24".
 * @param {string} [gatewayText] - When given, the route must also go through this gateway IP.
 * @returns {boolean} True when such a route exists.
 */
export function hasRoute(network, hostName, prefixText, gatewayText) {
  const prefix = parsePrefix(prefixText);
  if (!prefix.ok) {
    return false;
  }
  const host = getHost(network, hostName);
  const index = findRouteIndex(host, prefix.dst, prefix.prefixLen);
  if (index === -1) {
    return false;
  }
  return gatewayText === undefined || host.routes[index].via === parseIp(gatewayText);
}

/**
 * Tells whether a host works as a router: every one of its interfaces forwards.
 * @param {Host} host - Host asked about.
 * @returns {boolean} True when it passes on the packets of others, whichever interface they arrive on.
 */
export function isForwarding(host) {
  return host.interfaces.every((iface) => iface.forward);
}

/**
 * Turns forwarding on or off in some interfaces of a host.
 * @param {Host} host - Host to change.
 * @param {boolean} enabled - Whether it passes on packets that are not for it.
 * @param {Interface[]} [interfaces] - Interfaces of that host to change (all of them by default).
 * @returns {boolean} True when something changed.
 */
export function setForwarding(host, enabled, interfaces = host.interfaces) {
  const changing = interfaces.filter((iface) => iface.forward !== enabled);
  for (const iface of changing) {
    iface.forward = enabled;
  }
  return changing.length > 0;
}

/**
 * Finds the neighbour that answers ARP for an address on the segment of an interface.
 * @param {Network} network - The network.
 * @param {Host} sender - The host that asks.
 * @param {Interface} egress - Interface the request leaves through.
 * @param {number} ip - Address being resolved.
 * @returns {{host: Host, iface: Interface}|null} The host that owns the address on that segment, or null.
 */
function findNeighbour(network, sender, egress, ip) {
  for (const host of network.hosts) {
    if (host === sender) {
      continue;
    }
    for (const iface of host.interfaces) {
      if (iface.segment === egress.segment && iface.addresses.some((address) => address.ip === ip)) {
        return { host, iface };
      }
    }
  }
  return null;
}

/**
 * Follows a packet hop by hop from a host towards a destination address.
 * @param {Network} network - The network.
 * @param {string} fromName - Name of the sending host.
 * @param {number} dstIp - Destination address.
 * @returns {TraceResult} Hops visited and how the trace ended.
 */
export function trace(network, fromName, dstIp) {
  const origin = getHost(network, fromName);
  const srcIp = sourceFor(origin, dstIp);
  /** @type {Hop[]} */
  const hops = [];
  let current = origin;
  let inIface = null;
  let ttl = INITIAL_TTL;

  /**
   * Builds the final result from the current state of the walk.
   * @param {string} outcome - Outcome code.
   * @param {{host: string, ip: string}|null} reporter - Sender of the ICMP error, if any.
   * @returns {TraceResult} The result.
   */
  const finish = (outcome, reporter) => ({
    outcome,
    hops,
    reporter,
    ttlLeft: hops[hops.length - 1].ttl,
  });

  for (let step = 0; step < MAX_TRACE_STEPS; step += 1) {
    /** @type {Hop} */
    const hop = { host: current.name, inIface, outIface: null, nextHop: null, ttl };
    hops.push(hop);

    if (isLocalAddress(current, dstIp)) {
      return finish('delivered', null);
    }
    const isFirstHop = hops.length === 1;
    if (!isFirstHop) {
      // Its own packet comes back in a loop: Linux drops what arrives with one of its addresses as source.
      if (srcIp !== null && isLocalAddress(current, srcIp)) {
        return finish('dropped', null);
      }
      if (!findInterface(current, inIface).forward) {
        return finish('dropped', null);
      }
      ttl -= 1;
      if (ttl <= 0) {
        return finish('ttl_exceeded', { host: current.name, ip: formatIp(errorSource(current, srcIp, inIface)) });
      }
    }

    const route = lookupRoute(current, dstIp);
    // A machine without any address has nothing to sign the packet with.
    if (route === null || (isFirstHop && srcIp === null)) {
      if (isFirstHop) {
        return finish('net_unreachable_local', null);
      }
      return finish('net_unreachable', { host: current.name, ip: formatIp(errorSource(current, srcIp, inIface)) });
    }

    const nextHopIp = route.via !== null ? route.via : dstIp;
    const egress = findInterface(current, route.dev);
    hop.outIface = egress.name;
    hop.nextHop = formatIp(nextHopIp);

    const neighbour = findNeighbour(network, current, egress, nextHopIp);
    if (neighbour === null) {
      const ip = isFirstHop ? interfaceIp(current, egress) : errorSource(current, srcIp, inIface);
      return finish('host_unreachable', { host: current.name, ip: formatIp(ip) });
    }
    current = neighbour.host;
    inIface = neighbour.iface.name;
  }

  hops[hops.length - 1].ttl = 0;
  return finish('ttl_exceeded', { host: current.name, ip: formatIp(interfaceIp(current, current.interfaces[0])) });
}

/**
 * Simulates one echo request and its reply. It succeeds only when the request is
 * delivered and the reply (sent from the destination host to the request's source
 * address) is delivered too.
 * @param {Network} network - The network.
 * @param {string} fromName - Name of the pinging host.
 * @param {number} dstIp - Destination address.
 * @returns {PingResult} Request path, reply path and overall success.
 */
export function ping(network, fromName, dstIp) {
  const origin = getHost(network, fromName);
  const src = sourceFor(origin, dstIp);
  const request = trace(network, fromName, dstIp);
  const srcText = src === null ? null : formatIp(src);
  if (request.outcome !== 'delivered') {
    // The error is a packet of its own: without a way back, the origin hears nothing.
    const { reporter } = request;
    const errorHeard = reporter !== null && trace(network, reporter.host, src).outcome === 'delivered';
    return { ok: false, srcIp: srcText, request, reply: null, errorHeard };
  }
  const destinationHost = request.hops[request.hops.length - 1].host;
  const reply = trace(network, destinationHost, src);
  return { ok: reply.outcome === 'delivered', srcIp: srcText, request, reply, errorHeard: false };
}

/**
 * Follows a packet like trace() does and tells, for every host on its path, whether an answer from
 * that host would reach the sender, which is what a tool that asks each router in turn gets to see.
 * An answer is a packet of its own, sent from that host to the source address the sender used, so it
 * needs its own way back.
 * @param {Network} network - The network.
 * @param {string} fromName - Name of the sending host.
 * @param {number} dstIp - Destination address.
 * @returns {{request: TraceResult, answers: boolean[], replies: (TraceResult|null)[]}} Path of the packet and, for every
 *   entry of request.hops, whether an answer from that host gets back (always true for the sender itself) and the path
 *   of that answer (null for the sender itself).
 */
export function probePath(network, fromName, dstIp) {
  const src = sourceFor(getHost(network, fromName), dstIp);
  const request = trace(network, fromName, dstIp);
  const replies = request.hops.map((hop, i) => (i === 0 ? null : trace(network, hop.host, src)));
  const answers = replies.map((reply) => reply === null || reply.outcome === 'delivered');
  return { request, answers, replies };
}
