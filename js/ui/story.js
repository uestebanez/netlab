/**
 * Story screen: the opening transmission of the campaign, the final one and the notice about the second part of the game, shown
 * as an overlay on top of it. The caller gives the texts, already translated.
 * @module ui/story
 */

import { t } from '../i18n.js';

/**
 * Story text, as stored in levels/story.json and levels/ending.json.
 * @typedef {Object} Story
 * @property {string} header - Transmission header line.
 * @property {string[]} paragraphs - Body paragraphs (plain text).
 * @property {string} [signature] - Closing signature line.
 */

/**
 * Shows the story overlay until the player closes it.
 * @param {Story} story - Text to show.
 * @param {{hidden?: boolean, startLabel: string, more?: {label: string, onClick: function(): void}, link?: {label: string, url: string}, onClose: function(boolean): void}} options - hidden: initial
 *   state of the "No volver a mostrar" checkbox, left out when the text does not open by itself; startLabel: text of the button that closes
 *   the overlay; more: adds a button that closes it and then calls onClick; link: adds a link to another site, as the main
 *   action; onClose: called with the checkbox state when the overlay closes.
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
  if (story.signature !== undefined) {
    const signature = document.createElement('p');
    signature.className = 'story-signature';
    signature.textContent = story.signature;
    dialog.append(signature);
  }

  const footer = document.createElement('div');
  footer.className = 'story-footer';
  const label = document.createElement('label');
  label.className = 'story-hide';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  if (options.hidden !== undefined) {
    checkbox.checked = options.hidden;
    label.append(checkbox, document.createTextNode(` ${t('story.hide')}`));
  }
  const start = document.createElement('button');
  start.type = 'button';
  start.className = options.link === undefined ? 'btn btn-primary' : 'btn';
  start.textContent = options.startLabel;
  footer.append(label);
  if (options.more !== undefined) {
    const { label: moreLabel, onClick } = options.more;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'btn';
    more.textContent = moreLabel;
    more.addEventListener('click', () => {
      close();
      onClick();
    });
    footer.append(more);
  }
  footer.append(start);
  if (options.link !== undefined) {
    const link = document.createElement('a');
    link.className = 'btn btn-primary';
    link.href = options.link.url;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = options.link.label;
    footer.append(link);
  }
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
