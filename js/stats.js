/**
 * Usage statistics: counts visits and levels started and solved in GoatCounter, without cookies.
 * Only level ids and the system being played are sent, never what the player types. It talks to the
 * documented counting endpoint directly, so no third-party script runs in the page.
 * @module stats
 */

const ENDPOINT = 'https://netlab.goatcounter.com/count';
/** Hosts of a development copy: nothing is sent from them. */
const LOCAL_HOST = /^(localhost|\[::1\]|127\..*|10\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*)$/;

/** Levels already counted as started / solved since the page was loaded ("<level id>/<system>"). */
const started = new Set();
const solved = new Set();

/**
 * Builds the address that counts one hit.
 * @param {{path: string, event: boolean, referrer?: string}} hit - path: name shown in the dashboard;
 *   event: true for something that happened in the page, false for a visit; referrer: page the visitor came from.
 * @returns {string} Address to request.
 */
export function hitUrl(hit) {
  const params = new URLSearchParams({ p: hit.path, t: hit.event ? hit.path : 'netlab' });
  if (hit.event) {
    params.set('e', 'true');
  }
  if (hit.referrer) {
    params.set('r', hit.referrer);
  }
  params.set('s', String(window.screen.width));
  // Avoids a cached answer.
  params.set('rnd', Math.random().toString(36).slice(2, 7));
  return `${ENDPOINT}?${params}`;
}

/**
 * Sends one hit in the background. A blocked or failed request never affects the game. On a development
 * copy it only writes the address to the console, at debug level.
 * @param {{path: string, event: boolean, referrer?: string}} hit - Hit to count.
 * @returns {void}
 */
function send(hit) {
  try {
    const url = hitUrl(hit);
    if (LOCAL_HOST.test(window.location.hostname)) {
      console.debug(`[stats] not sent: ${url}`);
      return;
    }
    // Automated browsers are not players.
    if (!navigator.webdriver) {
      navigator.sendBeacon(url);
    }
  } catch {
    // Statistics are optional.
  }
}

/**
 * Counts a visit to the page.
 * @returns {void}
 */
export function countVisit() {
  send({ path: '/', event: false, referrer: document.referrer });
}

/**
 * Counts a level as started, once per page load.
 * @param {string} levelId - Level id.
 * @param {string} system - System being played ("linux" or "windows").
 * @returns {void}
 */
export function countLevelStarted(levelId, system) {
  const key = `${levelId}/${system}`;
  if (!started.has(key)) {
    started.add(key);
    send({ path: `${key}/started`, event: true });
  }
}

/**
 * Counts a level as solved, once per page load. Solves of levels not counted as started (replays of a
 * level solved in an earlier visit) are left out, so both figures can be compared.
 * @param {string} levelId - Level id.
 * @param {string} system - System being played ("linux" or "windows").
 * @returns {void}
 */
export function countLevelSolved(levelId, system) {
  const key = `${levelId}/${system}`;
  if (started.has(key) && !solved.has(key)) {
    solved.add(key);
    send({ path: `${key}/solved`, event: true });
  }
}
