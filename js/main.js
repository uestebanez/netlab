/**
 * Bootstraps netlab: creates the game, the console, the topology and the tutor and wires them together.
 * @module main
 */

import { createGame } from './game.js';
import { formatIp } from './engine/ip.js';
import { isForwarding } from './engine/network.js';
import { createConsole } from './ui/console.js';
import { addressText, createAddressPicker } from './ui/address-picker.js';
import { createKeypad } from './ui/keypad.js';
import { findAddresses } from './ui/command-tree.js';
import { createTopology } from './ui/topology.js';
import { createDrawingView } from './ui/drawing-view.js';
import { createTutor } from './ui/tutor.js';
import { showStory } from './ui/story.js';
import { showMap } from './ui/map.js';
import { isSoundOn, setSoundOn, playSound } from './sounds.js';
import { countVisit, countLevelStarted, countLevelSolved } from './stats.js';
import {
  t,
  getLanguage,
  setLanguage,
  loadStoredLanguage,
  storeLanguage,
  overlayLevel,
  overlayWindowsLevel,
  overlayIndex,
  overlayMap,
  overlayStory,
} from './i18n.js';

/** What sounds after a command that only reads the machine it runs on, by the name the shells report in both systems. */
const READING_SOUNDS = { 'ip-addr': 'listed', 'ip-route-show': 'listed', 'ip-rule-show': 'listed', 'ip-route-get': 'queried' };
/** What sounds when something happens to the packet of a ping, of a trace and of an ssh. */
const PING_SOUNDS = { sent: 'sent', returned: 'returned', lost: 'failed' };
const TRACE_SOUNDS = { hop: 'scanned', returned: 'located', lost: 'failed' };
const SSH_SOUNDS = { sent: 'dialing', arrived: 'connected', lost: 'failed' };
/** Pause between the sound of a command and the one of a solved level, in milliseconds. */
const SOUND_PAUSE = 600;
/** Time to see the answer of the last command before the result window opens on phones, in milliseconds. */
const RESULT_PAUSE = 700;
/** Second part of the game. */
const SEQUEL_URL = 'https://netpolar.estebanez.me';
const STORY_HIDDEN_KEY = 'netlab.storyHidden.v1';
/** Level that closes the campaign: solving it opens the final transmission. */
const ENDING_LEVEL_ID = '7-3-no-reply-for-them';
/** Whether the story already opened by itself during this visit. */
let storyAutoShown = false;

const game = createGame();
let currentView = null;
/** Number of ssh animations still on their way; while any runs, the console highlight waits for it to arrive. */
let pendingHostMoves = 0;
/** Level on screen with its texts in the current language and system (null until one is loaded). */
let shownLevel = null;
/** Why the game could not be loaded, kept to show the message again in another language. */
let loadError = null;
/** Grows on every text refresh, so a slower, older one is discarded. */
let textRefresh = 0;
/** System chosen last. The game switches to it when the level restarted for it reaches the screen. */
let wantedSystem = game.getSystem();
/** Level asked for last, which may still be loading (null until the first one is asked for). */
let wantedLevelId = null;
/** Phones, where the keypad replaces the keyboard. Same width as the narrow screens of the CSS. */
const phoneScreen = window.matchMedia('(max-width: 800px) and (pointer: coarse)');
/** What the terminal has answered in this level: the keypad offers the addresses seen there. */
let seenOutput = [];
/** Grows on every level start, so a slower, older one is discarded. */
let levelRequest = 0;
/**
 * Visit to an Academia step from a link in a challenge (null when there is none): step, challenge and page of its card.
 * @type {{to: string, from: string, page: number}|null}
 */
let detour = null;

// Before any widget is created, so they start in the chosen language.
setLanguage(loadStoredLanguage());

/**
 * Runs a command typed in the console and applies its effects to the UI.
 * @param {string} line - Command line.
 * @returns {import('./ui/console.js').CommandResponse} What the console must print.
 */
function handleCommand(line) {
  const hiddenBefore = currentView.hiddenHosts.length;
  const outcome = game.run(line);
  // The addresses of the help are made-up examples.
  if (line.trim() !== 'help') {
    seenOutput.push(outcome.output);
  }
  // A successful ssh: the packet travels to the new host first, then the console highlight moves there.
  const entering = outcome.effects.some((effect) => effect.type === 'session' && effect.action === 'push');
  const isSsh = /^\s*ssh(\.exe)?\s/i.test(line);
  const isTrace = outcome.effects.some((effect) => effect.type === 'trace');
  let sounds = PING_SOUNDS;
  if (isSsh) {
    sounds = SSH_SOUNDS;
  } else if (isTrace) {
    sounds = TRACE_SOUNDS;
  }
  const onEvent = (event) => {
    // The packet of an ssh that fails may arrive too: what gets lost then is the reply.
    if (sounds[event] !== undefined && (event !== 'arrived' || entering)) {
      playSound(sounds[event]);
    }
  };
  // A name nobody knows fails before any packet leaves.
  if (isSsh && outcome.output.startsWith('ssh: Could not resolve')) {
    playSound('failed');
  }
  // ip route get sends nothing: it fails when its table has no route.
  const noRoute = outcome.effects.some((effect) => effect.type === 'lookup' && effect.dev === null && !effect.local);
  let animation = Promise.resolve();
  let clear = false;
  let dimLines = [];
  for (const effect of outcome.effects) {
    if (effect.type === 'clear') {
      clear = true;
    } else if (effect.type === 'dim') {
      dimLines = effect.lines;
    } else if (effect.type === 'ran' && READING_SOUNDS[effect.command] !== undefined) {
      playSound(noRoute ? 'failed' : READING_SOUNDS[effect.command]);
      animation = new Promise((resolve) => setTimeout(resolve, SOUND_PAUSE));
    } else if (effect.type === 'lookup') {
      topology.showLookup(effect);
    } else if (effect.type === 'trace') {
      animation = topology.showTrace(effect, { onEvent });
    } else if (effect.type === 'mutate') {
      // What a table answered before the change may no longer be true.
      topology.clearLookup();
    } else if (effect.type === 'animate') {
      if (entering) {
        pendingHostMoves += 1;
        animation = topology.animate(effect, { requestOnly: true, onEvent }).then(() => {
          pendingHostMoves -= 1;
          topology.setConsoleHost(currentView.consoleHost);
          return new Promise((resolve) => setTimeout(resolve, SOUND_PAUSE));
        });
      } else {
        animation = topology.animate(effect, { onEvent });
      }
    }
  }
  applyView(outcome.view);
  if (outcome.view.hiddenHosts.length !== hiddenBefore) {
    animation.then(() => drawingView.refit());
  }
  if (outcome.view.justSolved) {
    animation.then(() => {
      playSound('solved');
      setTimeout(() => tutor.openResult(), RESULT_PAUSE);
    });
  }
  return { output: outcome.output, clear, dimLines };
}

applyStaticTexts();
applySystemLook();

const topology = createTopology(document.getElementById('topology-drawing'));
const drawingView = createDrawingView(document.getElementById('topology'), document.getElementById('topology-drawing'));
const terminal = createConsole(document.getElementById('console'), { getPrompt: () => game.getPrompt(), onCommand: handleCommand });
const keypadRoot = document.getElementById('keypad');
const keypad = createKeypad(keypadRoot, {
  getContext: keypadContext,
  onChange: (line) => terminal.setDraft(line),
  onRun: () => terminal.submit(),
});
createAddressPicker(document.getElementById('topology-drawing'), {
  targetAt: topology.targetAt,
  isReady: () => keypadRoot.hidden || keypad.expectsAddress(),
  onPick(choice) {
    if (keypadRoot.hidden) {
      terminal.insertAddress((before) => addressText(before, choice, game.getSystem()));
    } else {
      keypad.addAddress(choice);
    }
  },
});
phoneScreen.addEventListener('change', applyInputMode);
// The style shows the notice on a phone held sideways; once dismissed it stays away until the page is loaded again.
document.getElementById('rotate-dismiss').addEventListener('click', () => {
  document.getElementById('rotate-notice').hidden = true;
});

const tutor = createTutor(document.getElementById('tutor'), {
  onUndo() {
    topology.clearLookup();
    const view = game.undo();
    applyView(view);
    if (view.justSolved) {
      tutor.openResult();
    }
  },
  onReset() {
    topology.clearAnimation();
    seenOutput = [];
    applyView(game.reset(), { resetTutor: true });
    drawingView.refit();
    terminal.reset(bannerFor(game.getView().level));
    keypad.clear();
  },
  onNext() {
    const next = game.nextLevelId();
    if (next !== null) {
      startLevel(next);
    }
  },
  onSkipGroup() {
    const target = game.firstLevelOfNextGroup();
    if (target !== null) {
      startLevel(target);
    }
  },
  onEnding() {
    openEnding();
  },
  onOpenLesson(id, page) {
    detour = { to: id, from: currentView.level.id, page };
    startLevel(id);
  },
  onReturn() {
    if (detour !== null) {
      startLevel(detour.from, detour.page);
    }
  },
  onTryMask(prefixLen) {
    const view = game.tryMask(prefixLen);
    applyView(view);
    if (view.justSolved) {
      playSound('solved');
      tutor.openResult();
    }
  },
  onAfterAction() {
    terminal.focus();
  },
});

/**
 * Builds the welcome line shown at the top of the console.
 * @param {import('./engine/network.js').Level} level - Current level.
 * @returns {string} Note of the current system in the current language.
 */
function bannerFor(level) {
  return t(game.getSystem() === 'windows' ? 'win.banner' : 'console.banner', { host: level.console });
}

/**
 * Gives the console the look of the system being played (the style reads it from <html data-system>).
 * @returns {void}
 */
function applySystemLook() {
  document.documentElement.dataset.system = game.getSystem();
}

/**
 * Lists what the keypad can offer: only addresses already in sight (network diagram, goal, mask control and answers of
 * the terminal), so it never gives away one that is still to be found, such as those of a "???" machine.
 * @returns {import('./ui/command-tree.js').CommandContext} Addresses and interfaces on offer.
 */
function keypadContext() {
  if (currentView === null || shownLevel === null) {
    return { addresses: [], devices: [] };
  }
  const { hosts } = currentView.network;
  const known = shownLevel.hosts.filter((host) => !currentView.hiddenHosts.includes(host.name));
  const links = known.flatMap((host) => host.interfaces.map((iface) => iface.segment));
  const drawn = [
    // As in the drawing: a segment has no label while every machine on it is hidden.
    ...shownLevel.segments.filter((segment) => links.includes(segment.id)).map((segment) => segment.label),
    ...hosts.filter((host) => known.some(({ name }) => name === host.name))
      .flatMap((host) => host.interfaces.flatMap((iface) => iface.addresses.map(({ ip }) => formatIp(ip)))),
  ];
  return {
    addresses: findAddresses([...drawn, ...tutor.maskNetworks(), ...shownLevel.goalText, ...seenOutput]),
    devices: hosts.find((host) => host.name === currentView.consoleHost).interfaces.map((iface) => iface.name),
  };
}

/**
 * Shows the keypad on phones and leaves the keyboard everywhere else. The keypad only knows the Linux commands.
 * @returns {void}
 */
function applyInputMode() {
  const touch = phoneScreen.matches && game.getSystem() === 'linux';
  // Everything fits in one screen without the on-screen keyboard, so this layout goes with the keypad.
  document.documentElement.classList.toggle('one-screen', touch);
  keypadRoot.hidden = !touch;
  drawingView.setCompact(touch);
  tutor.setPopup(touch);
  terminal.setTouchInput(touch);
  keypad.clear();
}

/**
 * Marks the button of the chosen system in the selector.
 * @returns {void}
 */
function renderSystemSwitch() {
  for (const button of document.querySelectorAll('.system-option')) {
    button.setAttribute('aria-pressed', String(button.dataset.system === wantedSystem));
  }
}

/**
 * Switches to the other system: the level restarts, because its console history and ssh sessions
 * belong to the system left behind. Choosing the system already chosen does nothing.
 * @param {import('./game.js').System} system - System chosen.
 * @returns {void}
 */
function chooseSystem(system) {
  if (system === wantedSystem) {
    return;
  }
  wantedSystem = system;
  renderSystemSwitch();
  // With no level asked for yet, the first one already starts on the chosen system.
  if (wantedLevelId !== null) {
    startLevel(wantedLevelId);
  }
}

/**
 * Writes the texts of the page itself (the elements marked in index.html), its language and its title.
 * @returns {void}
 */
function applyStaticTexts() {
  document.documentElement.lang = getLanguage();
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  for (const node of document.querySelectorAll('[data-i18n-label]')) {
    node.setAttribute('aria-label', t(node.dataset.i18nLabel));
  }
  for (const node of document.querySelectorAll('[data-i18n-title]')) {
    node.title = t(node.dataset.i18nTitle);
  }
  document.title = shownLevel === null ? t('app.title') : `netlab - ${shownLevel.title}`;
}

/**
 * Loads a file that may not exist: a translation or a Windows variant of the texts.
 * @param {string} path - Path of the file.
 * @returns {Promise<Object|null>} Its contents, or null when it is missing or broken.
 */
async function loadOptional(path) {
  try {
    const response = await fetch(path, { cache: 'no-cache' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/**
 * Loads the files that change the texts of a file of levels/ for the current language and a system.
 * @param {string} file - File name inside levels/.
 * @param {import('./game.js').System} system - System the texts are for.
 * @returns {Promise<(Object|null)[]>} English, Windows and English Windows files, in the order they
 *   apply; null for those that are not needed or do not exist.
 */
function loadTexts(file, system) {
  const english = getLanguage() === 'en';
  const windows = system === 'windows';
  return Promise.all([
    english ? loadOptional(`levels/en/${file}`) : null,
    windows ? loadOptional(`levels/windows/${file}`) : null,
    english && windows ? loadOptional(`levels/en/windows/${file}`) : null,
  ]);
}

/**
 * Puts the texts of the current language and system on a level.
 * @param {Object} level - Level file as stored (Spanish, Linux).
 * @param {(Object|null)[]} texts - Files returned by loadTexts.
 * @returns {Object} The level with its texts.
 */
function localizeLevel(level, [english, windows, englishWindows]) {
  return overlayWindowsLevel(overlayWindowsLevel(overlayLevel(level, english), windows), englishWindows);
}

/**
 * Puts the texts of the current language and system on the level index.
 * @param {import('./game.js').LevelIndex} index - Index as stored.
 * @param {(Object|null)[]} texts - Files returned by loadTexts.
 * @returns {import('./game.js').LevelIndex} The index with its texts.
 */
function localizeIndex(index, texts) {
  return texts.reduce((localized, translation) => overlayIndex(localized, translation), index);
}

/**
 * Loads a file of levels/ with its texts in the current language.
 * @param {string} file - File name inside levels/.
 * @param {function(Object, (Object|null)[]): Object} apply - Puts the files of loadTexts on the data.
 * @param {import('./game.js').System} [system] - System the texts are for; files without a Windows
 *   variant leave it out.
 * @returns {Promise<Object>} The data; rejects when the file itself cannot be loaded.
 */
async function loadLocalized(file, apply, system = 'linux') {
  const response = await fetch(`levels/${file}`, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`levels/${file}: HTTP ${response.status}`);
  }
  const [base, texts] = await Promise.all([response.json(), loadTexts(file, system)]);
  return apply(base, texts);
}

/**
 * Rewrites everything on screen in the current language. The game, the console history and the card
 * of the tutor stay as they are.
 * @returns {Promise<void>} Resolves when the texts are on screen (or a later refresh took over).
 */
async function refreshTexts() {
  textRefresh += 1;
  const token = textRefresh;
  const levelId = currentView === null ? null : currentView.level.id;
  const system = game.getSystem();
  const [indexTexts, levelTexts] = levelId === null
    ? [null, null]
    : await Promise.all([loadTexts('index.json', system), loadTexts(`${levelId}.json`, system)]);
  if (token !== textRefresh) {
    return;
  }
  if (levelId !== (currentView === null ? null : currentView.level.id) || system !== game.getSystem()) {
    // Another level or system was started while loading: translate that one instead.
    await refreshTexts();
    return;
  }
  if (levelId !== null) {
    cachedIndex = localizeIndex(baseIndex, indexTexts);
    shownLevel = localizeLevel(currentView.level, levelTexts);
  }
  applyStaticTexts();
  terminal.relabel();
  keypad.refresh();
  drawingView.relabel();
  const position = levelId === null ? -1 : groupPositionOf(cachedIndex, levelId);
  const group = position < 0 ? undefined : cachedIndex.groups[position];
  const next = position < 0 ? undefined : cachedIndex.groups[position + 1];
  tutor.relabel(shownLevel, {
    skipTab: levelId === null ? null : skipTabFor(cachedIndex, levelId),
    groupTab: group === undefined ? '' : group.tab,
    nextGroupTab: next === undefined ? null : next.tab,
    returnTitle: cachedIndex === null ? null : returnTitleFor(cachedIndex),
  });
  if (shownLevel !== null) {
    topology.relabel(shownLevel);
    renderLocation(cachedIndex);
    renderTabs(cachedIndex);
  }
  if (loadError !== null) {
    showLoadError(loadError);
  }
}

/**
 * Finds the title of the challenge the player left to read an Academia step.
 * @param {import('./game.js').LevelIndex} index - Level index in the current language.
 * @returns {string|null} Title of the challenge, or null when the player did not come from one.
 */
function returnTitleFor(index) {
  if (detour === null) {
    return null;
  }
  return index.groups.flatMap((group) => group.levels).find((entry) => entry.id === detour.from).title;
}

/**
 * Pushes a game view to the tutor.
 * @param {import('./game.js').GameView} view - View returned by the game.
 * @param {{resetTutor?: boolean}} [options] - Set resetTutor to restart the tutor panel at the goal.
 * @returns {void}
 */
function applyView(view, options = {}) {
  currentView = view;
  // While an animation plays, the drawing reveals each machine when it answers and applies this at the end.
  topology.setHidden(view.hiddenHosts);
  topology.setAddresses(view.network.hosts);
  topology.setRouters(view.network.hosts.filter(isForwarding).map((host) => host.name));
  if (pendingHostMoves === 0) {
    topology.setConsoleHost(view.consoleHost);
  }
  if (options.resetTutor) {
    tutor.setLevel(shownLevel, false);
  }
  tutor.setGoals(view.goalStates);
  tutor.setStatus({ canUndo: view.canUndo });
  if (view.justSolved) {
    countLevelSolved(view.level.id, game.getSystem());
  }
  if (view.justSolved && cachedIndex !== null) {
    tutor.showOutro(buildOutroData(cachedIndex, view));
    renderLocation(cachedIndex);
    renderTabs(cachedIndex);
  }
  terminal.refreshPrompt();
}

/**
 * Shows where the player is in the top bar: "Challenge N of M" ("Step N of M" in training levels), title and one clickable dot per level
 * of the group (the group itself is shown by the active tab).
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @returns {void}
 */
function renderLocation(index) {
  const box = document.getElementById('location');
  box.textContent = '';
  if (currentView === null) {
    return;
  }
  const levelId = currentView.level.id;
  const group = index.groups.find((g) => g.levels.some((l) => l.id === levelId));
  if (group === undefined) {
    return;
  }
  const position = group.levels.findIndex((l) => l.id === levelId);
  const solved = game.getProgress().solved;

  const unit = t(currentView.level.optional ? 'unit.step' : 'unit.challenge');
  const where = document.createElement('span');
  where.textContent = t('location.title', { unit, position: position + 1, total: group.levels.length, title: shownLevel.title });
  const dots = document.createElement('span');
  dots.className = 'location-dots';
  group.levels.forEach((entry, i) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    const classes = ['location-dot'];
    if (solved[entry.id] !== undefined) {
      classes.push('solved');
    }
    if (i === position) {
      classes.push('current');
    }
    const locked = !game.isLevelUnlocked(entry.id);
    if (locked) {
      classes.push('locked');
      dot.setAttribute('aria-disabled', 'true');
    }
    dot.className = classes.join(' ');
    dot.title = locked ? t('location.lockedTip', { unit: unit.toLowerCase(), position: i }) : entry.title;
    dot.setAttribute('aria-label', t(locked ? 'location.lockedLabel' : 'location.dotLabel', { unit, position: i + 1, title: entry.title }));
    dot.addEventListener('mousedown', (event) => event.preventDefault());
    dot.addEventListener('click', () => {
      if (i !== position && !locked) {
        startLevel(entry.id);
      }
    });
    dots.append(dot);
  });
  box.append(where, dots);
}

/**
 * Finds the position of the group that contains a level.
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @param {string} levelId - Level id.
 * @returns {number} Position of the group in the index, or -1 when the level is not listed.
 */
function groupPositionOf(index, levelId) {
  return index.groups.findIndex((group) => group.levels.some((l) => l.id === levelId));
}

/**
 * Tells whether every level of a group is solved in the current system.
 * @param {{levels: {id: string}[]}} group - Group entry of the level index.
 * @returns {boolean} True when the group has levels and all of them are solved.
 */
function isGroupSolved(group) {
  const solved = game.getProgress().solved;
  return group.levels.length > 0 && group.levels.every((entry) => solved[entry.id] !== undefined);
}

/**
 * Label for the "skip" button of the intro of optional levels: the tab of the next group, if it is playable.
 * Must be called after the level has been loaded in the game.
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @param {string} levelId - Id of the level being shown.
 * @returns {string|null} Tab label (e.g. "Level 1"), or null when there is nowhere to skip to.
 */
function skipTabFor(index, levelId) {
  const position = groupPositionOf(index, levelId);
  if (position < 0 || position + 1 >= index.groups.length || game.firstLevelOfNextGroup() === null) {
    return null;
  }
  return index.groups[position + 1].tab;
}

/**
 * Collects what the victory card needs: whether there is a next level and whether the group was just finished.
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @param {import('./game.js').GameView} view - View of the action that solved the level.
 * @returns {import('./ui/tutor.js').OutroData} Data for the tutor.
 */
function buildOutroData(index, view) {
  const position = groupPositionOf(index, view.level.id);
  const group = index.groups[position];
  const next = position >= 0 ? index.groups[position + 1] : undefined;
  return {
    hasNext: game.nextLevelId() !== null,
    hasEnding: view.level.id === ENDING_LEVEL_ID,
    groupComplete: view.firstSolve && group !== undefined && isGroupSolved(group),
    groupTab: group === undefined ? '' : group.tab,
    nextGroupTab: next === undefined ? null : next.tab,
    nextGroupState: next === undefined ? null : game.groupState(next.id),
  };
}

/**
 * Draws the level tabs in the top bar: the active group is highlighted, finished groups get a tick and
 * locked or not-yet-written groups are greyed out (and do nothing when clicked).
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @returns {void}
 */
function renderTabs(index) {
  const nav = document.getElementById('tabs');
  nav.textContent = '';
  const activePosition = currentView === null ? -1 : groupPositionOf(index, currentView.level.id);
  index.groups.forEach((group, position) => {
    const state = game.groupState(group.id);
    const isActive = position === activePosition;
    const classes = ['tab'];
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.addEventListener('mousedown', (event) => event.preventDefault());
    if (isActive) {
      classes.push('active');
      tab.setAttribute('aria-current', 'page');
    }
    if (state === 'open') {
      const done = isGroupSolved(group);
      if (done) {
        classes.push('done');
      }
      tab.textContent = done ? `✓ ${group.tab}` : group.tab;
      tab.title = group.title;
      tab.addEventListener('click', () => {
        const target = game.firstUnsolvedLevelOf(group.id);
        if (!isActive && target !== null) {
          startLevel(target);
        }
      });
    } else {
      classes.push('locked');
      tab.textContent = `🔒 ${group.tab}`;
      tab.setAttribute('aria-disabled', 'true');
      tab.title = state === 'soon' ? t('tab.soon') : t('tab.lockedTip', { tab: index.groups[position - 1].tab });
    }
    tab.className = classes.join(' ');
    nav.append(tab);
  });
}

let indexPromise = null;
/** @type {import('./game.js').LevelIndex|null} Index as stored (Spanish). */
let baseIndex = null;
/** @type {import('./game.js').LevelIndex|null} Index with its texts in the current language and system. */
let cachedIndex = null;

/**
 * Loads the level index once and caches it.
 * @returns {Promise<import('./game.js').LevelIndex>} The index.
 */
function fetchIndexOnce() {
  if (indexPromise === null) {
    indexPromise = game.loadIndex().then((loaded) => {
      baseIndex = loaded;
      return loaded;
    });
  }
  return indexPromise;
}

/**
 * Shows a fatal loading error in the tutor area.
 * @param {Error} error - What went wrong.
 * @returns {void}
 */
function showLoadError(error) {
  loadError = error;
  const box = document.getElementById('tutor');
  box.textContent = '';
  const message = document.createElement('p');
  message.className = 'load-error';
  message.textContent = t('app.loadError', { message: error.message });
  box.append(message);
}

/**
 * Loads and starts a level on the chosen system. Only the latest call reaches the screen.
 * @param {string} id - Level id.
 * @param {number} [page] - Intro card to open, from 0 (the first by default).
 * @returns {Promise<void>} Resolves when the level is on screen, or when a later call took over.
 */
async function startLevel(id, page = 0) {
  levelRequest += 1;
  const request = levelRequest;
  wantedLevelId = id;
  try {
    const index = await fetchIndexOnce();
    // The step a challenge links to opens even if the player skipped the ones before it.
    if (!game.isLevelUnlocked(id) && !(detour !== null && detour.to === id)) {
      // Levels are played in order: a locked level (e.g. the last one played, from older progress)
      // falls back to the first unsolved level of its group, or to the very first level.
      const group = index.groups.find((g) => g.levels.some((l) => l.id === id));
      const fallback = group !== undefined && game.groupState(group.id) === 'open' ? game.firstUnsolvedLevelOf(group.id) : null;
      id = fallback !== null ? fallback : index.groups[0].levels[0].id;
    }
    // The texts are loaded first, so the level appears on screen already with them.
    const language = getLanguage();
    const system = wantedSystem;
    const [indexTexts, levelTexts] = await Promise.all([loadTexts('index.json', system), loadTexts(`${id}.json`, system)]);
    const view = await game.loadLevel(id, system, () => request === levelRequest);
    if (view === null) {
      return;
    }
    currentView = view;
    cachedIndex = localizeIndex(index, indexTexts);
    shownLevel = localizeLevel(view.level, levelTexts);
    seenOutput = [];
    setMenuOpen(false);
    applySystemLook();
    topology.render(shownLevel);
    terminal.reset(bannerFor(shownLevel));
    applyInputMode();
    tutor.setSkipTab(skipTabFor(cachedIndex, view.level.id));
    if (detour !== null && detour.to !== id) {
      detour = null;
    }
    tutor.setReturnTitle(returnTitleFor(cachedIndex));
    tutor.setLevel(shownLevel, true, page);
    applyView(view);
    renderLocation(cachedIndex);
    renderTabs(cachedIndex);
    document.title = `netlab - ${shownLevel.title}`;
    if (game.getProgress().solved[view.level.id] === undefined) {
      countLevelStarted(view.level.id, game.getSystem());
    }
    terminal.focus();
    if (language !== getLanguage()) {
      refreshTexts();
    }
  } catch (error) {
    if (request === levelRequest) {
      showLoadError(error);
    }
    return;
  }
  // The story belongs to the challenges, not to the training: it opens on the first challenge level
  // reached in this visit, unless the player chose "No volver a mostrar".
  if (!currentView.level.optional && !storyAutoShown && !isStoryHidden()) {
    storyAutoShown = true;
    openStory();
  }
}

/**
 * Chooses the first level to show: the last one played, or the first of the index.
 * @returns {Promise<void>} Resolves when the level is on screen.
 */
async function boot() {
  try {
    const index = await fetchIndexOnce();
    const ids = index.groups.flatMap((group) => group.levels.map((l) => l.id));
    const last = game.lastLevelId();
    await startLevel(last !== null && ids.includes(last) ? last : ids[0]);
  } catch (error) {
    showLoadError(error);
  }
}

/**
 * Tells whether the player chose not to see the story at start-up.
 * @returns {boolean} True when "No volver a mostrar" was checked.
 */
function isStoryHidden() {
  try {
    return window.localStorage.getItem(STORY_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Loads one of the transmissions of the story in the current language.
 * @param {string} file - File name inside levels/.
 * @returns {Promise<import('./ui/story.js').Story|null>} The text, or null when it is missing or broken: the game works without it.
 */
async function loadTransmission(file) {
  let story;
  let language;
  try {
    // Loaded again if the language changes on the way.
    do {
      language = getLanguage();
      story = await loadLocalized(file, (base, [english]) => overlayStory(base, english));
    } while (language !== getLanguage());
  } catch {
    return null;
  }
  return story;
}

/**
 * Shows the final transmission of the campaign.
 * @returns {Promise<void>} Resolves once the overlay is on screen (or the text could not be loaded).
 */
async function openEnding() {
  const ending = await loadTransmission('ending.json');
  if (ending !== null) {
    showStory(ending, {
      startLabel: t('story.close'),
      more: { label: `${t('sequel.part')} netpolar`, onClick: openSequel },
      onClose: () => terminal.focus(),
    });
  }
}

/**
 * Tells what the second part of the game is about, with a link to it.
 * @returns {void}
 */
function openSequel() {
  showStory({ header: t('sequel.header'), paragraphs: [t('sequel.what'), t('sequel.learn'), t('sequel.status')] }, {
    startLabel: t('story.close'),
    link: { label: t('sequel.go'), url: SEQUEL_URL },
    onClose: () => terminal.focus(),
  });
}

/**
 * Shows the story overlay; saves the "No volver a mostrar" choice on close. Once the campaign is finished, the final
 * transmission can be opened from here.
 * @returns {Promise<void>} Resolves once the overlay is on screen (or the story could not be loaded).
 */
async function openStory() {
  const story = await loadTransmission('story.json');
  if (story === null) {
    return;
  }
  showStory(story, {
    hidden: isStoryHidden(),
    startLabel: t('story.start'),
    more: game.getSharedProgress().solved[ENDING_LEVEL_ID] === undefined ? undefined : { label: t('story.ending'), onClick: openEnding },
    onClose(hidden) {
      try {
        if (hidden) {
          window.localStorage.setItem(STORY_HIDDEN_KEY, '1');
        } else {
          window.localStorage.removeItem(STORY_HIDDEN_KEY);
        }
      } catch {
        // Storage blocked: the choice is simply not remembered.
      }
      terminal.focus();
    },
  });
}

/**
 * Opens the colony map. It shows the levels of every group up to the current one, plus any later level
 * already solved, so nothing discovered is ever lost. The level files are loaded too: they hold the logs.
 * @returns {Promise<void>} Resolves once the overlay is on screen (or nothing could be loaded).
 */
async function openMap() {
  try {
    const index = await fetchIndexOnce();
    const levelId = currentView === null ? '' : currentView.level.id;
    // The training academy is not on the map: from there it opens as in the first group of the story.
    const position = Math.max(1, groupPositionOf(index, levelId));
    const { solved } = game.getSharedProgress();
    const shown = index.groups.flatMap((g, i) => g.levels.filter((l) => i <= position || solved[l.id] !== undefined));
    let map;
    let levels;
    let language;
    let system;
    // Loaded again if the language or the system changes on the way.
    do {
      language = getLanguage();
      system = wantedSystem;
      [map, ...levels] = await Promise.all([
        loadLocalized('map.json', (base, [english]) => overlayMap(base, english)),
        ...shown.map((l) => loadLocalized(`${l.id}.json`, localizeLevel, system)),
      ]);
    } while (language !== getLanguage() || system !== wantedSystem);
    showMap({ map, levels, solved, groupId: index.groups[position].id, onClose: () => terminal.focus() });
  } catch {
    // A missing map file only disables the map; the game itself keeps working.
  }
}

/**
 * Unfolds or folds the top bar on phones, where only the location is always in sight.
 * @param {boolean} open - True to show the levels, the buttons and the system selector.
 * @returns {void}
 */
function setMenuOpen(open) {
  document.documentElement.classList.toggle('menu-open', open);
  menuButton.setAttribute('aria-expanded', String(open));
}

const menuButton = document.getElementById('menu-button');
menuButton.addEventListener('mousedown', (event) => event.preventDefault());
menuButton.addEventListener('click', () => setMenuOpen(menuButton.getAttribute('aria-expanded') !== 'true'));

const mapButton = document.getElementById('map-button');
mapButton.addEventListener('mousedown', (event) => event.preventDefault());
mapButton.addEventListener('click', () => {
  setMenuOpen(false);
  openMap();
});

document.getElementById('sequel-button').addEventListener('click', openSequel);

const storyButton = document.getElementById('story-button');
storyButton.addEventListener('mousedown', (event) => event.preventDefault());
storyButton.addEventListener('click', () => {
  setMenuOpen(false);
  openStory();
});

const soundButton = document.getElementById('sound-button');
soundButton.setAttribute('aria-pressed', String(isSoundOn()));
soundButton.addEventListener('mousedown', (event) => event.preventDefault());
soundButton.addEventListener('click', () => {
  setSoundOn(!isSoundOn());
  soundButton.setAttribute('aria-pressed', String(isSoundOn()));
  // Lets the player hear what was switched on, and check the volume.
  playSound('sent');
});

const languageButton = document.getElementById('language-button');
languageButton.addEventListener('mousedown', (event) => event.preventDefault());
languageButton.addEventListener('click', () => {
  setLanguage(getLanguage() === 'es' ? 'en' : 'es');
  storeLanguage();
  refreshTexts();
});

for (const button of document.querySelectorAll('.system-option')) {
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => chooseSystem(button.dataset.system));
}
renderSystemSwitch();

countVisit();
boot();
