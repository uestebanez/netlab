/**
 * IPv4 and CIDR helpers. Addresses are handled as unsigned 32-bit integers
 * (plain JavaScript numbers). This module has no DOM dependency and can be
 * imported from Node as well as from the browser.
 * @module engine/ip
 */

/**
 * Result of parsing a route prefix.
 * @typedef {Object} PrefixParseResult
 * @property {boolean} ok - True when the prefix is valid.
 * @property {number} [dst] - Network address (unsigned 32-bit) when ok.
 * @property {number} [prefixLen] - Prefix length 0..32 when ok.
 * @property {string} [error] - "invalid" (not a prefix) or "host_bits" (host bits set) when not ok.
 */

/**
 * Parses a dotted-quad IPv4 address.
 * @param {string} text - Text such as "10.0.1.10".
 * @returns {number|null} Unsigned 32-bit value, or null when the text is not a valid address.
 */
export function parseIp(text) {
  if (typeof text !== 'string') {
    return null;
  }
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (match === null) {
    return null;
  }
  let value = 0;
  for (let i = 1; i <= 4; i += 1) {
    const octet = Number(match[i]);
    if (octet > 255) {
      return null;
    }
    value = value * 256 + octet;
  }
  return value;
}

/**
 * Formats an unsigned 32-bit value as a dotted-quad address.
 * @param {number} value - Unsigned 32-bit address.
 * @returns {string} Text such as "10.0.1.10".
 */
export function formatIp(value) {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.');
}

/**
 * Returns the netmask for a prefix length.
 * @param {number} prefixLen - Prefix length 0..32.
 * @returns {number} Unsigned 32-bit mask (for example 24 gives 255.255.255.0).
 */
export function prefixMask(prefixLen) {
  if (prefixLen <= 0) {
    return 0;
  }
  return (0xffffffff << (32 - prefixLen)) >>> 0;
}

/**
 * Returns the network address of an address for a given prefix length.
 * @param {number} ip - Unsigned 32-bit address.
 * @param {number} prefixLen - Prefix length 0..32.
 * @returns {number} Address with the host bits cleared.
 */
export function networkAddress(ip, prefixLen) {
  return (ip & prefixMask(prefixLen)) >>> 0;
}

/**
 * Returns the broadcast address of a network.
 * @param {number} ip - Any unsigned 32-bit address inside the network.
 * @param {number} prefixLen - Prefix length 0..32.
 * @returns {number} Address with all host bits set.
 */
export function broadcastAddress(ip, prefixLen) {
  return (networkAddress(ip, prefixLen) | (~prefixMask(prefixLen) >>> 0)) >>> 0;
}

/**
 * Tells whether an address has bits set beyond the prefix length.
 * @param {number} ip - Unsigned 32-bit address.
 * @param {number} prefixLen - Prefix length 0..32.
 * @returns {boolean} True when ip is not the network address of its prefix.
 */
export function hasHostBits(ip, prefixLen) {
  return networkAddress(ip, prefixLen) !== ip;
}

/**
 * Tells whether a prefix contains an address.
 * @param {number} network - Network address of the prefix.
 * @param {number} prefixLen - Prefix length 0..32.
 * @param {number} ip - Address to test.
 * @returns {boolean} True when ip belongs to network/prefixLen.
 */
export function contains(network, prefixLen, ip) {
  return networkAddress(ip, prefixLen) === network;
}

/**
 * Parses an interface address in CIDR notation ("10.0.1.10/24"). The host bits may be set.
 * @param {string} text - Address with a mandatory "/len" suffix.
 * @returns {{ip: number, prefixLen: number}|null} Parsed address, or null when invalid.
 */
export function parseCidr(text) {
  if (typeof text !== 'string') {
    return null;
  }
  const slash = text.indexOf('/');
  if (slash === -1) {
    return null;
  }
  const ip = parseIp(text.slice(0, slash));
  const lenText = text.slice(slash + 1);
  if (ip === null || !/^\d{1,2}$/.test(lenText)) {
    return null;
  }
  const prefixLen = Number(lenText);
  if (prefixLen > 32) {
    return null;
  }
  return { ip, prefixLen };
}

/**
 * Parses a route destination: "default", "10.0.2.0/24" or a bare address (which means /32).
 * @param {string} text - Destination as typed after "ip route add".
 * @returns {PrefixParseResult} Parsed prefix, or an error code.
 */
export function parsePrefix(text) {
  if (typeof text !== 'string') {
    return { ok: false, error: 'invalid' };
  }
  if (text === 'default') {
    return { ok: true, dst: 0, prefixLen: 0 };
  }
  let ipText = text;
  let prefixLen = 32;
  const slash = text.indexOf('/');
  if (slash !== -1) {
    ipText = text.slice(0, slash);
    const lenText = text.slice(slash + 1);
    if (!/^\d{1,2}$/.test(lenText)) {
      return { ok: false, error: 'invalid' };
    }
    prefixLen = Number(lenText);
    if (prefixLen > 32) {
      return { ok: false, error: 'invalid' };
    }
  }
  const ip = parseIp(ipText);
  if (ip === null) {
    return { ok: false, error: 'invalid' };
  }
  if (hasHostBits(ip, prefixLen)) {
    return { ok: false, error: 'host_bits' };
  }
  return { ok: true, dst: ip, prefixLen };
}

/**
 * Formats an address with its prefix length ("10.0.1.10/24").
 * @param {number} ip - Unsigned 32-bit address.
 * @param {number} prefixLen - Prefix length 0..32.
 * @returns {string} CIDR text.
 */
export function formatCidr(ip, prefixLen) {
  return `${formatIp(ip)}/${prefixLen}`;
}

/**
 * Formats a route destination the way iproute2 prints it: "default" for /0,
 * a bare address for /32, CIDR otherwise.
 * @param {number} dst - Network address of the prefix.
 * @param {number} prefixLen - Prefix length 0..32.
 * @returns {string} Destination text.
 */
export function formatPrefix(dst, prefixLen) {
  if (prefixLen === 0) {
    return 'default';
  }
  if (prefixLen === 32) {
    return formatIp(dst);
  }
  return formatCidr(dst, prefixLen);
}

/**
 * Compares two prefixes for display order: by network address ascending, then by shorter prefix first.
 * The default route (0.0.0.0/0) therefore always comes first.
 * @param {number} aNet - Network address of the first prefix.
 * @param {number} aLen - Prefix length of the first prefix.
 * @param {number} bNet - Network address of the second prefix.
 * @param {number} bLen - Prefix length of the second prefix.
 * @returns {number} Negative when a sorts first, positive when b sorts first, 0 when equal.
 */
export function comparePrefix(aNet, aLen, bNet, bLen) {
  if (aNet !== bNet) {
    return aNet - bNet;
  }
  return aLen - bLen;
}
