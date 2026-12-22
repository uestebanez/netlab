/**
 * SVG drawing of the lab and the packet-path animation. Positions come from the level
 * file (host `pos`, segment `from`/`to`); there is no auto-layout.
 * @module ui/topology
 */

import { t } from '../i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_WIDTH = 760;
const VIEW_HEIGHT = 400;
const HOST_WIDTH = 124;
const HOST_HEIGHT = 44;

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
 * Finds where the line from a box centre towards a target leaves the box.
 * @param {number[]} center - Box centre [x, y].
 * @param {number[]} target - Point the line goes to [x, y].
 * @returns {number[]} Point on the box border [x, y].
 */
function boxEdge(center, target) {
  const dx = target[0] - center[0];
  const dy = target[1] - center[1];
  if (dx === 0 && dy === 0) {
    return center;
  }
  const sx = dx === 0 ? Infinity : HOST_WIDTH / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : HOST_HEIGHT / 2 / Math.abs(dy);
  const s = Math.min(sx, sy);
  return [center[0] + s * dx, center[1] + s * dy];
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
 * @returns {{render: function(Object): void, animate: function(Object): Promise<void>, clearAnimation: function(): void, setConsoleHost: function(string): void, setRouters: function(string[]): void, relabel: function(Object): void}} View controller.
 */
export function createTopology(root) {
  let svg = null;
  let overlay = null;
  let hostPos = {};
  let anchors = {};
  let hostGroups = {};
  /** Translatable texts of each host box. */
  let hostTexts = [];
  /** Failure mark on screen, kept so it can be redrawn in another language (null when there is none). */
  let failure = null;
  let runToken = 0;

  /**
   * Removes the packet and failure marks of the running animation.
   * @returns {void}
   */
  function clearOverlay() {
    failure = null;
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
   * Draws the label of a segment: above a vertical bar, left of a horizontal one.
   * @param {SVGElement} parent - Group that receives the text.
   * @param {{label: string, from: number[], to: number[]}} segment - Segment definition.
   * @returns {void}
   */
  function drawSegmentLabel(parent, segment) {
    const vertical = Math.abs(segment.to[1] - segment.from[1]) >= Math.abs(segment.to[0] - segment.from[0]);
    if (vertical) {
      const top = Math.min(segment.from[1], segment.to[1]);
      parent.append(svgEl('text', { x: segment.from[0], y: top - 10, 'text-anchor': 'middle', class: 'segment-label' }, segment.label));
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
        const edge = boxEdge(host.pos, anchor);
        linkLayer.append(svgEl('line', { x1: host.pos[0], y1: host.pos[1], x2: anchor[0], y2: anchor[1], class: 'link-line' }));
        drawLinkLabel(labelLayer, edge, anchor, iface.name, iface.address.split('/')[0]);
      }
    }

    for (const host of level.hosts) {
      const classes = ['host', host.forward ? 'router' : 'endpoint'];
      const group = svgEl('g', { class: classes.join(' ') });
      group.append(svgEl('rect', {
        x: host.pos[0] - HOST_WIDTH / 2, y: host.pos[1] - HOST_HEIGHT / 2, width: HOST_WIDTH, height: HOST_HEIGHT, rx: 10, class: 'host-box',
      }));
      group.append(svgEl('text', { x: host.pos[0], y: host.pos[1] - 2, 'text-anchor': 'middle', class: 'host-name' }, host.name));
      const kind = svgEl('text', { x: host.pos[0], y: host.pos[1] + 13, 'text-anchor': 'middle', class: 'host-kind' });
      group.append(kind);
      // Every host carries the caption; the style only shows it on the console host.
      const caption = svgEl('text', {
        x: host.pos[0], y: host.pos[1] + HOST_HEIGHT / 2 + 14, 'text-anchor': 'middle', class: 'console-caption',
      });
      group.append(caption);
      hostTexts.push({ name: host.name, kind, caption, forward: host.forward });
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
    for (const { kind, caption, forward } of hostTexts) {
      kind.textContent = t(forward ? 'topology.router' : 'topology.host');
      caption.textContent = t('topology.console');
    }
    if (failure !== null) {
      const { hostName, outcome, mark } = failure;
      mark.remove();
      showFailure(hostName, outcome);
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
      entry.kind.textContent = t(entry.forward ? 'topology.router' : 'topology.host');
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
   * @returns {Promise<void>} Resolves when the move ends or is cancelled.
   */
  function moveAlong(dot, points, token) {
    const lengths = [];
    let total = 0;
    for (let i = 1; i < points.length; i += 1) {
      const length = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      lengths.push(length);
      total += length;
    }
    const duration = Math.max(300, Math.min(1000, total * 2.6));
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
    const pos = hostPos[hostName];
    const below = pos[1] < 70;
    const y = below ? pos[1] + HOST_HEIGHT / 2 + 20 : pos[1] - HOST_HEIGHT / 2 - 18;
    const width = text.length * 6.4 + 34;
    const group = svgEl('g', { class: 'failure-mark' });
    group.append(svgEl('rect', { x: pos[0] - width / 2, y: y - 12, width, height: 24, rx: 12, class: 'failure-pill' }));
    group.append(svgEl('text', { x: pos[0] - width / 2 + 16, y: y + 5, 'text-anchor': 'middle', class: 'failure-cross' }, '✕'));
    group.append(svgEl('text', { x: pos[0] - width / 2 + 28, y: y + 4, 'text-anchor': 'start', class: 'failure-text' }, text));
    overlay.append(group);
    failure = { hostName, outcome, mark: group };
  }

  /**
   * Plays one trace (request or reply) with a moving dot.
   * @param {import('../engine/network.js').TraceResult} traceResult - Path to play.
   * @param {string} kind - "request" or "reply" (CSS class of the dot).
   * @param {number} token - Animation token.
   * @param {boolean} [markHit] - When true (default), the host that receives the packet is marked as reached.
   * @returns {Promise<void>} Resolves when the path has been played.
   */
  async function playTrace(traceResult, kind, token, markHit = true) {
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
      await sleep(350);
      dot.remove();
    } else {
      dot.remove();
      showFailure(last.host, traceResult.outcome);
    }
  }

  /**
   * Animates the packet path of a command (ping, ip route get or ssh).
   * @param {{request: import('../engine/network.js').TraceResult, reply: (import('../engine/network.js').TraceResult|null)}} effect - The "animate" effect.
   * @param {{requestOnly?: boolean}} [options] - Set requestOnly to play only the way to the destination, without marking it
   *   as reached (a successful ssh: the console highlight moves there instead).
   * @returns {Promise<void>} Resolves when the animation ends or is cancelled.
   */
  async function animate(effect, options = {}) {
    clearAnimation();
    const token = runToken;
    await playTrace(effect.request, 'request', token, !options.requestOnly);
    if (options.requestOnly || token !== runToken || effect.request.outcome !== 'delivered' || !effect.reply) {
      return;
    }
    await sleep(200);
    if (token !== runToken) {
      return;
    }
    clearOverlay();
    await playTrace(effect.reply, 'reply', token);
  }

  return { render, animate, clearAnimation, setConsoleHost, setRouters, relabel };
}
