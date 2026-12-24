/**
 * Heading of a recovered log, shared by the victory card and the colony map: whose log it is, what kind of machine
 * keeps it and how the player got it.
 * @module ui/log
 */

import { t } from '../i18n.js';
import { shapeOf } from './figures.js';

/**
 * Creates the heading of a log.
 * @param {{name: string, forward: boolean}} host - Machine the log comes from.
 * @returns {HTMLElement} The heading.
 */
export function createLogHead(host) {
  const shape = shapeOf(host);
  const kind = t(shape === 'router' || shape === 'terminal' ? `topology.${shape}` : 'topology.server');
  const head = document.createElement('h4');
  head.className = 'log-head';
  const title = document.createElement('span');
  title.className = 'log-head-title';
  title.textContent = t('log.title', { host: host.name, kind });
  const origin = document.createElement('span');
  origin.className = 'log-head-origin';
  origin.textContent = t('log.origin');
  head.append(title, ' ', origin);
  return head;
}
