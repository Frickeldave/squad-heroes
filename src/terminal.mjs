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

const SECTION_KEYS = new Set(['profile', 'auth', 'models', 'runners', 'project', 'plan', 'conflict', 'apply']);
export const WELCOME_ART_ROWS = [
  '.........wWWWWwwwWW...........',
  '.......wWWWWWWWWWWw...........',
  '......wWWWWWWWWWWW............',
  '.....wWWWWWWWWWWWw.c..........',
  '....gWWwg..g.gcCCCCCCCCcc.....',
  '....Ww......cCCCcccccCCCCc....',
  '...gW......cCCC.......CCCCC...',
  '...WW.....cCCWW........CCCCC..',
  '...WW....cCCwWw.....cc.cCCCCc.',
  '...WWWg..CCCWWg...cCCC..cCCCC.',
  '...WWWW.cCCWWWg..cCCC...cCCCCc',
  '...wWWw.CCCWWWwWwCCCc....CCCCC',
  '....gg..CCCCWWWWCCCCc....CCCCC',
  '........CCCCCWWwCCCC.....cCCCC',
  '.......gCCCCCWwcCCCC.....cCCCC',
  '.......WWCCCWW.CCCCC.....cCCCC',
  '......wWwwWWWW.CCCCc.....cCCCC',
  '......g..wWWWw.CCCCc.....CCCCc',
  '..w......WWWWg.CCCCc.....CCCCc',
  'gWWg.....WWWW.cCCCC......CCCC.',
  'WWWg....wWWWg.cCCCC.....cCCCc.',
  'WWWw....WWWw..cCCCc.....CCCC..',
  'gWWWg.gWWWw...CCCc......CCCc..',
  '.gWWWWWWWcccccCCc......cCCc...',
  '...ggggcCCCCCCCc......cCCc....',
  '......cCCCCCCCCCCc...cCCc.....',
  '......cCCCCCCCCCCCCCCCC.......',
  '.......CCCc..cCCCCCCcc........',
];
const COMPACT_WELCOME_ART_ROWS = [
  '.......wWWWWwww.........',
  '.....wWWWWWWWWw.........',
  '....wWWWWWWWWw.c........',
  '...gWWwg.g.cCCCCCCCc....',
  '...Ww....cCCCcccCCCCC...',
  '..WW....cCCWW....cCCCC..',
  '..WW...cCCWWw..cc.cCCCC.',
  '..WWWg.CCCWWg.cCC..CCCCC',
  '..wWWw.CCWWWwCCCc...CCCC',
  '...gg..CCCCWWCCCC...CCCC',
  '......gCCCWWcCCCC...CCCC',
  '.....WWCCWW.CCCCC...CCCC',
  '....gWwWWWW.CCCCC...CCCC',
  '.w...wWWWg.CCCCc...cCCCc',
  'WWg...WWWg.CCCCc...CCCC.',
  'WWWw.wWWWc.CCCC....CCCC.',
  '.gWWWWWg..cCCc....cCCC..',
  '...gWWcCCCCCCc...cCCc...',
  '.....cCCCCCCCCCc.cCCC...',
  '......cCCCCCCCCCCCCC....',
  '.......CCCc..cCCCcc.....',
  '........ccccccccc.......',
  '........ccccccc.........',
  '........................',
];
const ANSI = {
  reset: '\x1B[0m',
};
const PIXEL_COLORS = { W: 255, w: 252, g: 245, C: 51, c: 45 };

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

function wrapWelcomeText(text, width, supportsUnicode) {
  const bullet = supportsUnicode ? '•' : '-';
  return String(text)
    .replaceAll('•', bullet)
    .split('\n')
    .flatMap((sourceLine) => {
      const match = sourceLine.match(/^(\s*(?:[•-]\s+)?)(.*)$/u);
      const prefix = match[1];
      const content = match[2];
      const wrapped = wrapText(content, Math.max(1, width - prefix.length));
      if (wrapped.length === 0) return [''];
      return wrapped.map((line, index) =>
        `${index === 0 ? prefix : ' '.repeat(prefix.length)}${line}`
      );
    });
}

function unicodeSupported(env = process.env) {
  return env.TERM !== 'dumb' && !/ascii/iu.test(String(env.LC_CTYPE ?? env.LANG ?? ''));
}

export function colorizeCyan(text, { stream = process.stdout, env = process.env } = {}) {
  return stream?.isTTY && !Object.hasOwn(env, 'NO_COLOR') ? `\x1B[36m${text}${ANSI.reset}` : text;
}

function colorSupported(env = process.env) {
  return env.TERM !== 'dumb' && !Object.hasOwn(env, 'NO_COLOR');
}

function foregroundFor(pixel) {
  return `\x1B[38;5;${PIXEL_COLORS[pixel]}m`;
}

function backgroundFor(pixel) {
  return `\x1B[48;5;${PIXEL_COLORS[pixel]}m`;
}

function pixelFamily(pixel) {
  return pixel === 'C' || pixel === 'c' ? 'cyan' : pixel === '.' ? 'empty' : 'gray';
}

export function renderWelcomeArt(sourceRows = WELCOME_ART_ROWS, { monochrome = false } = {}) {
  const rendered = [];
  for (let index = 0; index < sourceRows.length; index += 2) {
    const upper = sourceRows[index];
    const lower = sourceRows[index + 1] ?? '.'.repeat(sourceRows[0].length);
    let row = '';
    for (let column = 0; column < upper.length; column += 1) {
      const top = upper[column];
      const bottom = lower[column];
      if (monochrome) {
        const topFamily = pixelFamily(top);
        const bottomFamily = pixelFamily(bottom);
        if (topFamily === 'empty' && bottomFamily === 'empty') row += ' ';
        else if (topFamily === 'empty') row += '▄';
        else if (bottomFamily === 'empty') row += '▀';
        else if (topFamily === bottomFamily) row += topFamily === 'gray' ? '█' : '▓';
        else row += '▀';
        continue;
      }
      if (top === '.' && bottom === '.') {
        row += ' ';
      } else if (top === '.') {
        row += `${foregroundFor(bottom)}▄${ANSI.reset}`;
      } else if (bottom === '.') {
        row += `${foregroundFor(top)}▀${ANSI.reset}`;
      } else if (top === bottom) {
        row += `${foregroundFor(top)}█${ANSI.reset}`;
      } else {
        row += `${foregroundFor(top)}${backgroundFor(bottom)}▀${ANSI.reset}`;
      }
    }
    rendered.push(row);
  }
  return rendered;
}

function renderAsciiWelcomeArt() {
  return renderWelcomeArt(COMPACT_WELCOME_ART_ROWS, { monochrome: true })
    .map((row) => row.replace(/[█▓▀▄]/gu, '#'));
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
  const artWidth = WELCOME_ART_ROWS[0].length;
  const availableForRight = width - artWidth - 3;
  const useColorArt = supportsUnicode && supportsColor && availableForRight >= 80;

  if (!useColorArt) {
    const intro = translate(language, 'welcome_compact').text;
    session.output.write(`${wrapWelcomeText(intro, Math.max(1, width), supportsUnicode).join('\n')}\n\n`);
    return true;
  }

  const intro = translate(language, 'welcome_intro').text;
  const art = renderWelcomeArt();
  const rightLines = wrapWelcomeText(intro, availableForRight, supportsUnicode);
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

// readOnly (--verify or --dry-run) uses a detail text that promises no apply step.
export function showInstallerSection(session, language, step, { readOnly = false } = {}) {
  if (!session || session.closed || session.interrupted || !session.output.isTTY) return;
  if (!SECTION_KEYS.has(step) || session.sections.has(step)) return;
  session.sections.add(step);
  const title = translate(language, `banner_${step}`).text;
  const detail = translate(language, readOnly && step === 'conflict' ? 'banner_conflict_next_readonly' : `banner_${step}_next`).text;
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
