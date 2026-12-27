/**
 * Game controller: level loading, goal checking, undo/reset, command counting and
 * progress persistence. It owns the simulated network and talks to the UI only
 * through small functions that return plain "view" objects.
 * @module game
 */

import { parseIp } from './engine/ip.js';
import { createNetwork, cloneNetwork, getHost, isLocalAddress, ping, trace, hasRoute, hasRule, hasAddress } from './engine/network.js';
import * as linux from './shell/linux.js';
import * as windows from './shell/windows.js';

/** Progress of each system. The Linux key has no system in its name because it is older than Windows mode. */
const PROGRESS_KEYS = { linux: 'netlab.progress.v1', windows: 'netlab.progress.windows.v1' };
const LAST_LEVEL_KEY = 'netlab.lastLevel.v1';
const SYSTEM_KEY = 'netlab.system.v1';
const DEFAULT_SYSTEM = 'linux';
/** Console dialect of each system: every module offers execute(), prompt(), CONNECTION_LOST and PACKET_TTL. */
const SHELLS = { linux, windows };

/**
 * Operating system the machines of the lab run, except those whose level file fixes another one.
 * @typedef {'linux'|'windows'} System
 */

/**
 * Index of the levels, as stored in levels/index.json.
 * @typedef {Object} LevelIndex
 * @property {{id: string, tab: string, title: string, levels: {id: string, title: string}[]}[]} groups - Level groups in display order (tab = short label of the top-bar tab; an empty levels list means "coming soon").
 */

/**
 * Availability of a level group: playable, still locked by the previous group, or not written yet.
 * @typedef {'open'|'locked'|'soon'} GroupState
 */

/**
 * Snapshot of the game handed to the UI after every action.
 * @typedef {Object} GameView
 * @property {import('./engine/network.js').Level} level - Current level definition.
 * @property {import('./engine/network.js').Network} network - Current network (read-only for the UI).
 * @property {boolean[]} goalStates - Whether each goal currently holds.
 * @property {boolean} solved - True when all goals hold.
 * @property {number} commandCount - State-changing commands applied (undo decrements it).
 * @property {boolean} canUndo - True when there is something to undo.
 * @property {boolean} justSolved - True only on the action that solved the level.
 * @property {boolean} firstSolve - True only when that action solved the level for the first time in its system (not a re-solve).
 * @property {string} consoleHost - Name of the host the console is on now (the level's console host, or the last one entered with ssh).
 * @property {string[]} hiddenHosts - Names of the hosts marked `hidden` in the level that have not been discovered yet.
 */

/**
 * Saved progress of one system.
 * @typedef {Object} Progress
 * @property {Object<string, number>} solved - Best command count per solved level id.
 */

/**
 * Options of createGame.
 * @typedef {Object} GameOptions
 * @property {Storage} [storage] - Storage used for progress and the chosen system (defaults to localStorage when available).
 * @property {function(string): Promise<Object>} [fetchJson] - Loader for JSON files (defaults to fetch).
 */

/**
 * Returns window.localStorage when it is usable.
 * @returns {Storage|null} The storage, or null when unavailable.
 */
function defaultStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch (error) {
    return null;
  }
}

/**
 * Reads the system chosen in an earlier visit.
 * @param {Storage|null} storage - Where the choice is kept.
 * @returns {System} Stored system, or Linux when nothing valid is stored or storage is blocked.
 */
function loadStoredSystem(storage) {
  try {
    const stored = storage === null ? null : storage.getItem(SYSTEM_KEY);
    return stored !== null && Object.hasOwn(SHELLS, stored) ? stored : DEFAULT_SYSTEM;
  } catch (error) {
    return DEFAULT_SYSTEM;
  }
}

/**
 * Fetches and parses a JSON file over http. "no-cache" makes the browser ask the server whether its copy is still valid.
 * @param {string} url - Relative URL.
 * @returns {Promise<Object>} Parsed JSON.
 */
async function defaultFetchJson(url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`cannot load ${url} (HTTP ${response.status})`);
  }
  return response.json();
}

/**
 * Evaluates one goal against a network (and, for the goals about what the player did, the commands run and the masks chosen so far).
 * @param {import('./engine/network.js').Network} network - Current network.
 * @param {import('./engine/network.js').Goal} goal - Goal definition.
 * @param {{command: string, dst: (string|null), src: (string|null|undefined), table: (string|undefined), ok: (boolean|undefined), drop: (string|null|undefined), host: string}[]} [ranCommands] - "ran" effects collected in this level, with the host whose console ran each command.
 * @param {number[]} [triedMasks] - Prefix lengths chosen in the mask control of this level.
 * @returns {boolean} True when the goal holds now.
 */
export function evaluateGoal(network, goal, ranCommands = [], triedMasks = []) {
  if (goal.type === 'all') {
    return goal.goals.every((part) => evaluateGoal(network, part, ranCommands, triedMasks));
  }
  if (goal.type === 'maskTried') {
    return triedMasks.some((prefixLen) => prefixLen >= (goal.min ?? 0) && prefixLen <= (goal.max ?? 32));
  }
  if (goal.type === 'commandRun') {
    // A list holds one command per system: any of them will do.
    const commands = [goal.command].flat();
    return ranCommands.some((entry) => commands.includes(entry.command)
      && (goal.dst === undefined || entry.dst === goal.dst)
      && (goal.src === undefined || entry.src === goal.src)
      && (goal.table === undefined || entry.table === goal.table)
      && (goal.ok === undefined || entry.ok === goal.ok)
      && (goal.drop === undefined || entry.drop === goal.drop)
      && (goal.host === undefined || entry.host === goal.host));
  }
  if (goal.type === 'ping') {
    const dst = parseIp(goal.to);
    if (dst === null) {
      return false;
    }
    const outcome = ping(network, goal.from, dst);
    if (!outcome.ok) {
      return false;
    }
    const path = outcome.request.hops.map((hop) => hop.host);
    if (goal.via && !goal.via.every((name) => path.includes(name))) {
      return false;
    }
    if (goal.notVia && goal.notVia.some((name) => path.includes(name))) {
      return false;
    }
    return true;
  }
  if (goal.type === 'noPing') {
    const dst = parseIp(goal.to);
    return dst !== null && !ping(network, goal.from, dst).ok;
  }
  if (goal.type === 'noLoop') {
    // A list holds several destinations: none of them may loop. Any other way of failing is not a loop.
    return [goal.to].flat().every((text) => {
      const dst = parseIp(text);
      return dst !== null && trace(network, goal.from, dst).outcome !== 'ttl_exceeded';
    });
  }
  if (goal.type === 'forwardingOff') {
    const host = network.hosts.find((h) => h.name === goal.host);
    return host !== undefined && host.interfaces.every((iface) => !iface.forward);
  }
  if (goal.type === 'ruleExists') {
    return hasRule(network, goal.host, goal.from, goal.table);
  }
  if (goal.type === 'routeExists') {
    return hasRoute(network, goal.host, goal.dst, goal.gateway);
  }
  if (goal.type === 'routeAbsent') {
    return !hasRoute(network, goal.host, goal.dst, goal.gateway);
  }
  if (goal.type === 'addressExists') {
    const count = getHost(network, goal.host).interfaces.flatMap((iface) => iface.addresses).length;
    return hasAddress(network, goal.host, goal.address) && (!goal.only || count === 1);
  }
  if (goal.type === 'addressAbsent') {
    return !hasAddress(network, goal.host, goal.address);
  }
  if (goal.type === 'maxStaticRoutes') {
    const host = network.hosts.find((h) => h.name === goal.host);
    return host !== undefined && host.routes.filter((r) => r.proto !== 'kernel').length <= goal.max;
  }
  return false;
}

/**
 * Tells which machines the effects of a command give away: the ones that answer, according to what the
 * command prints, and the one entered with ssh. The machines a packet only goes through are not among them.
 * @param {import('./shell/common.js').Effect[]} effects - Effects of one command.
 * @returns {string[]} Host names (a name may appear more than once).
 */
export function answeringHosts(effects) {
  return effects.flatMap((effect) => {
    if (effect.type === 'animate') {
      const { request, ok, silent } = effect;
      if (ok) {
        return [request.hops[request.hops.length - 1].host];
      }
      return !silent && request.reporter !== null ? [request.reporter.host] : [];
    }
    if (effect.type === 'trace') {
      return effect.answers.map((answer) => effect.request.hops[answer.hop].host);
    }
    return effect.type === 'session' && effect.action === 'push' ? [effect.host] : [];
  });
}

/**
 * Creates the game controller.
 * @param {GameOptions} [options] - Optional storage and loader overrides (useful outside the browser).
 * @returns {Object} Controller with loadIndex, loadLevel, run, tryMask, undo, reset, getView, getSystem, getPrompt, getProgress, getSharedProgress, isGroupUnlocked, groupState, isLevelUnlocked, firstUnsolvedLevelOf, nextLevelId, firstLevelOfNextGroup and lastLevelId.
 */
export function createGame(options = {}) {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const fetchJson = options.fetchJson || defaultFetchJson;

  /** @type {LevelIndex|null} */
  let index = null;
  let level = null;
  let network = null;
  /** System of the level being played. */
  let system = loadStoredSystem(storage);
  let undoStack = [];
  let commandCount = 0;
  let goalStates = [];
  let solved = false;
  /** True when the last recorded solve was the first one for that level. */
  let lastSolveWasFirst = false;
  /** "ran" effects of the current level; cleared on load/reset, untouched by undo. */
  let ranCommands = [];
  /** Prefix lengths chosen in the mask control of the current level; cleared on load/reset, untouched by undo. */
  let triedMasks = [];
  /** Console sessions, oldest first: the last one is the host the console is on. `ip` is the address used to enter it. */
  let sessions = [];
  /** Names of the hosts discovered in the current level; cleared on load/reset, untouched by undo. */
  let discovered = new Set();

  /**
   * Finds the console dialect of a host: the one of the system being played, unless the level gives that host another one.
   * @param {string} hostName - Host name.
   * @returns {Object} Its shell module.
   */
  function shellOf(hostName) {
    return SHELLS[level?.hosts.find((host) => host.name === hostName)?.system ?? system];
  }

  /**
   * Reads the saved progress of a system: solving a level in one does not mark it in the other.
   * @param {System} [ofSystem] - System asked about (defaults to the one being played).
   * @returns {Progress} Saved progress (empty when nothing is stored).
   */
  function getProgress(ofSystem = system) {
    try {
      const raw = storage === null ? null : storage.getItem(PROGRESS_KEYS[ofSystem]);
      const parsed = raw === null ? null : JSON.parse(raw);
      if (parsed !== null && typeof parsed === 'object' && parsed.solved && typeof parsed.solved === 'object') {
        return { solved: parsed.solved };
      }
    } catch (error) {
      // Corrupted storage: start from scratch.
    }
    return { solved: {} };
  }

  /**
   * Joins the progress of all systems. Unlocking and the story use it, so that switching systems never
   * takes the player out of a level already reached.
   * @returns {{solved: Object<string, boolean>}} Level ids solved in at least one system.
   */
  function getSharedProgress() {
    const ids = Object.keys(SHELLS).flatMap((name) => Object.keys(getProgress(name).solved));
    return { solved: Object.fromEntries(ids.map((id) => [id, true])) };
  }

  /**
   * Saves that the current level was solved in the current system, keeping the best command count.
   * @returns {boolean} True when the level had never been solved before in this system.
   */
  function recordSolved() {
    if (storage === null) {
      return false;
    }
    const progress = getProgress();
    const previous = progress.solved[level.id];
    progress.solved[level.id] = previous === undefined ? commandCount : Math.min(previous, commandCount);
    try {
      storage.setItem(PROGRESS_KEYS[system], JSON.stringify(progress));
    } catch (error) {
      // Storage full or blocked: progress is simply not saved.
    }
    return previous === undefined;
  }

  /**
   * Tells whether every level of a group is solved, in any system.
   * @param {{levels: {id: string}[]}} group - Group entry of the level index.
   * @returns {boolean} True when the group has at least one level and all of them are solved.
   */
  function isGroupComplete(group) {
    const done = getSharedProgress().solved;
    return group.levels.length > 0 && group.levels.every((entry) => done[entry.id] !== undefined);
  }

  /**
   * Looks up a group of the loaded index.
   * @param {string} groupId - Group id.
   * @returns {number} Position of the group in the index order, or -1 when unknown or the index is not loaded.
   */
  function groupPosition(groupId) {
    return index === null ? -1 : index.groups.findIndex((group) => group.id === groupId);
  }

  /**
   * Tells whether the progress rule unlocks a group (independent of the group having levels or not).
   * The first two groups ("Academia" and "Nivel 1") are always unlocked; every later group needs
   * the previous one to have levels and to be fully solved.
   * @param {string} groupId - Group id.
   * @returns {boolean} True when the group is unlocked.
   */
  function isGroupUnlocked(groupId) {
    const position = groupPosition(groupId);
    if (position < 0) {
      return false;
    }
    if (position < 2) {
      return true;
    }
    return isGroupComplete(index.groups[position - 1]);
  }

  /**
   * Classifies a group: empty groups are "soon", the others are "open" or "locked" by the unlock rule.
   * @param {string} groupId - Group id.
   * @returns {GroupState} State of the group ("soon" also for unknown ids).
   */
  function groupState(groupId) {
    const position = groupPosition(groupId);
    if (position < 0 || index.groups[position].levels.length === 0) {
      return 'soon';
    }
    return isGroupUnlocked(groupId) ? 'open' : 'locked';
  }

  /**
   * Recomputes the goal states and the solved flag.
   * @param {boolean} record - Whether a newly solved level is saved to the progress.
   * @returns {boolean} True when the level has just become solved.
   */
  function refreshGoals(record) {
    goalStates = level.goals.map((goal) => evaluateGoal(network, goal, ranCommands, triedMasks));
    const allMet = goalStates.every(Boolean);
    if (allMet) {
      // Nothing is left to hide once the level is solved.
      for (const host of level.hosts) {
        discovered.add(host.name);
      }
    }
    if (allMet && !solved) {
      solved = true;
      if (record) {
        lastSolveWasFirst = recordSolved();
      }
      return record;
    }
    if (!allMet) {
      solved = false;
    }
    return false;
  }

  /**
   * Builds the view handed to the UI.
   * @param {boolean} justSolved - Whether this action solved the level.
   * @returns {GameView} The view.
   */
  function getView(justSolved = false) {
    return {
      level,
      network,
      goalStates: goalStates.slice(),
      solved,
      commandCount,
      canUndo: undoStack.length > 0,
      justSolved,
      firstSolve: justSolved && lastSolveWasFirst,
      consoleHost: sessions[sessions.length - 1].host,
      hiddenHosts: level.hosts.filter((host) => host.hidden && !discovered.has(host.name)).map((host) => host.name),
    };
  }

  /**
   * Rebuilds the network of the current level, puts the console back on the level's host and clears undo and counters.
   * @returns {void}
   */
  function startFresh() {
    network = createNetwork(level);
    sessions = [{ host: level.console, ip: null }];
    undoStack = [];
    commandCount = 0;
    solved = false;
    ranCommands = [];
    triedMasks = [];
    discovered = new Set();
    refreshGoals(false);
  }

  /**
   * Closes the ssh sessions that came in through an address its machine no longer has, and the ones opened from them.
   * @returns {boolean} True when some session was closed.
   */
  function dropLostSessions() {
    const lost = sessions.findIndex(({ host, ip }) => ip !== null && !isLocalAddress(getHost(network, host), parseIp(ip)));
    if (lost === -1) {
      return false;
    }
    sessions = sessions.slice(0, lost);
    return true;
  }

  return {
    /**
     * Loads levels/index.json.
     * @returns {Promise<LevelIndex>} The level index.
     */
    async loadIndex() {
      index = await fetchJson('levels/index.json');
      return index;
    },

    /**
     * Loads a level file and starts it. The system changes together with the level, never before.
     * @param {string} id - Level id.
     * @param {System} [nextSystem] - System to play it on (by default, the current one).
     * @param {function(): boolean} [isWanted] - Asked once the file has arrived: false drops the load,
     *   because another one was requested meanwhile.
     * @returns {Promise<GameView|null>} Initial view of the level, or null when the load was dropped.
     */
    async loadLevel(id, nextSystem = system, isWanted = () => true) {
      const definition = await fetchJson(`levels/${id}.json`);
      if (!isWanted()) {
        return null;
      }
      level = definition;
      system = nextSystem;
      startFresh();
      if (storage !== null) {
        try {
          storage.setItem(LAST_LEVEL_KEY, id);
          storage.setItem(SYSTEM_KEY, system);
        } catch (error) {
          // Not saving the last level or the system is harmless.
        }
      }
      return getView();
    },

    /**
     * Executes one command line and re-checks the goals.
     * @param {string} line - Command typed by the player.
     * @returns {{output: string, effects: import('./shell/common.js').Effect[], view: GameView}} Shell output, effects and the new view.
     */
    run(line) {
      const snapshot = cloneNetwork(network);
      const runHost = sessions[sessions.length - 1].host;
      const outcome = shellOf(runHost).execute(line, {
        network,
        hostName: runHost,
        sessions: sessions.slice(),
        ttlOf: (name) => shellOf(name).PACKET_TTL,
      });
      if (outcome.effects.some((effect) => effect.type === 'mutate')) {
        undoStack.push(snapshot);
        commandCount += 1;
      }
      let { output } = outcome;
      for (const effect of outcome.effects) {
        if (effect.type === 'ran') {
          const { command, dst, src, table, ok, drop } = effect;
          ranCommands.push({ command, dst, src, table, ok, drop, host: runHost });
        } else if (effect.type === 'session') {
          if (effect.action === 'push') {
            sessions.push({ host: effect.host, ip: effect.ip });
          } else if (effect.action === 'pop' && sessions.length > 1) {
            sessions.pop();
          }
        }
      }
      if (dropLostSessions()) {
        // The message comes from the machine the ssh was started on, where the console is back.
        output = [output, shellOf(sessions[sessions.length - 1].host).CONNECTION_LOST].filter((text) => text !== '').join('\n');
      }
      for (const name of answeringHosts(outcome.effects)) {
        discovered.add(name);
      }
      const justSolved = refreshGoals(true);
      return { output, effects: outcome.effects, view: getView(justSolved) };
    },

    /**
     * Records a mask chosen in the mask control and re-checks the goals. The network does not change.
     * @param {number} prefixLen - Prefix length chosen.
     * @returns {GameView} The new view.
     */
    tryMask(prefixLen) {
      triedMasks.push(prefixLen);
      return getView(refreshGoals(true));
    },

    /**
     * Restores the state before the last state-changing command.
     * @returns {GameView} The new view.
     */
    undo() {
      let justSolved = false;
      if (undoStack.length > 0) {
        network = undoStack.pop();
        commandCount -= 1;
        dropLostSessions();
        justSolved = refreshGoals(true);
      }
      return getView(justSolved);
    },

    /**
     * Reloads the current level from its definition.
     * @returns {GameView} The new view.
     */
    reset() {
      startFresh();
      return getView();
    },

    /**
     * Returns the current view without changing anything.
     * @returns {GameView} The view.
     */
    getView() {
      return getView();
    },

    /**
     * Returns the system of the level being played (before any level, the one chosen last).
     * @returns {System} "linux" or "windows".
     */
    getSystem() {
      return system;
    },

    /**
     * Returns the prompt of the host the console is on now, as its system writes it.
     * @returns {string} Prompt text.
     */
    getPrompt() {
      // Before the first level is loaded there is no session yet.
      const hostName = sessions.length === 0 ? 'A' : sessions[sessions.length - 1].host;
      return shellOf(hostName).prompt(hostName, sessions.length > 1);
    },

    getProgress,

    getSharedProgress,

    isGroupUnlocked,

    groupState,

    /**
     * Tells whether a level can be played: its group is open and every earlier level of the group is solved
     * in any system (levels inside a group are played in order). A level already solved stays open, even if a new one
     * was added before it.
     * @param {string} levelId - Level id.
     * @returns {boolean} True when the level is playable.
     */
    isLevelUnlocked(levelId) {
      if (index === null) {
        return false;
      }
      const group = index.groups.find((g) => g.levels.some((l) => l.id === levelId));
      if (group === undefined || groupState(group.id) !== 'open') {
        return false;
      }
      const done = getSharedProgress().solved;
      const position = group.levels.findIndex((l) => l.id === levelId);
      return done[levelId] !== undefined
        || group.levels.slice(0, position).every((entry) => done[entry.id] !== undefined);
    },

    /**
     * Picks the level to play when a group is chosen: the first one unsolved in the current system, else the first one.
     * @param {string} groupId - Group id.
     * @returns {string|null} Level id, or null when the group is unknown or has no levels.
     */
    firstUnsolvedLevelOf(groupId) {
      const position = groupPosition(groupId);
      if (position < 0 || index.groups[position].levels.length === 0) {
        return null;
      }
      const done = getProgress().solved;
      const levels = index.groups[position].levels;
      const pending = levels.find((entry) => done[entry.id] === undefined);
      return (pending === undefined ? levels[0] : pending).id;
    },

    /**
     * Finds the level that follows the current one in the index order.
     * @returns {string|null} Next level id, or null at the end or when the next level is in a locked group.
     */
    nextLevelId() {
      if (index === null || level === null) {
        return null;
      }
      const entries = index.groups.flatMap((group) => group.levels.map((l) => ({ id: l.id, groupId: group.id })));
      const position = entries.findIndex((entry) => entry.id === level.id);
      if (position < 0 || position + 1 >= entries.length) {
        return null;
      }
      const next = entries[position + 1];
      return groupState(next.groupId) === 'open' ? next.id : null;
    },

    /**
     * Finds the first level of the group that follows the group of the current level.
     * @returns {string|null} Level id, or null when the current group is the last one or the next group is locked or empty.
     */
    firstLevelOfNextGroup() {
      if (index === null || level === null) {
        return null;
      }
      const position = index.groups.findIndex((group) => group.levels.some((l) => l.id === level.id));
      if (position < 0 || position + 1 >= index.groups.length) {
        return null;
      }
      const next = index.groups[position + 1];
      return groupState(next.id) === 'open' ? next.levels[0].id : null;
    },

    /**
     * Returns the id of the level played last, if it was saved.
     * @returns {string|null} Level id, or null.
     */
    lastLevelId() {
      try {
        return storage === null ? null : storage.getItem(LAST_LEVEL_KEY);
      } catch (error) {
        return null;
      }
    },
  };
}
