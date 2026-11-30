import { emitKeypressEvents, createInterface } from 'node:readline';
import { translate } from './messages.mjs';

export class InterruptedError extends Error {
  constructor(message = 'Interrupted') {
    super(message);
    this.name = 'InterruptedError';
    this.code = 'interrupted';
    this.interrupted = true;
  }
}

export function isInterrupted(error) {
  return Boolean(error?.interrupted || error?.code === 'interrupted');
}

let currentSession = null;

export function activeTerminalSession() {
  return currentSession;
}

export function assertNotInterrupted(session = activeTerminalSession()) {
  if (session?.interrupted) throw new InterruptedError();
}

function once(callback) {
  let called = false;
  return (...args) => {
    if (called) return;
    called = true;
    callback(...args);
  };
}

export class TerminalSession {
  constructor({
    input = process.stdin,
    output = process.stdout,
    signalSource = process,
    emitKeypressEventsFn = emitKeypressEvents,
    forceExit = (code) => process.exit(code),
    registerSignals = true,
    language = 'en',
  } = {}) {
    this.input = input;
    this.output = output;
    this.signalSource = signalSource;
    this.emitKeypressEventsFn = emitKeypressEventsFn;
    this.forceExit = forceExit;
    this.language = language;
    this.interrupted = false;
    this.signalCount = 0;
    this.resources = new Set();
    this.keypressDataListeners = [];
    this.installedKeypress = false;
    this.closed = false;
    this.registerSignals = registerSignals;
    this.sections = new Set();
    this.welcomeRendered = false;
    this.handleSignal = () => this.interrupt();
  }

  install() {
    if (!this.closed && this.registerSignals) {
      this.signalSource.on('SIGINT', this.handleSignal);
    }
    return this;
  }

  setLanguage(language) {
    this.language = language;
  }

  ensureKeypressEvents() {
    if (this.installedKeypress) return;
    const before = new Set(this.input.listeners('data'));
    this.emitKeypressEventsFn(this.input);
    this.keypressDataListeners = this.input.listeners('data')
      .filter((listener) => !before.has(listener));
    this.installedKeypress = true;
  }

  register({ cleanup, interrupt }) {
    const resource = {
      cleanup: once(cleanup ?? (() => {})),
      interrupt: interrupt ?? (() => {}),
      closed: false,
    };
    this.resources.add(resource);
    return () => {
      if (resource.closed) return;
      resource.closed = true;
      resource.cleanup();
      this.resources.delete(resource);
    };
  }

  interrupt() {
    if (this.closed) return;
    this.signalCount += 1;
    if (!this.interrupted) this.interrupted = true;
    const error = new InterruptedError();
    for (const resource of [...this.resources]) {
      try {
        resource.cleanup();
      } finally {
        resource.interrupt(error);
      }
    }
    if (this.signalCount > 1) this.forceExit(130);
    return error;
  }

  cleanup() {
    if (this.closed) return;
    for (const resource of [...this.resources]) {
      resource.cleanup();
    }
    this.resources.clear();
  }

  close() {
    if (this.closed) return;
    this.cleanup();
    if (this.registerSignals) this.signalSource.off('SIGINT', this.handleSignal);
    for (const listener of this.keypressDataListeners) {
      this.input.off('data', listener);
    }
    this.keypressDataListeners = [];
    this.closed = true;
  }
}

const SECTION_KEYS = new Set(['profile', 'auth', 'models', 'project', 'plan', 'conflict', 'apply']);
export const WELCOME_ART_ROWS = [
  '..........GGGWWWW.....',
  '.......GGGGGWWWWW.....',
  '......GGGGWWWWWWW.....',
  '.....WWWWWWWWCCCCC....',
  '....GW..CCCCCCCCCCC...',
  '...GW...CCCW....CCCCC.',
  '...GW..CCCWWW..C.CCCC.',
  '..GWWW.CCWWWWCCC..CCC.',
  '...GWW.CCWWWWCCC...CC.',
  '....GWCC.WWWCCC...CCC.',
  '....GWWCCWWWCCC...CCC.',
  '...GWWWWWWWCCC....CCC.',
  '.GGW..WWWW.CCC....CCC.',
  '.GWWW.WWWW.CCC...CCCC.',
  'GWWWWWWW..CCC....CCCC.',
  '.GWWWWW..CCCC...CC....',
  '....GWCCCCCCCCC..CC...',
  '.....CCCCCCCCCCCC.....',
  '......CCCCCCCCCC......',
  '............CC........',
];
const ASCII_WELCOME_ART = [
  '   _#####_   ',
  ' .###  ###.  ',
  ' ##  ### ##  ',
  ' ##.###  .## ',
  '  ###. .###  ',
  ' .##  ###.   ',
  '  #######.   ',
  '    `##`     ',
];
const ANSI = {
  reset: '\x1B[0m',
  white: '\x1B[38;5;255m',
  gray: '\x1B[38;5;250m',
  cyan: '\x1B[38;5;51m',
  backgroundWhite: '\x1B[48;5;255m',
  backgroundGray: '\x1B[48;5;250m',
  backgroundCyan: '\x1B[48;5;51m',
};

function wrapText(text, width) {
  const words = String(text).split(/\s+/u).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = '';
    }
    if (word.length > width) {
      let remaining = word;
      while (remaining.length > width) {
        lines.push(remaining.slice(0, width));
        remaining = remaining.slice(width);
      }
      line = remaining;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function unicodeSupported(env = process.env) {
  return env.TERM !== 'dumb' && !/ascii/iu.test(String(env.LC_CTYPE ?? env.LANG ?? ''));
}

function colorSupported(env = process.env) {
  return env.TERM !== 'dumb' && !Object.hasOwn(env, 'NO_COLOR');
}

function colorFor(pixel) {
  return pixel === 'C' ? ANSI.cyan : pixel === 'G' ? ANSI.gray : ANSI.white;
}

function backgroundFor(pixel) {
  return pixel === 'C' ? ANSI.backgroundCyan : pixel === 'G' ? ANSI.backgroundGray : ANSI.backgroundWhite;
}

export function renderWelcomeArt() {
  const rows = [];
  for (let index = 0; index < WELCOME_ART_ROWS.length; index += 2) {
    const upper = WELCOME_ART_ROWS[index];
    const lower = WELCOME_ART_ROWS[index + 1] ?? '......................';
    let row = '';
    for (let column = 0; column < upper.length; column += 1) {
      const top = upper[column];
      const bottom = lower[column];
      if (top === '.' && bottom === '.') {
        row += ' ';
      } else if (top === '.') {
        row += `${colorFor(bottom)}▄${ANSI.reset}`;
      } else if (bottom === '.') {
        row += `${colorFor(top)}▀${ANSI.reset}`;
      } else if (top === bottom) {
        row += `${backgroundFor(top)} ${ANSI.reset}`;
      } else {
        row += `${colorFor(top)}${backgroundFor(bottom)}▀${ANSI.reset}`;
      }
    }
    rows.push(row);
  }
  return rows;
}

export function showInstallerWelcome(session, language, { unicode, color, env = process.env } = {}) {
  if (!session || session.closed || session.interrupted || !session.output.isTTY) return false;
  if (session.welcomeRendered) return false;
  session.welcomeRendered = true;
  const width = Number.isInteger(session.output.columns) && session.output.columns > 0
    ? session.output.columns
    : 80;
  const supportsUnicode = unicode ?? unicodeSupported(env);
  const supportsColor = color ?? colorSupported(env);
  const wideEnough = width >= WELCOME_ART_ROWS[0].length + 24;
  const useColorArt = supportsUnicode && supportsColor && wideEnough;
  const intro = translate(language, 'welcome_intro').text;
  const art = width < 20 ? [] : useColorArt ? renderWelcomeArt() : ASCII_WELCOME_ART;
  const artWidth = useColorArt ? WELCOME_ART_ROWS[0].length : ASCII_WELCOME_ART[0].length;
  const availableForRight = width - artWidth - 3;

  if (!wideEnough) {
    session.output.write(`${[
      ...art,
      ...(art.length > 0 ? [''] : []),
      ...wrapText(intro, Math.max(1, width)),
    ].join('\n')}\n\n`);
    return true;
  }

  const rightLines = wrapText(intro, Math.max(20, availableForRight));
  const topOffset = Math.max(0, Math.floor((art.length - rightLines.length) / 2));
  const lines = Array.from(
    { length: Math.max(art.length, rightLines.length) },
    (_, index) => {
      const left = art[index] ?? ''.padEnd(artWidth);
      const right = rightLines[index - topOffset] ?? '';
      return `${left}${'   '}${right}`.trimEnd();
    }
  );
  session.output.write(`${lines.join('\n')}\n\n`);
  return true;
}

export function showInstallerSection(session, language, step) {
  if (!session || session.closed || session.interrupted || !session.output.isTTY) return;
  if (!SECTION_KEYS.has(step) || session.sections.has(step)) return;
  session.sections.add(step);
  const title = translate(language, `banner_${step}`).text;
  const detail = translate(language, `banner_${step}_next`).text;
  const text = `${title} — ${detail}`;
  const width = Number.isInteger(session.output.columns) && session.output.columns > 0
    ? session.output.columns
    : 0;
  session.output.write(`${wrapText(text, width > 0 ? Math.max(1, width) : 80).join('\n')}\n\n`);
}

export function createTerminalSession(options = {}) {
  const session = new TerminalSession(options).install();
  if (options.activate !== false && currentSession === null) currentSession = session;
  return session;
}

export function closeTerminalSession(session) {
  session?.close();
  if (currentSession === session) currentSession = null;
}

export function interruptedMessage(language = 'en') {
  return translate(language, 'interrupted').text;
}

export function question(session, label, fallback = '') {
  session ??= createTerminalSession({ registerSignals: false, activate: false });
  assertNotInterrupted(session);
  const input = session.input;
  const output = session.output;
  const rl = createInterface({ input, output });
  const suffix = fallback ? ` [${fallback}]` : '';

  return new Promise((resolve, reject) => {
    let settled = false;
    const release = session.register({
      cleanup: () => {
        rl.close();
      },
      interrupt: (error) => finish(error),
    });
    const finish = (error, answer) => {
      if (settled) return;
      settled = true;
      release();
      output.write('\n');
      if (error) reject(error);
      else resolve(answer);
    };
    rl.once('SIGINT', () => {
      session.interrupt();
    });
    rl.question(`${label}${suffix}: `, (answer) => {
      finish(null, String(answer).trim() || fallback);
    });
  });
}
