/**
 * Language support: the current language, the UI strings in every language and the helpers
 * that overlay an English translation file on the Spanish level data. It knows nothing about
 * the DOM and can be imported from Node as well as from the browser.
 * @module i18n
 */

/**
 * Supported language code.
 * @typedef {'es'|'en'} Language
 */

const LANGUAGE_KEY = 'netlab.language.v1';
const DEFAULT_LANGUAGE = 'es';

/**
 * UI strings by language and key. "{name}" marks a parameter. Spanish is the reference:
 * a key missing in another language falls back to it.
 */
const STRINGS = {
  es: {
    'app.title': 'netlab - aprende enrutamiento IP',
    'app.loadError': 'No se pudo cargar el juego ({message}). Abre la página desde un servidor local: ejecuta "uv run python -m http.server 8000" en la carpeta del proyecto y visita http://localhost:8000.',
    // The language button offers the other language, in that language.
    'language.code': 'EN',
    'language.switch': 'Switch to English',

    'topbar.levels': 'Niveles',
    'topbar.map': 'Mapa',
    'topbar.story': 'Historia',
    'pane.console': 'Consola',
    'pane.topology': 'Esquema de la red',
    'pane.tutor': 'Tutor',

    'unit.step': 'Paso',
    'unit.challenge': 'Reto',
    'location.title': '{unit} {position} de {total}: {title}',
    'location.lockedTip': 'Supera el {unit} {position} para desbloquearlo',
    'location.lockedLabel': '{unit} {position}: bloqueado',
    'location.dotLabel': '{unit} {position}: {title}',
    'tab.soon': 'Próximamente',
    'tab.lockedTip': 'Supera el {tab} para desbloquearlo',

    'console.banner': 'netlab - consola de {host}. Escribe "help" para ver los comandos disponibles.',
    'console.input': 'Consola de comandos',

    'shell.help': [
      'Comandos disponibles en este laboratorio:',
      '  ip addr                                     muestra las interfaces y sus direcciones',
      '  ip route                                    muestra la tabla de rutas',
      '  ip route add <prefijo> via <gateway>        añade una ruta (opcional: dev <interfaz>)',
      '  ip route del <prefijo>                      borra una ruta',
      '  ip route replace <prefijo> via <gateway>    añade una ruta o sustituye la existente',
      '  ip route get <ip>                           dice qué ruta usaría un paquete hacia esa IP',
      '  ping [-c N] <ip>                            envia paquetes de prueba (eco ICMP)',
      '  ssh <máquina|ip>                            entra en otra máquina',
      '  exit                                        vuelve a la máquina anterior',
      '  clear                                       limpia la consola',
      '  help                                        muestra esta ayuda',
    ].join('\n'),

    'tutor.hint': 'Pista',
    'tutor.hintPrefix': 'Pista: ',
    'tutor.undo': 'Deshacer',
    'tutor.reset': 'Reiniciar',
    'tutor.goal': 'Objetivo',
    'tutor.intro': 'Introducción',
    'tutor.progress': 'Objetivo {met} de {total}',
    'tutor.skipTo': 'Ir al {tab}',
    'tutor.previous': 'Anterior',
    'tutor.next': 'Siguiente',
    'tutor.play': '¡A jugar!',
    'tutor.constraints': 'Sin romper esto',
    'tutor.note': 'Escribe comandos en la consola; el objetivo se comprueba tras cada uno.',
    'tutor.stepDone': 'Paso completado',
    'tutor.challengeDone': '¡Reto superado!',
    'tutor.log': 'Registro recuperado',
    'tutor.trainingDone': 'Entrenamiento completado.',
    'tutor.groupDone': '¡Has completado {tab}!',
    'tutor.nextGroupSoon': 'El siguiente nivel llegará pronto.',
    'tutor.keepTrying': 'Seguir probando',
    'tutor.nextStep': 'Siguiente paso',
    'tutor.nextChallenge': 'Siguiente reto',

    'map.label': 'Mapa',
    'map.discovered': '{count} de {total} máquinas descubiertas',
    'map.pickMachine': 'Pulsa una máquina marcada con «registro» para leerlo.',
    'map.logTitle': 'Registro recuperado',
    'map.logMark': 'registro',
    'map.readLog': 'Leer el registro de {host}',
    'map.diary': 'Diario · {count} de {total} registros',
    'map.missingOne': '1 registro por recuperar',
    'map.missingMany': '{count} registros por recuperar',
    'map.close': 'Cerrar',

    'story.label': 'Historia',
    'story.hide': 'No volver a mostrar',
    'story.start': 'Empezar',

    'topology.diagram': 'Esquema de red del reto {title}',
    'topology.router': 'router',
    'topology.host': 'equipo',
    'topology.console': 'tu consola',
    'topology.noRoute': 'sin ruta',
    'topology.noArp': 'ARP sin respuesta',
    'topology.ttlExpired': 'TTL agotado',
    'topology.dropped': 'descartado',
    'topology.failed': 'fallo',
  },
  en: {
    'app.title': 'netlab - learn IP routing',
    'app.loadError': 'The game could not be loaded ({message}). Open the page from a local server: run "uv run python -m http.server 8000" in the project folder and visit http://localhost:8000.',
    'language.code': 'ES',
    'language.switch': 'Cambiar a español',

    'topbar.levels': 'Levels',
    'topbar.map': 'Map',
    'topbar.story': 'Story',
    'pane.console': 'Console',
    'pane.topology': 'Network diagram',
    'pane.tutor': 'Tutor',

    'unit.step': 'Step',
    'unit.challenge': 'Challenge',
    'location.title': '{unit} {position} of {total}: {title}',
    'location.lockedTip': 'Complete {unit} {position} to unlock this one',
    'location.lockedLabel': '{unit} {position}: locked',
    'location.dotLabel': '{unit} {position}: {title}',
    'tab.soon': 'Coming soon',
    'tab.lockedTip': 'Complete {tab} to unlock it',

    'console.banner': 'netlab - console of {host}. Type "help" to see the available commands.',
    'console.input': 'Command console',

    'shell.help': [
      'Commands available in this lab:',
      '  ip addr                                     shows the interfaces and their addresses',
      '  ip route                                    shows the routing table',
      '  ip route add <prefix> via <gateway>         adds a route (optional: dev <interface>)',
      '  ip route del <prefix>                       deletes a route',
      '  ip route replace <prefix> via <gateway>     adds a route or replaces the existing one',
      '  ip route get <ip>                           tells which route a packet to that IP would use',
      '  ping [-c N] <ip>                            sends test packets (ICMP echo)',
      '  ssh <host|ip>                               opens a session on another host',
      '  exit                                        goes back to the previous host',
      '  clear                                       clears the console',
      '  help                                        shows this help',
    ].join('\n'),

    'tutor.hint': 'Hint',
    'tutor.hintPrefix': 'Hint: ',
    'tutor.undo': 'Undo',
    'tutor.reset': 'Reset',
    'tutor.goal': 'Goal',
    'tutor.intro': 'Introduction',
    'tutor.progress': 'Goal {met} of {total}',
    'tutor.skipTo': 'Go to {tab}',
    'tutor.previous': 'Previous',
    'tutor.next': 'Next',
    'tutor.play': 'Let\'s play!',
    'tutor.constraints': 'Without breaking this',
    'tutor.note': 'Type commands in the console; the goal is checked after each one.',
    'tutor.stepDone': 'Step completed',
    'tutor.challengeDone': 'Challenge completed!',
    'tutor.log': 'Recovered log',
    'tutor.trainingDone': 'Training completed.',
    'tutor.groupDone': 'You have completed {tab}!',
    'tutor.nextGroupSoon': 'The next level is coming soon.',
    'tutor.keepTrying': 'Keep experimenting',
    'tutor.nextStep': 'Next step',
    'tutor.nextChallenge': 'Next challenge',

    'map.label': 'Map',
    'map.discovered': '{count} of {total} hosts discovered',
    'map.pickMachine': 'Click a host marked “log” to read it.',
    'map.logTitle': 'Recovered log',
    'map.logMark': 'log',
    'map.readLog': 'Read the log of {host}',
    'map.diary': 'Diary · {count} of {total} logs',
    'map.missingOne': '1 log still to recover',
    'map.missingMany': '{count} logs still to recover',
    'map.close': 'Close',

    'story.label': 'Story',
    'story.hide': 'Don\'t show again',
    'story.start': 'Start',

    'topology.diagram': 'Network diagram of challenge {title}',
    'topology.router': 'router',
    'topology.host': 'host',
    'topology.console': 'your console',
    'topology.noRoute': 'no route',
    'topology.noArp': 'no ARP reply',
    'topology.ttlExpired': 'TTL expired',
    'topology.dropped': 'dropped',
    'topology.failed': 'failed',
  },
};

/** @type {Language} */
let language = DEFAULT_LANGUAGE;

/**
 * Tells whether a value is a supported language code.
 * @param {*} value - Value to check.
 * @returns {boolean} True for "es" and "en".
 */
function isLanguage(value) {
  return value === 'es' || value === 'en';
}

/**
 * Returns the current language.
 * @returns {Language} Current language code.
 */
export function getLanguage() {
  return language;
}

/**
 * Changes the current language. Unsupported values are ignored.
 * @param {string} value - "es" or "en".
 * @returns {void}
 */
export function setLanguage(value) {
  if (isLanguage(value)) {
    language = value;
  }
}

/**
 * Reads the language chosen in an earlier visit.
 * @returns {Language} Stored language, or Spanish when nothing valid is stored or storage is blocked.
 */
export function loadStoredLanguage() {
  try {
    const stored = globalThis.localStorage.getItem(LANGUAGE_KEY);
    return isLanguage(stored) ? stored : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

/**
 * Remembers the current language for the next visit. Does nothing when storage is blocked.
 * @returns {void}
 */
export function storeLanguage() {
  try {
    globalThis.localStorage.setItem(LANGUAGE_KEY, language);
  } catch {
    // Storage blocked: the choice is simply not remembered.
  }
}

/**
 * Returns a UI string in the current language.
 * @param {string} key - String key.
 * @param {Object<string, (string|number)>} [params] - Values for the "{name}" marks of the string.
 * @returns {string} The string (Spanish when missing in the current language, the key when unknown).
 */
export function t(key, params = {}) {
  const text = STRINGS[language][key] ?? STRINGS[DEFAULT_LANGUAGE][key] ?? key;
  return text.replace(/\{(\w+)\}/g, (mark, name) => (name in params ? String(params[name]) : mark));
}

/**
 * Picks the translation of one text.
 * @param {*} base - Spanish value.
 * @param {*} translated - Value found in the translation file.
 * @returns {*} The translation when both are texts and it is not empty, otherwise the base value.
 */
function pickText(base, translated) {
  return typeof base === 'string' && typeof translated === 'string' && translated !== '' ? translated : base;
}

/**
 * Translates a list item by item. A list whose length differs from the Spanish one is ignored as a whole.
 * @param {Array} base - Spanish list.
 * @param {*} translated - List found in the translation file.
 * @param {function(*, *): *} overlayItem - Combines a Spanish item with its translation.
 * @returns {Array} The translated list, or the base list.
 */
function overlayList(base, translated, overlayItem) {
  if (!Array.isArray(base) || !Array.isArray(translated) || base.length !== translated.length) {
    return base;
  }
  return base.map((item, i) => overlayItem(item, translated[i]));
}

/**
 * Applies the English texts of a level file. Only text fields change; the network and goals never do.
 * @param {Object} level - Spanish level definition.
 * @param {Object|null} text - Contents of levels/en/<level id>.json, or null to keep Spanish.
 * @returns {Object} Level with the translated texts (the same object when there is nothing to apply).
 */
export function overlayLevel(level, text) {
  if (!text) {
    return level;
  }
  const result = {
    ...level,
    title: pickText(level.title, text.title),
    intro: overlayList(level.intro, text.intro, (card, translated) => ({
      ...card,
      title: pickText(card.title, translated?.title),
      body: pickText(card.body, translated?.body),
    })),
    goalText: overlayList(level.goalText, text.goalText, pickText),
  };
  for (const field of ['hint', 'log', 'outro']) {
    if (level[field] !== undefined) {
      result[field] = pickText(level[field], text[field]);
    }
  }
  return result;
}

/**
 * Applies the English texts of the level index (tabs, group titles and level titles).
 * @param {Object} index - Spanish level index.
 * @param {Object|null} text - Contents of levels/en/index.json, or null to keep Spanish.
 * @returns {Object} Index with the translated texts (the same object when there is nothing to apply).
 */
export function overlayIndex(index, text) {
  if (!text) {
    return index;
  }
  return {
    ...index,
    groups: index.groups.map((group) => ({
      ...group,
      tab: pickText(group.tab, text.groups?.[group.id]?.tab),
      title: pickText(group.title, text.groups?.[group.id]?.title),
      levels: group.levels.map((entry) => ({ ...entry, title: pickText(entry.title, text.levels?.[entry.id]) })),
    })),
  };
}

/**
 * Applies the English texts of a colony map (title and machine details).
 * @param {Object} map - Spanish map file.
 * @param {Object|null} text - Contents of levels/en/map-<n>.json, or null to keep Spanish.
 * @returns {Object} Map with the translated texts (the same object when there is nothing to apply).
 */
export function overlayMap(map, text) {
  if (!text) {
    return map;
  }
  return {
    ...map,
    title: pickText(map.title, text.title),
    nodes: map.nodes.map((node) => ({ ...node, detail: pickText(node.detail, text.nodes?.[node.name]) })),
  };
}

/**
 * Applies the English texts of the opening story.
 * @param {Object} story - Spanish story file.
 * @param {Object|null} text - Contents of levels/en/story.json, or null to keep Spanish.
 * @returns {Object} Story with the translated texts (the same object when there is nothing to apply).
 */
export function overlayStory(story, text) {
  if (!text) {
    return story;
  }
  return {
    ...story,
    header: pickText(story.header, text.header),
    paragraphs: overlayList(story.paragraphs, text.paragraphs, pickText),
    signature: pickText(story.signature, text.signature),
  };
}
