/**
 * Story screen: the opening transmission of the campaign, shown as an overlay on top of the game.
 * The text comes from levels/story.json (with its translation applied by the caller).
 * @module ui/story
 */

import { t } from '../i18n.js';

/**
 * Story text, as stored in levels/story.json.
 * @typedef {Object} Story
 * @property {string} header - Transmission header line.
 * @property {string[]} paragraphs - Body paragraphs (plain text).
 * @property {string} signature - Closing signature line.
 */

/**
 * Shows the story overlay until the player closes it.
 * @param {Story} story - Text to show.
 * @param {{hidden: boolean, onClose: function(boolean): void}} options - hidden: initial state of the
 *   "No volver a mostrar" checkbox; onClose: called with the checkbox state when the overlay closes.
 * @returns {void}
 */
export function showStory(story, options) {
  const backdrop = document.createElement('div');
  backdrop.className = 'story-backdrop';
  const dialog = document.createElement('div');
  dialog.className = 'story';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', t('story.label'));

  const header = document.createElement('p');
  header.className = 'story-header';
  header.textContent = story.header;
  dialog.append(header);
  for (const text of story.paragraphs) {
    const paragraph = document.createElement('p');
    paragraph.className = 'story-text';
    paragraph.textContent = text;
    dialog.append(paragraph);
  }
  const signature = document.createElement('p');
  signature.className = 'story-signature';
  signature.textContent = story.signature;
  dialog.append(signature);

  const footer = document.createElement('div');
  footer.className = 'story-footer';
  const label = document.createElement('label');
  label.className = 'story-hide';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = options.hidden;
  label.append(checkbox, document.createTextNode(` ${t('story.hide')}`));
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'btn btn-primary';
  start.textContent = t('story.start');
  footer.append(label, start);
  dialog.append(footer);
  backdrop.append(dialog);

  /**
   * Removes the overlay and reports the checkbox state.
   * @returns {void}
   */
  function close() {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    options.onClose(checkbox.checked);
  }

  /**
   * Closes the overlay on Escape.
   * @param {KeyboardEvent} event - Key event.
   * @returns {void}
   */
  function onKey(event) {
    if (event.key === 'Escape') {
      close();
    }
  }

  start.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  start.focus();
}
