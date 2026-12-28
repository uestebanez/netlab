/**
 * Keypad for phones: builds a command by tapping words instead of typing it. Each word chosen
 * replaces the buttons with the ones that may follow (see ui/command-tree.js).
 * @module ui/keypad
 */

import { t } from '../i18n.js';
import { nextWords, joinWords } from './command-tree.js';

/** Words longer than this take a whole row of buttons. */
const LONG_WORD = 14;

/**
 * Options of createKeypad.
 * @typedef {Object} KeypadOptions
 * @property {function(): import('./command-tree.js').CommandContext} getContext - Returns the addresses and interfaces on offer.
 * @property {function(string): void} onChange - Called with the command line every time it changes.
 * @property {function(): void} onRun - Runs the command line last given to onChange.
 */

/**
 * Creates the keypad inside a container element.
 * @param {HTMLElement} root - Container that will hold the buttons.
 * @param {KeypadOptions} options - Data source and callbacks into the app.
 * @returns {{clear: function(): void, refresh: function(): void, expectsAddress: function(): boolean, addAddress: function(import('./address-picker.js').AddressChoice): void}} Keypad controller.
 */
export function createKeypad(root, options) {
  /** Words chosen so far. */
  let words = [];

  root.classList.add('keypad');
  root.setAttribute('role', 'group');
  const choices = document.createElement('div');
  choices.className = 'keypad-choices';
  const actions = document.createElement('div');
  actions.className = 'keypad-actions';
  const backButton = createButton('btn', () => setWords(words.slice(0, -1)));
  const runButton = createButton('btn btn-primary', () => {
    options.onRun();
    setWords([]);
  });
  actions.append(backButton, runButton);
  root.append(choices, actions);

  /**
   * Creates a button that does not take the focus when pressed.
   * @param {string} className - CSS classes.
   * @param {function(): void} onClick - Click handler.
   * @returns {HTMLButtonElement} The button, still without text.
   */
  function createButton(className, onClick) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = className;
    node.addEventListener('mousedown', (event) => event.preventDefault());
    node.addEventListener('click', onClick);
    return node;
  }

  /**
   * Changes the words chosen, tells the owner and redraws the buttons.
   * @param {string[]} newWords - Words of the command.
   * @returns {void}
   */
  function setWords(newWords) {
    words = newWords;
    options.onChange(joinWords(words));
    choices.scrollTop = 0;
    refresh();
  }

  /**
   * Redraws the buttons with the current language, addresses and interfaces.
   * @returns {void}
   */
  function refresh() {
    root.setAttribute('aria-label', t('keypad.label'));
    backButton.textContent = t('keypad.back');
    runButton.textContent = t('keypad.run');
    backButton.disabled = words.length === 0;
    runButton.disabled = words.length === 0;
    choices.replaceChildren(...nextWords(words, options.getContext()).map((word) => {
      const node = createButton(word.length > LONG_WORD ? 'keypad-word long' : 'keypad-word', () => setWords([...words, word]));
      node.textContent = word;
      return node;
    }));
  }

  return {
    /**
     * Forgets the command being built.
     * @returns {void}
     */
    clear() {
      setWords([]);
    },
    refresh,

    /**
     * Tells whether the next word can be an address.
     * @returns {boolean} True when addresses are on offer.
     */
    expectsAddress() {
      const context = options.getContext();
      const offered = nextWords(words, context);
      return context.addresses.some((address) => offered.includes(address));
    },

    /**
     * Adds an address chosen on the drawing, with its mask when the command takes one.
     * @param {import('./address-picker.js').AddressChoice} choice - Address chosen.
     * @returns {void}
     */
    addAddress({ address, prefixLen }) {
      const context = options.getContext();
      if (!nextWords(words, context).includes(address)) {
        return;
      }
      const longer = [...words, address];
      const takesMask = prefixLen !== null && nextWords(longer, context).some((word) => word.startsWith('/'));
      setWords(takesMask ? [...longer, `/${prefixLen}`] : longer);
    },
  };
}
