/**
 * Colony map overlay: the network of the whole colony, revealed as the levels are solved, plus the
 * diary of recovered logs. The layout comes from a hand-drawn map file (levels/map.json);
 * the logs come from the level files themselves (`log`, `logSource`).
 * @module ui/map
 */

import { t } from '../i18n.js';
import { createLogHead } from './log.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Start of the names of the corporation's machines, drawn in their own colour. */
const CORPORATE_PREFIX = 'hk-nodo';
/** Space between a machine and its tooltip, and between the tooltip and the edge of the window, in pixels. */
const TIP_GAP = 8;
/** Space over the first machine drawn and under the last one, in viewBox units. */
const MAP_MARGIN = 20;

/**
 * Map file contents.
 * @typedef {Object} ColonyMap
 * @property {string} title - Panel title.
 * @property {number} width - Drawing width (viewBox units).
 * @property {number} height - Drawing height (viewBox units).
 * @property {{name: string, kind: string, detail: string, about: string, x: number, y: number, w: number, downIn?: string[], revealedBy: string[]}[]} nodes
 *   - Machines: kind is "console", "router" or "server"; about says what it is for; revealedBy lists the level ids that reveal it and
 *   downIn the ids of the level groups in whose story it is switched off (also in the cables).
 * @property {{kind?: string, points: number[][], downIn?: string[], revealedBy: string[]}[]} lines - Cables (polylines).
 * @property {{text: string, x: number, y: number, revealedBy: string[]}[]} labels - Free labels (subnets).
 */

/**
 * Creates an SVG element with attributes.
 * @param {string} tag - SVG tag name.
 * @param {Object<string, (string|number)>} attrs - Attributes to set.
 * @param {string} [text] - Optional text content.
 * @returns {SVGElement} The new element.
 */
function svgEl(tag, attrs, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/**
 * Creates an HTML element with an optional class and text.
 * @param {string} tag - Tag name.
 * @param {string} [className] - CSS class.
 * @param {string} [text] - Text content.
 * @returns {HTMLElement} The new element.
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/**
 * Builds the colour legend. It explains only what is on screen, so it never hints at what is still to come.
 * @param {ColonyMap} map - Map with the machines and cables being drawn.
 * @param {function(Object): boolean} isRevealed - Tells whether a machine or a cable is discovered.
 * @param {function(Object): boolean} isDown - Tells whether it is switched off in the current group.
 * @returns {HTMLElement} The legend.
 */
function createLegend(map, isRevealed, isDown) {
  const working = map.nodes.filter((node) => isRevealed(node) && !isDown(node));
  const isCorporate = (node) => node.name.startsWith(CORPORATE_PREFIX);
  const entries = [
    ['console', 'map.legendConsole', working.some((node) => node.kind === 'console')],
    ['router', 'map.legendRouter', working.some((node) => node.kind === 'router')],
    ['server', 'map.legendServer', working.some((node) => node.kind === 'server' && !isCorporate(node))],
    ['corporate', 'map.legendCorporate', working.some(isCorporate)],
    ['down', 'map.legendDown', map.nodes.some(isDown)],
    ['emergency', 'map.legendEmergency', map.lines.some((line) => line.kind === 'emergency' && isRevealed(line) && !isDown(line))],
    ['unknown', 'map.legendUnknown', !map.nodes.every(isRevealed)],
  ];
  const list = el('ul', 'map-legend');
  list.setAttribute('aria-label', t('map.legend'));
  for (const [kind, key, shown] of entries) {
    if (shown) {
      const item = el('li', 'map-legend-item');
      item.append(el('span', `map-swatch map-swatch-${kind}`), document.createTextNode(t(key)));
      list.append(item);
    }
  }
  return list;
}

/**
 * Tells how tall the box of a machine is.
 * @param {{kind: string}} node - Machine of the map.
 * @returns {number} Height in viewBox units.
 */
function nodeHeight(node) {
  return node.kind === 'server' ? 40 : 44;
}

/**
 * Finds the rows of the drawing that hold something, so the places kept for later levels leave no blank band
 * at the top or at the bottom.
 * @param {ColonyMap} map - Map with only the machines and cables being drawn.
 * @returns {{top: number, height: number}} First row and height, with a margin, in viewBox units.
 */
function visibleRows(map) {
  const rows = [
    ...map.nodes.flatMap((node) => [node.y, node.y + nodeHeight(node)]),
    ...map.lines.flatMap((line) => line.points.map(([, y]) => y)),
  ];
  const top = Math.max(0, Math.min(...rows) - MAP_MARGIN);
  return { top, height: Math.min(map.height, Math.max(...rows) + MAP_MARGIN) - top };
}

/**
 * Shows the map overlay until the player closes it.
 * @param {{map: ColonyMap, levels: Object[], solved: Object<string, *>, groupId: string, onClose: function(): void}} data - map: the
 *   map file; levels: the level files to show, in play order (they decide what is drawn and hold the logs);
 *   solved: saved progress (level id → anything); groupId: level group being played; onClose: called after the overlay is removed.
 * @returns {void}
 */
export function showMap(data) {
  const { levels, solved, groupId } = data;
  const levelIds = levels.map((level) => level.id);
  /** What only later levels show stays out: not even its place is given away. */
  const inReach = (item) => item.revealedBy.some((id) => levelIds.includes(id));
  const map = {
    ...data.map,
    nodes: data.map.nodes.filter(inReach),
    lines: data.map.lines.filter(inReach),
    labels: data.map.labels.filter(inReach),
  };
  const isRevealed = (item) => item.revealedBy.some((id) => solved[id] !== undefined);
  const isDown = (item) => isRevealed(item) && item.downIn !== undefined && item.downIn.includes(groupId);

  /** Recovered logs by host name, and the diary in level order. */
  const logsByHost = {};
  const diary = [];
  for (const level of levels) {
    if (level.log && level.logSource) {
      const entry = { host: level.logSource, html: level.log, recovered: solved[level.id] !== undefined };
      diary.push(entry);
      if (entry.recovered) {
        logsByHost[entry.host] = entry;
      }
    }
  }

  const backdrop = el('div', 'map-backdrop');
  const panel = el('div', 'map-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', t('map.label'));

  const head = el('div', 'map-head');
  const revealedCount = map.nodes.filter(isRevealed).length;
  head.append(el('h2', 'map-title', map.title),
    el('span', 'map-count', t('map.discovered', { count: revealedCount, total: map.nodes.length })));
  panel.append(head);

  const drawing = el('div', 'map-drawing');
  const { top, height: drawnHeight } = visibleRows(map);
  const svg = svgEl('svg', { viewBox: `0 ${top} ${map.width} ${drawnHeight}`, class: 'map-svg', role: 'img', 'aria-label': map.title });
  for (const line of map.lines) {
    const classes = ['map-line', line.kind ? `map-line-${line.kind}` : '', isRevealed(line) ? '' : 'unknown', isDown(line) ? 'down' : ''];
    svg.append(svgEl('polyline', {
      points: line.points.map((p) => p.join(',')).join(' '), class: classes.filter(Boolean).join(' '), fill: 'none',
    }));
  }
  for (const label of map.labels) {
    if (isRevealed(label)) {
      svg.append(svgEl('text', { x: label.x, y: label.y, 'text-anchor': 'middle', class: 'map-label' }, label.text));
    }
  }

  const tip = el('div', 'map-tip');
  tip.hidden = true;
  /**
   * Shows the description of a machine next to it: under it or, when there is no room, over it.
   * @param {{name: string, about: string}} node - Machine of the map.
   * @param {SVGElement} group - Its drawing.
   * @returns {void}
   */
  function showTip(node, group) {
    tip.textContent = '';
    tip.append(el('strong', 'map-tip-name', node.name), document.createTextNode(node.about));
    tip.hidden = false;
    const box = group.getBoundingClientRect();
    const left = Math.min(box.left, window.innerWidth - tip.offsetWidth - TIP_GAP);
    const below = box.bottom + TIP_GAP;
    const fits = below + tip.offsetHeight + TIP_GAP <= window.innerHeight;
    tip.style.left = `${Math.max(TIP_GAP, left)}px`;
    tip.style.top = `${fits ? below : box.top - tip.offsetHeight - TIP_GAP}px`;
  }

  /**
   * Hides the description shown next to a machine.
   * @returns {void}
   */
  function hideTip() {
    tip.hidden = true;
  }

  const logBox = el('div', 'map-log');
  /**
   * Shows what a machine is, and its log if it was recovered, in the box under the drawing.
   * @param {string|null} host - Host name, or null for the placeholder text.
   * @returns {void}
   */
  function showMachine(host) {
    logBox.textContent = '';
    for (const node of svg.querySelectorAll('.map-node')) {
      node.classList.toggle('selected', node.dataset.host === host);
    }
    if (host === null) {
      logBox.append(el('p', 'map-log-empty', t('map.pickMachine')));
      return;
    }
    const source = map.nodes.find((node) => node.name === host);
    const about = el('p', 'map-about');
    about.append(el('strong', 'map-tip-name', host), document.createTextNode(source.about));
    logBox.append(about);
    if (logsByHost[host] !== undefined) {
      const text = el('p', 'map-log-text');
      text.innerHTML = logsByHost[host].html;
      logBox.append(createLogHead({ name: host, forward: source.kind === 'router' }), text);
    }
    hideTip();
    logBox.scrollIntoView({ block: 'nearest' });
  }

  for (const node of map.nodes) {
    const known = isRevealed(node);
    const height = nodeHeight(node);
    const hasLog = known && logsByHost[node.name] !== undefined;
    const classes = ['map-node', `map-${node.kind}`, known ? 'known' : 'unknown', isDown(node) ? 'down' : ''];
    const group = svgEl('g', { class: classes.filter(Boolean).join(' ') });
    group.dataset.host = node.name;
    group.append(svgEl('rect', { x: node.x, y: node.y, width: node.w, height, rx: 8 }));
    const centred = node.kind !== 'server';
    const textX = centred ? node.x + node.w / 2 : node.x + 14;
    const anchor = centred ? 'middle' : 'start';
    if (known) {
      group.append(svgEl('text', { x: textX, y: node.y + height / 2 - 7, 'text-anchor': anchor, 'dominant-baseline': 'central', class: 'map-node-name' }, node.name));
      const marks = [isDown(node) ? t('map.down') : '', hasLog ? t('map.logMark') : ''];
      // The three together do not fit in the box, and nobody can reach the address of a router that is down.
      const parts = isDown(node) && hasLog ? marks : [node.detail, ...marks];
      const detail = parts.filter(Boolean).join(' · ');
      group.append(svgEl('text', { x: textX, y: node.y + height / 2 + 9, 'text-anchor': anchor, 'dominant-baseline': 'central', class: 'map-node-detail' }, detail));
    } else {
      group.append(svgEl('text', { x: node.x + node.w / 2, y: node.y + height / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'map-node-detail' }, '???'));
    }
    if (known) {
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', `${node.name}. ${node.about}`);
      group.addEventListener('mouseenter', () => showTip(node, group));
      group.addEventListener('mouseleave', hideTip);
      group.addEventListener('focus', () => showTip(node, group));
      group.addEventListener('blur', hideTip);
      group.addEventListener('click', () => showMachine(node.name));
      group.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          showMachine(node.name);
        }
      });
    }
    svg.append(group);
  }
  drawing.append(svg);
  panel.append(createLegend(map, isRevealed, isDown), drawing, logBox);
  showMachine(null);
  panel.addEventListener('scroll', hideTip);

  const recoveredCount = diary.filter((entry) => entry.recovered).length;
  const diaryBox = el('div', 'map-diary');
  diaryBox.append(el('h3', 'map-diary-title', t('map.diary', { count: recoveredCount, total: diary.length })));
  const list = el('ul', 'map-diary-list');
  for (const entry of diary.filter((e) => e.recovered)) {
    const item = el('li', 'map-diary-item');
    item.append(el('span', 'map-diary-source', entry.host), document.createTextNode(' · '));
    const text = el('span');
    text.innerHTML = entry.html;
    item.append(text);
    list.append(item);
  }
  const missing = diary.length - recoveredCount;
  if (missing > 0) {
    list.append(el('li', 'map-diary-missing', missing === 1 ? t('map.missingOne') : t('map.missingMany', { count: missing })));
  }
  diaryBox.append(list);
  panel.append(diaryBox);

  const footer = el('div', 'map-footer');
  const closeButton = el('button', 'btn', t('map.close'));
  closeButton.type = 'button';
  footer.append(closeButton);
  panel.append(footer);
  backdrop.append(panel, tip);

  /**
   * Removes the overlay.
   * @returns {void}
   */
  function close() {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    data.onClose();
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

  closeButton.addEventListener('click', close);
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) {
      close();
    }
  });
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  // The button is below the drawing: the map must open showing its top.
  closeButton.focus({ preventScroll: true });
}
