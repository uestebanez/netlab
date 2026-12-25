/**
 * SVG drawing of the lab and the packet-path animation. Positions come from the level
 * file (host `pos`, segment `from`/`to`); there is no auto-layout.
 * @module ui/topology
 */

import { t } from '../i18n.js';
import { drawFigure, halfSize, shapeOf } from './figures.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_WIDTH = 760;
const VIEW_HEIGHT = 400;
/** Distance from the edge of a figure to the baseline of its name and of the line under it. */
const NAME_GAP = 20;
const KIND_GAP = 33;
/** Length of the head of the arrow of a lookup. */
const ARROW_SIZE = 12;
/** Answers of a trace drawn with their round trip; the following ones only change the hop numbers. */
const DRAWN_PROBES = 6;
/** Share of the usual time of a packet that the ones of a trace take, because there are many of them. */
const TRACE_PACE = 0.55;

/** String key of the label shown at the point where a packet stops, by trace outcome. */
const FAILURE_KEYS = {
  net_unreachable_local: 'topology.noRoute',
  net_unreachable: 'topology.noRoute',
  host_unreachable: 'topology.noArp',
  ttl_exceeded: 'topology.ttlExpired',
  dropped: 'topology.dropped',
};

/**
 * Creates an SVG element.
 * @param {string} tag - Element name.
 * @param {Object<string, string|number>} [attrs] - Attributes to set.
 * @param {string} [text] - Optional text content.
 * @returns {SVGElement} The new element.
 */
function svgEl(tag, attrs = {}, text) {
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
 * Projects a point onto a line segment, clamped to its ends.
 * @param {number[]} from - Start of the segment [x, y].
 * @param {number[]} to - End of the segment [x, y].
 * @param {number[]} point - Point to project [x, y].
 * @returns {number[]} Closest point of the segment [x, y].
 */
function projectOnSegment(from, to, point) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return [from[0] + t * dx, from[1] + t * dy];
}

/**
 * Finds where the line from a figure towards a target leaves the box around the figure.
 * @param {number[]} center - Box centre [x, y].
 * @param {number[]} half - Half width and half height of the box.
 * @param {number[]} target - Point the line goes to [x, y].
 * @returns {number[]} Point on the box border [x, y].
 */
function boxEdge(center, half, target) {
  const dx = target[0] - center[0];
  const dy = target[1] - center[1];
  if (dx === 0 && dy === 0) {
    return center;
  }
  const sx = dx === 0 ? Infinity : half[0] / Math.abs(dx);
  const sy = dy === 0 ? Infinity : half[1] / Math.abs(dy);
  const s = Math.min(sx, sy);
  return [center[0] + s * dx, center[1] + s * dy];
}

/**
 * Chooses the word shown under the name of a machine.
 * @param {import('./figures.js').Shape} shape - Outline of the machine.
 * @param {boolean} forward - Whether it forwards packets now.
 * @returns {string} String key.
 */
function kindKey(shape, forward) {
  if (forward || shape === 'router') {
    return 'topology.router';
  }
  return shape === 'terminal' ? 'topology.terminal' : 'topology.server';
}

/**
 * Waits for a number of milliseconds.
 * @param {number} ms - Delay.
 * @returns {Promise<void>} Resolves after the delay.
 */
function sleep(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Creates the topology view inside a container.
 * @param {HTMLElement} root - Container element.
 * @returns {{render: function(Object): void, animate: function(Object): Promise<void>, clearAnimation: function(): void, setConsoleHost: function(string): void, setRouters: function(string[]): void, showLookup: function(Object): void, clearLookup: function(): void, relabel: function(Object): void}} View controller.
 */
export function createTopology(root) {
  let svg = null;
  let overlay = null;
  let hostPos = {};
  /** Size and name side of each figure, to place the failure mark next to it. */
  let hostBoxes = {};
  let anchors = {};
  let hostGroups = {};
  /** Translatable texts of each host. */
  let hostTexts = [];
  /** Mark with text on screen, with the function that draws it again in another language (null when there is none). */
  let mark = null;
  /** Whether that mark is the answer of a lookup. */
  let lookupShown = false;
  let runToken = 0;

  /**
   * Removes the packet and failure marks of the running animation.
   * @returns {void}
   */
  function clearOverlay() {
    mark = null;
    lookupShown = false;
    if (overlay !== null) {
      overlay.textContent = '';
    }
    for (const group of Object.values(hostGroups)) {
      group.classList.remove('hit');
    }
  }

  /**
   * Cancels any running animation and clears its marks.
   * @returns {void}
   */
  function clearAnimation() {
    runToken += 1;
    clearOverlay();
  }

  /**
   * Draws the two-line label of a link (interface name and IP).
   * @param {SVGElement} parent - Group that receives the text.
   * @param {number[]} start - Point where the link leaves the host box [x, y].
   * @param {number[]} end - Point where the link touches the segment [x, y].
   * @param {string} name - Interface name.
   * @param {string} ip - Interface IP (no mask).
   * @returns {void}
   */
  function drawLinkLabel(parent, start, end, name, ip) {
    const midX = (start[0] + end[0]) / 2;
    const midY = (start[1] + end[1]) / 2;
    const horizontal = Math.abs(end[0] - start[0]) >= Math.abs(end[1] - start[1]);
    if (horizontal) {
      parent.append(svgEl('text', { x: midX, y: midY - 16, 'text-anchor': 'middle', class: 'link-label' }, name));
      parent.append(svgEl('text', { x: midX, y: midY - 4, 'text-anchor': 'middle', class: 'link-label link-ip' }, ip));
    } else {
      parent.append(svgEl('text', { x: midX + 8, y: midY - 1, 'text-anchor': 'start', class: 'link-label' }, name));
      parent.append(svgEl('text', { x: midX + 8, y: midY + 11, 'text-anchor': 'start', class: 'link-label link-ip' }, ip));
    }
  }

  /**
   * Draws the label of a segment: above a vertical bar (under it with `labelSide: "bottom"`), left of a horizontal one.
   * @param {SVGElement} parent - Group that receives the text.
   * @param {{label: string, from: number[], to: number[], labelSide: (string|undefined)}} segment - Segment definition.
   * @returns {void}
   */
  function drawSegmentLabel(parent, segment) {
    const vertical = Math.abs(segment.to[1] - segment.from[1]) >= Math.abs(segment.to[0] - segment.from[0]);
    if (vertical) {
      const top = Math.min(segment.from[1], segment.to[1]);
      const y = segment.labelSide === 'bottom' ? Math.max(segment.from[1], segment.to[1]) + 18 : top - 10;
      parent.append(svgEl('text', { x: segment.from[0], y, 'text-anchor': 'middle', class: 'segment-label' }, segment.label));
    } else {
      const left = Math.min(segment.from[0], segment.to[0]);
      parent.append(svgEl('text', { x: left - 10, y: segment.from[1] + 4, 'text-anchor': 'end', class: 'segment-label' }, segment.label));
    }
  }

  /**
   * Draws the lab of a level. Replaces any previous drawing.
   * @param {import('../engine/network.js').Level} level - Level definition (segments, hosts, console).
   * @returns {void}
   */
  function render(level) {
    clearAnimation();
    root.textContent = '';
    hostPos = {};
    hostBoxes = {};
    anchors = {};
    hostGroups = {};
    hostTexts = [];

    svg = svgEl('svg', {
      viewBox: `0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`,
      class: 'topo-svg',
      role: 'img',
      preserveAspectRatio: 'xMidYMid meet',
    });

    const segmentsById = {};
    for (const segment of level.segments) {
      segmentsById[segment.id] = segment;
    }
    for (const host of level.hosts) {
      hostPos[host.name] = host.pos;
      hostBoxes[host.name] = { half: halfSize(shapeOf(host)), nameAbove: host.nameSide === 'top' };
    }

    const segmentLayer = svgEl('g', { class: 'layer-segments' });
    const linkLayer = svgEl('g', { class: 'layer-links' });
    const hostLayer = svgEl('g', { class: 'layer-hosts' });
    const labelLayer = svgEl('g', { class: 'layer-labels' });
    overlay = svgEl('g', { class: 'layer-overlay' });

    for (const segment of level.segments) {
      segmentLayer.append(svgEl('line', {
        x1: segment.from[0], y1: segment.from[1], x2: segment.to[0], y2: segment.to[1], class: 'segment-bar',
      }));
      drawSegmentLabel(labelLayer, segment);
    }

    for (const host of level.hosts) {
      for (const iface of host.interfaces) {
        const segment = segmentsById[iface.segment];
        const anchor = projectOnSegment(segment.from, segment.to, host.pos);
        anchors[`${host.name}/${iface.name}`] = anchor;
        const edge = boxEdge(host.pos, hostBoxes[host.name].half, anchor);
        linkLayer.append(svgEl('line', { x1: host.pos[0], y1: host.pos[1], x2: anchor[0], y2: anchor[1], class: 'link-line' }));
        drawLinkLabel(labelLayer, edge, anchor, iface.name, iface.address.split('/')[0]);
      }
    }

    for (const host of level.hosts) {
      const [x, y] = host.pos;
      const { half, nameAbove } = hostBoxes[host.name];
      const classes = ['host', `shape-${shapeOf(host)}`, host.forward ? 'router' : 'endpoint'];
      const group = svgEl('g', { class: classes.join(' ') });
      const figure = drawFigure(host);
      figure.setAttribute('transform', `translate(${x} ${y})`);
      const nameY = nameAbove ? y - half[1] - KIND_GAP + 9 : y + half[1] + NAME_GAP;
      const kindY = nameY + KIND_GAP - NAME_GAP;
      const kind = svgEl('text', { x, y: kindY, 'text-anchor': 'middle', class: 'host-kind' });
      // Every host carries the caption; the style shows it, instead of the kind, only on the console host.
      const caption = svgEl('text', { x, y: kindY, 'text-anchor': 'middle', class: 'console-caption' });
      group.append(figure, svgEl('text', { x, y: nameY, 'text-anchor': 'middle', class: 'host-name' }, host.name), kind, caption);
      hostTexts.push({ name: host.name, shape: shapeOf(host), kind, caption, forward: host.forward });
      hostGroups[host.name] = group;
      hostLayer.append(group);
    }

    svg.append(segmentLayer, linkLayer, hostLayer, labelLayer, overlay);
    root.append(svg);
    relabel(level);
    setConsoleHost(level.console);
  }

  /**
   * Rewrites the texts of the drawing in the current language, without redrawing it, so a running
   * animation and its marks are kept.
   * @param {import('../engine/network.js').Level} level - Level on screen, with its translated title.
   * @returns {void}
   */
  function relabel(level) {
    if (svg === null) {
      return;
    }
    svg.setAttribute('aria-label', t('topology.diagram', { title: level.title }));
    for (const { kind, caption, forward, shape } of hostTexts) {
      kind.textContent = t(kindKey(shape, forward));
      caption.textContent = t('topology.console');
    }
    if (mark !== null) {
      const { group, redraw } = mark;
      group.remove();
      redraw();
    }
  }

  /**
   * Draws each host as a router or as an ordinary machine: forwarding can change during a level.
   * @param {string[]} names - Names of the hosts that forward packets now.
   * @returns {void}
   */
  function setRouters(names) {
    for (const entry of hostTexts) {
      entry.forward = names.includes(entry.name);
      entry.kind.textContent = t(kindKey(entry.shape, entry.forward));
      hostGroups[entry.name].classList.toggle('router', entry.forward);
      hostGroups[entry.name].classList.toggle('endpoint', !entry.forward);
    }
  }

  /**
   * Highlights the host the console is on and shows the "your console" caption under it.
   * @param {string} name - Name of the host the console is on now.
   * @returns {void}
   */
  function setConsoleHost(name) {
    for (const [hostName, group] of Object.entries(hostGroups)) {
      group.classList.toggle('console-host', hostName === name);
    }
  }

  /**
   * Computes the points a packet follows between two consecutive hops.
   * @param {import('../engine/network.js').Hop} from - Hop the packet leaves.
   * @param {import('../engine/network.js').Hop} to - Hop the packet reaches.
   * @returns {number[][]} Polyline [x, y] points: host centre, link anchors, host centre.
   */
  function linkPoints(from, to) {
    const points = [hostPos[from.host]];
    const out = anchors[`${from.host}/${from.outIface}`];
    const into = anchors[`${to.host}/${to.inIface}`];
    if (out) {
      points.push(out);
    }
    if (into) {
      points.push(into);
    }
    points.push(hostPos[to.host]);
    return points;
  }

  /**
   * Moves a circle along a polyline.
   * @param {SVGElement} dot - The circle to move.
   * @param {number[][]} points - Polyline points [x, y].
   * @param {number} token - Animation token; the move aborts when it no longer matches.
   * @param {number} [pace] - Share of the usual time the move takes (1 by default).
   * @returns {Promise<void>} Resolves when the move ends or is cancelled.
   */
  function moveAlong(dot, points, token, pace = 1) {
    const lengths = [];
    let total = 0;
    for (let i = 1; i < points.length; i += 1) {
      const length = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      lengths.push(length);
      total += length;
    }
    const duration = pace * Math.max(300, Math.min(1000, total * 2.6));
    return new Promise((resolve) => {
      const start = performance.now();
      /**
       * Animation frame callback.
       * @param {number} now - Current timestamp.
       * @returns {void}
       */
      function frame(now) {
        if (token !== runToken) {
          resolve();
          return;
        }
        const t = Math.min(1, (now - start) / duration);
        let distance = t * total;
        let i = 0;
        while (i < lengths.length - 1 && distance > lengths[i]) {
          distance -= lengths[i];
          i += 1;
        }
        const ratio = lengths[i] === 0 ? 1 : Math.min(1, distance / lengths[i]);
        dot.setAttribute('cx', String(points[i][0] + (points[i + 1][0] - points[i][0]) * ratio));
        dot.setAttribute('cy', String(points[i][1] + (points[i + 1][1] - points[i][1]) * ratio));
        if (t < 1) {
          window.requestAnimationFrame(frame);
        } else {
          resolve();
        }
      }
      window.requestAnimationFrame(frame);
    });
  }

  /**
   * Shows a red cross and a short label above (or below) the host where a packet stopped.
   * @param {string} hostName - Host where the packet stopped.
   * @param {string} outcome - Trace outcome that says why it stopped.
   * @returns {void}
   */
  function showFailure(hostName, outcome) {
    const text = t(FAILURE_KEYS[outcome] || 'topology.failed');
    mark = { group: drawError(hostName, text), redraw: () => showFailure(hostName, outcome) };
  }

  /**
   * Draws the red label with a cross that every error gets.
   * @param {string} hostName - Machine the label belongs to.
   * @param {string} text - Text of the label.
   * @returns {SVGElement} The label.
   */
  function drawError(hostName, text) {
    const { group, left, y } = drawPill(hostName, text, 'failure', 28);
    group.append(svgEl('text', { x: left + 16, y: y + 5, 'text-anchor': 'middle', class: 'failure-cross' }, '✕'));
    return group;
  }

  /**
   * Draws a rounded label next to a machine, inside the drawing.
   * @param {string} hostName - Machine the label belongs to.
   * @param {string} text - Text of the label.
   * @param {string} kind - Prefix of its CSS classes ("failure" or "lookup").
   * @param {number} indent - Space before the text.
   * @param {boolean} [beside] - Put it at one side of the machine, because something leaves it upwards.
   * @returns {{group: SVGElement, left: number, y: number}} The label, its left edge and the height of its centre.
   */
  function drawPill(hostName, text, kind, indent, beside = false) {
    const pos = hostPos[hostName];
    const { half, nameAbove } = hostBoxes[hostName];
    const width = text.length * 6.4 + indent + 6;
    let left = Math.max(4, Math.min(VIEW_WIDTH - width - 4, pos[0] - width / 2));
    // Over the machine, clear of its name; under it when there is no room.
    const over = pos[1] - half[1] - 22 - (nameAbove ? KIND_GAP : 0);
    let y = over >= 14 ? over : pos[1] + half[1] + 20 + (nameAbove ? 0 : KIND_GAP);
    if (beside) {
      const right = pos[0] + half[0] + 12;
      left = right + width + 4 <= VIEW_WIDTH ? right : pos[0] - half[0] - 12 - width;
      y = pos[1];
    }
    const group = svgEl('g', { class: `${kind}-mark` });
    group.append(svgEl('rect', { x: left, y: y - 12, width, height: 24, rx: 12, class: `${kind}-pill` }));
    group.append(svgEl('text', { x: left + indent, y: y + 4, 'text-anchor': 'start', class: `${kind}-text` }, text));
    overlay.append(group);
    return { group, left, y };
  }

  /**
   * Shows which way a machine would send a packet, as its own table says. Nothing travels: the arrow stops at the
   * cable, because the machine does not know whether anybody is there to take the packet.
   * @param {{host: string, local: boolean, dev: (string|null), via: (string|null)}} effect - The "lookup" effect.
   * @returns {void}
   */
  function showLookup(effect) {
    clearAnimation();
    drawLookup(effect);
  }

  /**
   * Draws the arrow and the label of a lookup.
   * @param {{host: string, local: boolean, dev: (string|null), via: (string|null)}} effect - The "lookup" effect.
   * @returns {void}
   */
  function drawLookup(effect) {
    lookupShown = true;
    if (effect.dev === null && !effect.local) {
      showFailure(effect.host, 'net_unreachable_local');
      return;
    }
    let text = t('topology.lookupLocal');
    if (!effect.local) {
      text = effect.via === null ? t('topology.lookupDirect') : t('topology.lookupVia', { ip: effect.via });
    }
    const end = anchors[`${effect.host}/${effect.dev}`];
    const [x, y] = hostPos[effect.host];
    const upwards = end !== undefined && y - end[1] > Math.abs(end[0] - x);
    const { group } = drawPill(effect.host, text, 'lookup', 14, upwards);
    if (end !== undefined) {
      const start = boxEdge(hostPos[effect.host], hostBoxes[effect.host].half, end);
      const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
      const [ux, uy] = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
      const base = [end[0] - ux * ARROW_SIZE, end[1] - uy * ARROW_SIZE];
      const side = ARROW_SIZE / 2;
      const head = [end, [base[0] - uy * side, base[1] + ux * side], [base[0] + uy * side, base[1] - ux * side]];
      group.append(
        svgEl('line', { x1: start[0], y1: start[1], x2: base[0], y2: base[1], class: 'lookup-arrow' }),
        svgEl('polygon', { points: head.map((point) => point.join(',')).join(' '), class: 'lookup-head' }),
      );
    }
    mark = { group, redraw: () => drawLookup(effect) };
  }

  /**
   * Removes the answer of a lookup, if it is on screen.
   * @returns {void}
   */
  function clearLookup() {
    if (lookupShown) {
      clearOverlay();
    }
  }

  /**
   * Plays one trace (request or reply) with a moving dot.
   * @param {import('../engine/network.js').TraceResult} traceResult - Path to play.
   * @param {string} kind - "request" or "reply" (CSS class of the dot).
   * @param {number} token - Animation token.
   * @param {boolean} [markHit] - When true (default), the host that receives the packet is marked as reached.
   * @param {function(PacketEvent): void} [notify] - Told when the packet arrives or is lost.
   * @returns {Promise<void>} Resolves when the path has been played.
   */
  async function playTrace(traceResult, kind, token, markHit = true, notify = () => {}) {
    const hops = traceResult.hops;
    const start = hostPos[hops[0].host];
    const dot = svgEl('circle', { cx: start[0], cy: start[1], r: 7, class: `packet ${kind}` });
    overlay.append(dot);
    for (let i = 0; i < hops.length - 1; i += 1) {
      await moveAlong(dot, linkPoints(hops[i], hops[i + 1]), token);
      if (token !== runToken) {
        return;
      }
    }
    const last = hops[hops.length - 1];
    if (traceResult.outcome === 'delivered') {
      if (markHit) {
        hostGroups[last.host].classList.add('hit');
      }
      notify(kind === 'reply' ? 'returned' : 'arrived');
      await sleep(350);
      dot.remove();
    } else {
      dot.remove();
      showFailure(last.host, traceResult.outcome);
      notify('lost');
    }
  }

  /**
   * What happens to a packet on its way: it leaves, it starts a hop of a trace, it reaches its destination, its reply gets back, or it is lost.
   * @typedef {'sent'|'hop'|'arrived'|'returned'|'lost'} PacketEvent
   */

  /**
   * Shows a packet that gets no answer: it leaves the machine, reaches the cable and is not seen again.
   * @param {import('../engine/network.js').Hop} origin - First hop of the request.
   * @param {number} token - Animation token.
   * @param {function(PacketEvent): void} notify - Told when the packet is given up for lost.
   * @returns {Promise<void>} Resolves when the wait is over.
   */
  async function playSilence(origin, token, notify) {
    const start = hostPos[origin.host];
    const dot = svgEl('circle', { cx: start[0], cy: start[1], r: 7, class: 'packet request' });
    overlay.append(dot);
    await moveAlong(dot, [start, anchors[`${origin.host}/${origin.outIface}`]], token);
    if (token !== runToken) {
      return;
    }
    dot.remove();
    await sleep(900);
    if (token !== runToken) {
      return;
    }
    showSilence(origin.host, null);
    notify('lost');
    await sleep(600);
  }

  /**
   * Animates the packet path of a command (ping or ssh). When the command does not say where the packet was lost, neither
   * does the drawing.
   * @param {{request: import('../engine/network.js').TraceResult, reply: (import('../engine/network.js').TraceResult|null), silent: boolean}} effect - The "animate" effect.
   * @param {{requestOnly?: boolean, onEvent?: function(PacketEvent): void}} [options] - Set requestOnly to play only the way to the
   *   destination, without marking it as reached (a successful ssh: the console highlight moves there instead). onEvent is
   *   told what happens to the packet when it happens.
   * @returns {Promise<void>} Resolves when the animation ends or is cancelled.
   */
  async function animate(effect, options = {}) {
    clearAnimation();
    const token = runToken;
    const notify = options.onEvent || (() => {});
    notify('sent');
    if (effect.silent) {
      await playSilence(effect.request.hops[0], token, notify);
      return;
    }
    await playTrace(effect.request, 'request', token, !options.requestOnly, notify);
    if (options.requestOnly || token !== runToken || effect.request.outcome !== 'delivered' || !effect.reply) {
      return;
    }
    await sleep(200);
    if (token !== runToken) {
      return;
    }
    clearOverlay();
    await playTrace(effect.reply, 'reply', token, true, notify);
  }

  /**
   * Shows the hop number of a machine that answered a trace, on its corner.
   * @param {string} hostName - Machine that answered.
   * @param {number} ttl - Hop number the command prints.
   * @returns {SVGElement} The badge.
   */
  function drawHopBadge(hostName, ttl) {
    const [x, y] = hostPos[hostName];
    const { half } = hostBoxes[hostName];
    const [cx, cy] = [x - half[0], y - half[1]];
    const group = svgEl('g', { class: 'hop-badge' });
    group.append(svgEl('circle', { cx, cy, r: 11 }));
    group.append(svgEl('text', { x: cx, y: cy + 4, 'text-anchor': 'middle' }, String(ttl)));
    overlay.append(group);
    return group;
  }

  /**
   * Shows that nobody answered, next to the last machine the command knows about. It does not say who should have,
   * because the command does not know.
   * @param {string} hostName - Last machine that answered, or the origin.
   * @param {number|null} ttl - First silent hop of a trace, or null for a command without hops (ping, ssh).
   * @returns {void}
   */
  function showSilence(hostName, ttl) {
    const text = ttl === null ? t('topology.noAnswer') : t('topology.silentHop', { ttl });
    mark = { group: drawError(hostName, text), redraw: () => showSilence(hostName, ttl) };
  }

  /**
   * Moves a new dot along part of a path and removes it at the end.
   * @param {import('../engine/network.js').Hop[]} hops - Path.
   * @param {number} end - Position in the path of the machine where the dot stops.
   * @param {string} kind - "request" or "reply" (CSS class of the dot).
   * @param {number} token - Animation token.
   * @returns {Promise<void>} Resolves when the dot gets there or the animation is cancelled.
   */
  async function travel(hops, end, kind, token) {
    const [x, y] = hostPos[hops[0].host];
    const dot = svgEl('circle', { cx: x, cy: y, r: 7, class: `packet ${kind}` });
    overlay.append(dot);
    for (let i = 0; i < end && token === runToken; i += 1) {
      await moveAlong(dot, linkPoints(hops[i], hops[i + 1]), token, TRACE_PACE);
    }
    dot.remove();
  }

  /**
   * Plays what traceroute or tracert found out, hop by hop as the real ones work: a packet leaves for each hop, the
   * machine it reaches answers, and it gets its hop number when the answer is back. The packet of the first silent hop
   * vanishes at the last machine that answered, even if the real one went further.
   * @param {import('../shell/common.js').Effect} effect - The "trace" effect.
   * @param {{onEvent?: function(PacketEvent): void}} [options] - onEvent is told what happens when it happens.
   * @returns {Promise<void>} Resolves when the animation ends or is cancelled.
   */
  async function showTrace({ request: { hops }, answers, silentTtl, reached }, { onEvent = () => {} } = {}) {
    clearAnimation();
    const token = runToken;
    const badges = {};
    for (const [index, { ttl, hop, reply }] of answers.entries()) {
      if (index >= DRAWN_PROBES) {
        // A long path or a loop: the numbers keep coming, without the trips.
        await sleep(80);
      } else if (reply !== null) {
        onEvent('hop');
        await travel(hops, hop, 'request', token);
        if (token === runToken) {
          await travel(reply.hops, reply.hops.length - 1, 'reply', token);
        }
      }
      if (token !== runToken) {
        return;
      }
      if (ttl > 0) {
        const { host } = hops[hop];
        // In a loop the same machine answers again: the last number stays.
        badges[host]?.remove();
        badges[host] = drawHopBadge(host, ttl);
      }
    }
    const final = answers[answers.length - 1];
    const at = final === undefined ? 0 : final.hop;
    if (silentTtl !== null) {
      onEvent('hop');
      await travel(hops, at, 'request', token);
      await sleep(600);
      if (token !== runToken) {
        return;
      }
    }
    const { host } = hops[at];
    if (reached) {
      hostGroups[host].classList.add('hit');
      onEvent('returned');
    } else if (final !== undefined && final.error !== undefined) {
      showFailure(host, final.error);
      onEvent('lost');
    } else if (silentTtl !== null) {
      showSilence(host, silentTtl);
      onEvent('lost');
    }
    await sleep(600);
  }

  return { render, animate, showTrace, clearAnimation, setConsoleHost, setRouters, showLookup, clearLookup, relabel };
}
