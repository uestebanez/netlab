/**
 * Result window of a solved level, used on phones, where the victory card does not fit in its panel.
 * It hangs from the top and takes only the height it needs, so with a short card the last answer
 * of the terminal stays in sight.
 * @module ui/result
 */

/**
 * Shows the result window until it is closed. Touching outside does not close it, so the story is
 * not lost by accident.
 * @param {HTMLElement} card - Victory card, with its own buttons.
 * @param {{label: string, onEscape: function(): void}} options - label: name of the window for screen
 *   readers; onEscape: called when the player presses Escape (the window is not closed by itself).
 * @returns {function(): void} Closes the window; calling it again does nothing.
 */
export function showResult(card, options) {
  const backdrop = document.createElement('div');
  backdrop.className = 'result-backdrop';
  const dialog = document.createElement('div');
  dialog.className = 'result';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', options.label);
  dialog.tabIndex = -1;
  dialog.append(card);
  backdrop.append(dialog);

  /**
   * Reports the Escape key.
   * @param {KeyboardEvent} event - Key event.
   * @returns {void}
   */
  function onKey(event) {
    if (event.key === 'Escape') {
      options.onEscape();
    }
  }

  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  dialog.focus({ preventScroll: true });

  return () => {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
  };
}
