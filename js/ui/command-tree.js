/**
 * Linux commands as a tree of words, for players who build them by tapping: given the words chosen
 * so far, which ones may come next. It never judges the command: a wrong one can be built and run,
 * so the player gets the real error. It knows nothing about the DOM.
 * @module ui/command-tree
 */

import { parseIp } from '../engine/ip.js';
import { DROP_TYPES } from '../engine/network.js';

/** First words, always all of them: leaving one out would give away what a challenge needs. */
const COMMANDS = ['ip', 'ping', 'traceroute', 'sysctl', 'ssh', 'exit', 'help'];
const ROUTE_VERBS = ['show', 'add', 'del', 'replace', 'get'];
/** Always the same tables and priorities, needed or not, so they give nothing away. */
const TABLES = ['main', '100', '200', '300'];
const PRIORITIES = ['50', '100', '150', '200', '250', '300'];
/** Masks start with "/", which joins them to the address before them (see joinWords). */
const MASKS = ['/8', '/16', '/20', '/21', '/22', '/23', '/24', '/32'];
/** An address can be given any mask that leaves room for some machines. */
const ADDRESS_MASKS = ['/8', '/16', ...Array.from({ length: 11 }, (_, i) => `/${20 + i}`)];
const FORWARD_KEY = 'net.ipv4.ip_forward';

/**
 * What the player can choose from in the current level.
 * @typedef {Object} CommandContext
 * @property {string[]} addresses - Addresses seen so far, of machines and of networks, without mask.
 * @property {string[]} devices - Interface names of the machine the terminal is on.
 */

/**
 * Lists the words that may follow in `ip route add|del|replace ...`.
 * @param {string[]} rest - Words after the verb.
 * @param {CommandContext} context - Addresses and interfaces on offer.
 * @returns {string[]} The next words.
 */
function nextRouteWords(rest, context) {
  if (rest.length === 0) {
    return ['default', ...DROP_TYPES, ...context.addresses];
  }
  if (DROP_TYPES.includes(rest[0])) {
    // These routes lead nowhere, so they take neither a gateway nor an interface.
    const [, ...prefix] = rest;
    if (prefix.length === 0) {
      return ['default', ...context.addresses];
    }
    const words = nextRouteWords(prefix, context);
    return words.filter((word) => word !== 'via' && word !== 'dev');
  }
  const isDefault = rest[0] === 'default';
  if (!isDefault && rest.length === 1) {
    return MASKS;
  }
  const options = rest.slice(isDefault ? 1 : 2);
  const last = options[options.length - 1];
  if (last === 'via') {
    return context.addresses;
  }
  if (last === 'dev') {
    return context.devices;
  }
  if (last === 'table') {
    return TABLES;
  }
  return ['via', 'dev', 'table'].filter((key) => !options.includes(key));
}

/**
 * Lists the words that may follow in `ip route get ...`.
 * @param {string[]} rest - Words after "get".
 * @param {CommandContext} context - Addresses and interfaces on offer.
 * @returns {string[]} The next words.
 */
function nextGetWords(rest, context) {
  const steps = [context.addresses, ['from'], context.addresses, ['iif'], context.devices];
  return steps[rest.length] ?? [];
}

/**
 * Lists the words that may follow in `ip rule ...`.
 * @param {string[]} rest - Words after "rule".
 * @param {CommandContext} context - Addresses and interfaces on offer.
 * @returns {string[]} The next words.
 */
function nextRuleWords(rest, context) {
  if (rest.length === 0) {
    return ['add', 'del'];
  }
  const last = rest[rest.length - 1];
  const values = { from: context.addresses, to: context.addresses, table: TABLES, priority: PRIORITIES };
  if (Object.hasOwn(values, last)) {
    return values[last];
  }
  const previous = rest[rest.length - 2];
  if (previous === 'from' || previous === 'to') {
    return MASKS;
  }
  return Object.keys(values).filter((key) => !rest.includes(key));
}

/**
 * Lists the words that may follow in `ip addr ...`.
 * @param {string[]} rest - Words after "addr".
 * @param {CommandContext} context - Addresses and interfaces on offer.
 * @returns {string[]} The next words.
 */
function nextAddressWords(rest, context) {
  const steps = [['add', 'del'], context.addresses, ADDRESS_MASKS, ['dev'], context.devices];
  return steps[rest.length] ?? [];
}

/**
 * Lists the words that may come next in a command.
 * @param {string[]} words - Words chosen so far.
 * @param {CommandContext} context - Addresses and interfaces on offer.
 * @returns {string[]} The next words, empty when the command cannot go on.
 */
export function nextWords(words, context) {
  const [command, second, third] = words;
  switch (command) {
    case undefined:
      return COMMANDS;
    case 'ip':
      if (second === undefined) {
        return ['addr', 'route', 'rule'];
      }
      if (second === 'addr') {
        return nextAddressWords(words.slice(2), context);
      }
      if (second === 'rule') {
        return nextRuleWords(words.slice(2), context);
      }
      if (third === undefined) {
        return ROUTE_VERBS;
      }
      if (third === 'get') {
        return nextGetWords(words.slice(3), context);
      }
      if (third === 'show') {
        return [['table'], TABLES][words.length - 3] ?? [];
      }
      return nextRouteWords(words.slice(3), context);
    case 'ping':
    case 'traceroute':
    case 'ssh':
      return words.length === 1 ? context.addresses : [];
    case 'sysctl':
      if (second === undefined) {
        return [FORWARD_KEY, '-w'];
      }
      return second === '-w' && third === undefined ? [`${FORWARD_KEY}=0`, `${FORWARD_KEY}=1`] : [];
    default:
      return [];
  }
}

/**
 * Writes the chosen words as a command line.
 * @param {string[]} words - Words chosen so far.
 * @returns {string} The command line, with each mask joined to its address.
 */
export function joinWords(words) {
  return words.reduce((line, word) => (line === '' || word.startsWith('/') ? line + word : `${line} ${word}`), '');
}

/**
 * Finds the addresses written in some texts. Broadcast and loopback addresses are left out: they
 * are never the answer to anything and only make the list longer.
 * @param {string[]} texts - Texts the player can see.
 * @returns {string[]} The addresses without mask, each one once, in ascending order.
 */
export function findAddresses(texts) {
  const found = new Set();
  for (const text of texts) {
    for (const address of text.replace(/\bbrd \S+/g, '').match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? []) {
      if (parseIp(address) !== null && !address.startsWith('127.')) {
        found.add(address);
      }
    }
  }
  return [...found].sort((a, b) => parseIp(a) - parseIp(b));
}
