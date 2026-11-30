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
const UNICODE_LOGO = [
  '  ▄████▄  ',
  ' ▐█▒▒▒██▌ ',
  ' █▒▒██  █ ',
  ' ▐███▒▒█▌ ',
  '  ▀████▀  ',
];
const ASCII_LOGO = [
  '  .####.  ',
  ' /#..##\\ ',
  ' #..## # ',
  ' \\###..# ',
  '  `####`  ',
];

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

export function showInstallerSection(session, language, step, { unicode } = {}) {
  if (!session || session.closed || session.interrupted || !session.output.isTTY) return;
  if (!SECTION_KEYS.has(step) || session.sections.has(step)) return;
  session.sections.add(step);
  const title = translate(language, `banner_${step}`).text;
  const detail = translate(language, `banner_${step}_next`).text;
  const text = `${title} — ${detail}`;
  const width = Number.isInteger(session.output.columns) && session.output.columns > 0
    ? session.output.columns
    : 0;
  const logoWidth = UNICODE_LOGO[0].length;
  if (width < logoWidth + 22) {
    session.output.write(`${wrapText(text, Math.max(20, width || 20)).join('\n')}\n\n`);
    return;
  }
  const supportsUnicode = unicode ?? (
    process.env.TERM !== 'dumb' &&
    !/ascii/iu.test(String(process.env.LC_CTYPE ?? process.env.LANG ?? ''))
  );
  const logo = supportsUnicode ? UNICODE_LOGO : ASCII_LOGO;
  const rightLines = wrapText(text, Math.max(20, width - logoWidth - 3));
  const lines = Array.from(
    { length: Math.max(logo.length, rightLines.length) },
    (_, index) => `${logo[index] ?? ''.padEnd(logoWidth)}   ${rightLines[index] ?? ''}`.trimEnd()
  );
  session.output.write(`${lines.join('\n')}\n\n`);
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
