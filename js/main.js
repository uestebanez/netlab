/**
 * Bootstraps netlab: creates the game, the console, the topology and the tutor and wires them together.
 * @module main
 */

import { createGame } from './game.js';
import { createConsole } from './ui/console.js';
import { createTopology } from './ui/topology.js';
import { createTutor } from './ui/tutor.js';
import { showStory } from './ui/story.js';
import { showMap } from './ui/map.js';
import {
  t,
  getLanguage,
  setLanguage,
  loadStoredLanguage,
  storeLanguage,
  overlayLevel,
  overlayIndex,
  overlayMap,
  overlayStory,
} from './i18n.js';

const STORY_HIDDEN_KEY = 'netlab.storyHidden.v1';
/** Whether the story already opened by itself during this visit. */
let storyAutoShown = false;

const game = createGame();
let currentView = null;
/** Number of ssh animations still on their way; while any runs, the console highlight waits for it to arrive. */
let pendingHostMoves = 0;
/** Level on screen with its texts in the current language (null until one is loaded). */
let shownLevel = null;
/** Why the game could not be loaded, kept to show the message again in another language. */
let loadError = null;
/** Grows on every text refresh, so a slower, older one is discarded. */
let textRefresh = 0;

// Before any widget is created, so they start in the chosen language.
setLanguage(loadStoredLanguage());

/**
 * Returns the prompt of the host the console is on now ("root@A:~# ").
 * @returns {string} Prompt text.
 */
function getPrompt() {
  const name = currentView ? currentView.consoleHost : 'A';
  return `root@${name}:~# `;
}

/**
 * Runs a command typed in the console and applies its effects to the UI.
 * @param {string} line - Command line.
 * @returns {{output: string, clear: boolean}} What the console must print.
 */
function handleCommand(line) {
  const outcome = game.run(line);
  // A successful ssh: the packet travels to the new host first, then the console highlight moves there.
  const entering = outcome.effects.some((effect) => effect.type === 'session' && effect.action === 'push');
  let clear = false;
  for (const effect of outcome.effects) {
    if (effect.type === 'clear') {
      clear = true;
    } else if (effect.type === 'animate') {
      if (entering) {
        pendingHostMoves += 1;
        topology.animate(effect, { requestOnly: true }).then(() => {
          pendingHostMoves -= 1;
          topology.setConsoleHost(currentView.consoleHost);
        });
      } else {
        topology.animate(effect);
      }
    }
  }
  applyView(outcome.view);
  return { output: outcome.output, clear };
}

applyStaticTexts();

const topology = createTopology(document.getElementById('topology'));
const terminal = createConsole(document.getElementById('console'), { getPrompt, onCommand: handleCommand });

const tutor = createTutor(document.getElementById('tutor'), {
  onUndo() {
    applyView(game.undo());
  },
  onReset() {
    topology.clearAnimation();
    applyView(game.reset(), { resetTutor: true });
    terminal.reset(bannerFor(game.getView().level));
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
  onAfterAction() {
    terminal.focus();
  },
});

/**
 * Builds the welcome line shown at the top of the console.
 * @param {import('./engine/network.js').Level} level - Current level.
 * @returns {string} Note in the current language.
 */
function bannerFor(level) {
  return t('console.banner', { host: level.console });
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
 * Loads a file of the English translation, when English is the current language.
 * @param {string} file - File name inside levels/en/.
 * @returns {Promise<Object|null>} Its contents, or null in Spanish or when it is missing or broken.
 */
async function loadEnglish(file) {
  if (getLanguage() !== 'en') {
    return null;
  }
  try {
    const response = await fetch(`levels/en/${file}`, { cache: 'no-cache' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/**
 * Loads a file of levels/ with its texts in the current language.
 * @param {string} file - File name inside levels/.
 * @param {function(Object, (Object|null)): Object} overlay - Applies the translation to the Spanish data.
 * @returns {Promise<Object>} The data; rejects when the Spanish file cannot be loaded.
 */
async function loadLocalized(file, overlay) {
  const response = await fetch(`levels/${file}`, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`levels/${file}: HTTP ${response.status}`);
  }
  const [base, english] = await Promise.all([response.json(), loadEnglish(file)]);
  return overlay(base, english);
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
  const [indexText, levelText] = levelId === null
    ? [null, null]
    : await Promise.all([loadEnglish('index.json'), loadEnglish(`${levelId}.json`)]);
  if (token !== textRefresh) {
    return;
  }
  if (levelId !== (currentView === null ? null : currentView.level.id)) {
    // Another level was started while loading: translate that one instead.
    await refreshTexts();
    return;
  }
  if (levelId !== null) {
    cachedIndex = overlayIndex(baseIndex, indexText);
    shownLevel = overlayLevel(currentView.level, levelText);
  }
  applyStaticTexts();
  terminal.relabel();
  const position = levelId === null ? -1 : groupPositionOf(cachedIndex, levelId);
  const group = position < 0 ? undefined : cachedIndex.groups[position];
  const next = position < 0 ? undefined : cachedIndex.groups[position + 1];
  tutor.relabel(shownLevel, {
    skipTab: levelId === null ? null : skipTabFor(cachedIndex, levelId),
    groupTab: group === undefined ? '' : group.tab,
    nextGroupTab: next === undefined ? null : next.tab,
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
 * Pushes a game view to the tutor.
 * @param {import('./game.js').GameView} view - View returned by the game.
 * @param {{resetTutor?: boolean}} [options] - Set resetTutor to restart the tutor panel at the goal.
 * @returns {void}
 */
function applyView(view, options = {}) {
  currentView = view;
  if (pendingHostMoves === 0) {
    topology.setConsoleHost(view.consoleHost);
  }
  if (options.resetTutor) {
    tutor.setLevel(shownLevel, false);
  }
  tutor.setGoals(view.goalStates);
  tutor.setStatus({ canUndo: view.canUndo });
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
 * Tells whether every level of a group is solved.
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
/** @type {import('./game.js').LevelIndex|null} Index with its texts in the current language. */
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
 * Loads and starts a level.
 * @param {string} id - Level id.
 * @returns {Promise<void>} Resolves when the level is on screen.
 */
async function startLevel(id) {
  try {
    const index = await fetchIndexOnce();
    if (!game.isLevelUnlocked(id)) {
      // Levels are played in order: a locked level (e.g. the last one played, from older progress)
      // falls back to the first unsolved level of its group, or to the very first level.
      const group = index.groups.find((g) => g.levels.some((l) => l.id === id));
      const fallback = group !== undefined && game.groupState(group.id) === 'open' ? game.firstUnsolvedLevelOf(group.id) : null;
      id = fallback !== null ? fallback : index.groups[0].levels[0].id;
    }
    // The translation is loaded first, so the level appears on screen already translated.
    const language = getLanguage();
    const [indexText, levelText] = await Promise.all([loadEnglish('index.json'), loadEnglish(`${id}.json`)]);
    const view = await game.loadLevel(id);
    currentView = view;
    cachedIndex = overlayIndex(index, indexText);
    shownLevel = overlayLevel(view.level, levelText);
    topology.render(shownLevel);
    terminal.reset(bannerFor(shownLevel));
    tutor.setSkipTab(skipTabFor(cachedIndex, view.level.id));
    tutor.setLevel(shownLevel, true);
    applyView(view);
    renderLocation(cachedIndex);
    renderTabs(cachedIndex);
    document.title = `netlab - ${shownLevel.title}`;
    terminal.focus();
    if (language !== getLanguage()) {
      refreshTexts();
    }
  } catch (error) {
    showLoadError(error);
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
 * Loads levels/story.json and shows the story overlay; saves the "No volver a mostrar" choice on close.
 * A missing or broken story file is ignored: the game works without it.
 * @returns {Promise<void>} Resolves once the overlay is on screen (or the story could not be loaded).
 */
async function openStory() {
  let story;
  let language;
  try {
    // Loaded again if the language changes on the way.
    do {
      language = getLanguage();
      story = await loadLocalized('story.json', overlayStory);
    } while (language !== getLanguage());
  } catch {
    return;
  }
  showStory(story, {
    hidden: isStoryHidden(),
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
 * Opens the colony map of the current level group (or of the first group that has one, e.g. from the
 * training academy). Loads the map file and the group's level files, which hold the logs.
 * @returns {Promise<void>} Resolves once the overlay is on screen (or nothing could be loaded).
 */
async function openMap() {
  try {
    const index = await fetchIndexOnce();
    const levelId = currentView === null ? '' : currentView.level.id;
    const current = index.groups.find((g) => g.levels.some((l) => l.id === levelId));
    const group = current !== undefined && current.map ? current : index.groups.find((g) => g.map);
    if (group === undefined) {
      return;
    }
    let map;
    let levels;
    let language;
    // Loaded again if the language changes on the way.
    do {
      language = getLanguage();
      [map, ...levels] = await Promise.all([
        loadLocalized(`${group.map}.json`, overlayMap),
        ...group.levels.map((l) => loadLocalized(`${l.id}.json`, overlayLevel)),
      ]);
    } while (language !== getLanguage());
    showMap({ map, levels, solved: game.getProgress().solved, onClose: () => terminal.focus() });
  } catch {
    // A missing map file only disables the map; the game itself keeps working.
  }
}

const mapButton = document.getElementById('map-button');
mapButton.addEventListener('mousedown', (event) => event.preventDefault());
mapButton.addEventListener('click', () => {
  openMap();
});

const storyButton = document.getElementById('story-button');
storyButton.addEventListener('mousedown', (event) => event.preventDefault());
storyButton.addEventListener('click', () => {
  openStory();
});

const languageButton = document.getElementById('language-button');
languageButton.addEventListener('mousedown', (event) => event.preventDefault());
languageButton.addEventListener('click', () => {
  setLanguage(getLanguage() === 'es' ? 'en' : 'es');
  storeLanguage();
  refreshTexts();
});

boot();
