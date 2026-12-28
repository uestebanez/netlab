/**
 * Lets the player write an address by pressing it on the drawing of the network, or by pressing its machine. A machine with
 * several addresses opens a small menu: which one to use is the player's decision.
 * @module ui/address-picker
 */

import { t } from '../i18n.js';
import { formatIp, prefixMask } from '../engine/ip.js';

/** How far from an address a press still counts, in screen pixels: a fingertip needs much more than a mouse. */
const TOUCH_REACH = 16;
const MOUSE_REACH = 3;
/** A press that moves more than this is dragging the drawing, not choosing. */
const DRAG_DISTANCE = 6;
/** Room between the menu and the edges of the window. */
const MENU_MARGIN = 8;

/**
 * An address on the drawing.
 * @typedef {Object} AddressChoice
 * @property {string} address - Address without mask.
 * @property {number|null} prefixLen - Prefix length, only for networks.
 * @property {string} [iface] - Interface that has it, only for machines.
 */

/**
 * What is under the pointer.
 * @typedef {Object} AddressTarget
 * @property {SVGElement} element - What to highlight.
 * @property {string} title - Name of the machine, empty for an address.
 * @property {AddressChoice[]} choices - Its addresses, at least one.
 */

/**
 * Options of createAddressPicker.
 * @typedef {Object} AddressPickerOptions
 * @property {function(number, number, number): (AddressTarget|null)} targetAt - Finds what is at a point of the window, given how far to look.
 * @property {function(): boolean} isReady - Tells whether an address can be written now.
 * @property {function(AddressChoice): void} onPick - Writes the address chosen.
 */

/**
 * Writes an address the way the command being typed needs it: a network takes its mask only where the command accepts one.
 * @param {string} before - What the command line already has before the address.
 * @param {AddressChoice} choice - Address chosen.
 * @param {import('../game.js').System} system - System whose commands are being typed.
 * @returns {string} Text for the command line.
 */
export function addressText(before, { address, prefixLen }, system) {
  if (prefixLen === null) {
    return address;
  }
  const cidr = `${address}/${prefixLen}`;
  if (system === 'windows') {
    if (/^\s*route\s+(-\S+\s+)*add\s*$/i.test(before)) {
      return `${address} mask ${formatIp(prefixMask(prefixLen))}`;
    }
    return /^\s*nmap\b/i.test(before) ? cidr : address;
  }
  return /^\s*(ping|traceroute|ssh)\b|\bget\b|\bvia\s*$/.test(before) ? address : cidr;
}

/**
 * Makes the addresses of a drawing respond to the pointer.
 * @param {HTMLElement} drawing - Element that contains the drawing.
 * @param {AddressPickerOptions} options - Data source and callbacks into the app.
 * @returns {void}
 */
export function createAddressPicker(drawing, options) {
  let menu = null;
  let pressed = null;
  let highlighted = null;

  /**
   * Highlights an element of the drawing, and only that one.
   * @param {SVGElement|null} element - Element, or null for none.
   * @returns {void}
   */
  function highlight(element) {
    if (element !== highlighted) {
      highlighted?.classList.remove('pickable');
      element?.classList.add('pickable');
      highlighted = element;
    }
    drawing.classList.toggle('picking', element !== null);
  }

  /**
   * Closes the menu, if it is open.
   * @returns {void}
   */
  function closeMenu() {
    menu?.remove();
    menu = null;
  }

  /**
   * Opens the menu with the addresses of a machine next to the pointer, inside the window.
   * @param {AddressTarget} target - Machine pressed.
   * @param {number} x - Horizontal position in the window.
   * @param {number} y - Vertical position in the window.
   * @returns {void}
   */
  function openMenu({ title, choices }, x, y) {
    menu = document.createElement('div');
    menu.className = 'address-menu';
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', t('topology.addressesOf', { host: title }));
    const heading = document.createElement('p');
    heading.textContent = title;
    menu.append(heading, ...choices.map((choice) => {
      const button = document.createElement('button');
      button.type = 'button';
      const iface = document.createElement('span');
      iface.textContent = choice.iface;
      button.append(iface, choice.address);
      // The terminal keeps the focus, and with it the cursor.
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => {
        closeMenu();
        options.onPick(choice);
      });
      return button;
    }));
    document.body.append(menu);
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(MENU_MARGIN, Math.min(x, window.innerWidth - width - MENU_MARGIN))}px`;
    menu.style.top = `${Math.max(MENU_MARGIN, Math.min(y, window.innerHeight - height - MENU_MARGIN))}px`;
  }

  drawing.addEventListener('pointerdown', (event) => {
    pressed = { x: event.clientX, y: event.clientY, reach: event.pointerType === 'mouse' ? MOUSE_REACH : TOUCH_REACH };
  });
  drawing.addEventListener('click', (event) => {
    const start = pressed;
    pressed = null;
    if (start === null || Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_DISTANCE || !options.isReady()) {
      return;
    }
    const target = options.targetAt(event.clientX, event.clientY, start.reach);
    if (target === null) {
      return;
    }
    if (target.choices.length === 1) {
      options.onPick(target.choices[0]);
    } else {
      openMenu(target, event.clientX, event.clientY);
    }
  });
  drawing.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse') {
      const target = event.buttons === 0 && options.isReady() ? options.targetAt(event.clientX, event.clientY, MOUSE_REACH) : null;
      highlight(target === null ? null : target.element);
    }
  });
  drawing.addEventListener('pointerleave', () => highlight(null));

  document.addEventListener('pointerdown', (event) => {
    if (menu !== null && !menu.contains(event.target)) {
      closeMenu();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (menu !== null && !menu.contains(event.target)) {
      closeMenu();
    }
  });
  window.addEventListener('resize', closeMenu);
}
