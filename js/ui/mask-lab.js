/**
 * Mask control: a slider that moves the cut between the network and the host part of some addresses and redraws the
 * network each one falls in. It only shows what would happen: the machines of the lab never change.
 * @module ui/mask-lab
 */

import { t } from '../i18n.js';
import { parseIp, formatIp, prefixMask, networkAddress, broadcastAddress } from '../engine/ip.js';

/** Masks on offer. Longer ones leave no room for two machines and a router, shorter ones are not seen in the game. */
const MIN_PREFIX = 8;
const MAX_PREFIX = 30;

/**
 * What a level needs to show the control.
 * @typedef {Object} MaskLabData
 * @property {{name: string, ip: string}[]} addresses - Addresses to compare, without mask.
 * @property {number} start - Prefix length the slider starts at.
 * @property {boolean} [verdict] - True to say in words whether the addresses share a network (challenges leave it out: the player has to tell, and the control is an aid that starts folded).
 */

/**
 * Creates an element with a class and optional text.
 * @param {string} tag - Element name.
 * @param {string} className - CSS class.
 * @param {string} [text] - Text content.
 * @returns {HTMLElement} The element.
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/**
 * Draws the 32 bits of an address in four groups, each under its decimal number.
 * @param {number} ip - Address.
 * @param {number} prefixLen - Bits that belong to the network.
 * @returns {HTMLElement} The drawing. Screen readers skip it: the range says the same in fewer words.
 */
function createBits(ip, prefixLen) {
  const row = el('div', 'mask-lab-bits');
  row.setAttribute('aria-hidden', 'true');
  formatIp(ip).split('.').forEach((number, group) => {
    const byte = el('div', 'mask-lab-byte');
    byte.append(el('span', 'mask-lab-number', number));
    [...Number(number).toString(2).padStart(8, '0')].forEach((bit, i) => {
      byte.append(el('span', group * 8 + i < prefixLen ? 'mask-lab-bit net' : 'mask-lab-bit', bit));
    });
    row.append(byte);
  });
  return row;
}

/**
 * Creates the control.
 * @param {MaskLabData} data - Addresses and start position.
 * @param {{onTry?: function(number): void}} [handlers] - onTry: the player chose the mask on screen with the button,
 *   which is only there when this handler is given; gets its prefix length.
 * @returns {{root: HTMLElement, relabel: function(): void, networks: Set<string>}} The element to place, a function that
 *   rewrites its texts in the current language, and the networks it has shown so far, without mask.
 */
export function createMaskLab(data, handlers = {}) {
  let prefixLen = data.start;
  const shown = new Set();
  const root = el('div', 'mask-lab');
  const label = el('label', 'mask-lab-label');
  const name = el('span', '');
  const value = el('strong', 'mask-lab-value');
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'mask-lab-slider';
  slider.min = String(MIN_PREFIX);
  slider.max = String(MAX_PREFIX);
  slider.value = String(prefixLen);
  label.append(name, ' ', value, slider);
  const ends = el('div', 'mask-lab-ends');
  const bigger = el('span', '');
  const smaller = el('span', '');
  ends.append(bigger, smaller);
  const list = el('div', 'mask-lab-list');
  const verdict = el('p', 'mask-lab-verdict');
  verdict.setAttribute('role', 'status');
  verdict.hidden = !data.verdict;
  const tryButton = el('button', 'btn btn-primary mask-lab-try');
  tryButton.type = 'button';
  tryButton.hidden = handlers.onTry === undefined;
  const foot = el('div', 'mask-lab-foot');
  foot.append(verdict, tryButton);
  root.append(label, ends, list, foot);

  /**
   * Redraws everything that depends on the mask.
   * @returns {void}
   */
  function draw() {
    const mask = `/${prefixLen}`;
    value.textContent = `${mask} · ${formatIp(prefixMask(prefixLen))}`;
    slider.setAttribute('aria-valuetext', mask);
    list.textContent = '';
    const networks = data.addresses.map(({ name: host, ip: text }) => {
      const ip = parseIp(text);
      const network = networkAddress(ip, prefixLen);
      shown.add(formatIp(network));
      const item = el('div', 'mask-lab-item');
      const head = el('div', 'mask-lab-head');
      head.append(el('span', 'mask-lab-host', `${host} · ${text}`), el('span', 'mask-lab-range', t('mask.range', {
        network: `${formatIp(network)}${mask}`,
        first: formatIp(network),
        last: formatIp(broadcastAddress(ip, prefixLen)),
      })));
      item.append(head, createBits(ip, prefixLen));
      list.append(item);
      return network;
    });
    const same = networks.every((network) => network === networks[0]);
    verdict.textContent = t(same ? 'mask.same' : 'mask.different');
    verdict.classList.toggle('same', same);
    tryButton.textContent = t('mask.try', { mask });
  }

  /**
   * Writes the fixed texts in the current language and redraws the rest.
   * @returns {void}
   */
  function relabel() {
    name.textContent = t('mask.label');
    bigger.textContent = t('mask.bigger');
    smaller.textContent = t('mask.smaller');
    draw();
  }

  slider.addEventListener('input', () => {
    prefixLen = Number(slider.value);
    draw();
  });
  tryButton.addEventListener('click', () => handlers.onTry(prefixLen));
  relabel();
  return { root, relabel, networks: shown };
}
