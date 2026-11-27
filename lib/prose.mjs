// Running vale, in one place.
//
// bin/lint-prose.mjs, bin/test-prose.mjs and hooks/check-prose.mjs all need the same two
// things: the binary's path, and the second pass that reads a Vue component's comments.
// Keeping those here means the Vue handling has one implementation rather than one per
// caller.

import { spawnSync } from 'node:child_process';
import {
   copyFileSync,
   existsSync,
   mkdirSync,
   mkdtempSync,
   readdirSync,
   readFileSync,
   renameSync,
   rmSync,
   statSync,
   writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, extname, isAbsolute, join, relative } from 'node:path';

const require = createRequire(import.meta.url);

export const REPO_ROOT = join(dirname(new URL(import.meta.url).pathname), '..');

const SYNC_TIMEOUT_MS = 20_000;

/**
 * Extensions vale never sees, because opening them buys nothing.
 *
 * Two kinds: bytes that are not text at all, and generated text no person reads. Every
 * other extension is checked, and .vale.ini decides which rules apply to it. Which of
 * the two files an extension belongs in: a format vale could read, such as `.json`, goes
 * in the skip section of .vale.ini, where a project can override it. A `.png` goes here.
 *
 * The old arrangement was the other way around, an allowlist of extensions to check, and
 * it let a commit message written to a `.txt` file reach a repository unread.
 */
const NOT_TEXT = new Set([
   // Images and other art
   '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.tif', '.tiff',
   '.ico', '.icns', '.heic', '.heif', '.psd', '.ai', '.sketch', '.fig', '.xcf',
   // Documents that are not plain text
   '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.key', '.numbers', '.pages',
   // Archives and disk images
   '.zip', '.gz', '.tgz', '.bz2', '.xz', '.zst', '.tar', '.7z', '.rar', '.dmg', '.iso',
   // Fonts
   '.woff', '.woff2', '.ttf', '.ttc', '.otf', '.eot',
   // Audio and video
   '.mp3', '.m4a', '.wav', '.aiff', '.flac', '.ogg', '.opus',
   '.mp4', '.m4v', '.mov', '.avi', '.mkv', '.webm', '.wmv',
   // Compiled and packaged code
   '.wasm', '.so', '.dylib', '.dll', '.exe', '.o', '.a', '.node', '.class', '.jar',
   '.pyc', '.pyo', '.rlib', '.rmeta', '.pdb', '.apk', '.aab', '.ipa', '.pkg', '.deb', '.rpm',
   // Databases and columnar data
   '.db', '.sqlite', '.sqlite3', '.mdb', '.realm', '.parquet', '.avro', '.orc',
   '.arrow', '.feather', '.npy', '.npz', '.pkl', '.pickle', '.bin', '.dat',
   // Keys and certificates held as bytes
   '.p12', '.pfx', '.jks', '.keystore',
   // Generated text nobody reads
   '.map', '.min',
]);

// Text with no code syntax of its own, so an em dash or a semicolon in it is prose
// punctuation and can be counted. A `.vue` or `.html` file includes script, where a
// semicolon is a statement terminator, so those stay out.
export const PUNCTUATED = new Set([ '.md', '.mdx', '.txt', '.rst', '.adoc' ]);

// Some files name the banned words rather than use them: the word lists define them, the
// fixture exists to trip them, the test asserts which ones it trips, and the generator's
// comments cite the spellings it leaves out. Backticks exempt a word in Markdown, where
// vale skips inline code spans, but not in a source comment.
const SKIPPED = [
   /(^|\/)(styles|test-fixtures|node_modules)\//,
   /(^|\/)(test-prose|build-british)\.mjs$/,
   // A hook test feeds the hook a banned word and asserts that it blocks, so the word has
   // to survive being written to the file.
   /(^|\/)hooks\/__tests__\//,
];

export function isSkipped(file) {
   return SKIPPED.some((pattern) => { return pattern.test(file); });
}

export function isChecked(file) {
   return !NOT_TEXT.has(extname(file).toLowerCase());
}

/**
 * The vale binary, or null when it is not installed.
 *
 * The published package downloads it in a postinstall step, after npm has already linked
 * node_modules/.bin, so there is no symlink to rely on.
 */
export function valeBinary() {
   try {
      return join(dirname(require.resolve('@vvago/vale/package.json', { paths: [ REPO_ROOT ] })), 'bin', 'vale');
   } catch {
      return null;
   }
}

/**
 * The `.vale.ini` that governs the given directory.
 *
 * The nearest config above the path wins, so a project pointing at its own vale package
 * is linted with its own rules and its own vocabulary. This repo's config is the
 * fallback, which is what a project with no config of its own gets.
 *
 * vale resolves a relative `StylesPath` against the config file rather than the working
 * directory, so passing `--config` is enough. The working directory stays at REPO_ROOT,
 * where the relative paths the CLI passes are resolved.
 */
export function configFor(startDir) {
   for (let dir = startDir; dir !== dirname(dir); dir = dirname(dir)) {
      const found = join(dir, '.vale.ini');

      if (existsSync(found)) {
         return found;
      }
   }
   return join(REPO_ROOT, '.vale.ini');
}

/**
 * Every file under a local vale package's `styles/`, keyed by its path once synced.
 *
 * A package is a directory holding `.vale.ini` and `styles/`. `vale sync` copies that
 * `styles/` tree into the consumer's StylesPath, so the relative path inside the package
 * is the relative path inside StylesPath. A package named by URL or by a bundled name is
 * not a directory here and produces nothing.
 */
function packagedStyles(dir) {
   const root = join(dir, 'styles'),
         found = new Map();

   function walk(from) {
      for (const entry of readdirSync(from, { withFileTypes: true })) {
         const full = join(from, entry.name);

         if (entry.isDirectory()) {
            walk(full);
         } else if (entry.isFile()) {
            found.set(relative(root, full), full);
         }
      }
   }

   try {
      walk(root);
   } catch {
      return new Map();
   }
   return found;
}

/**
 * What is wrong with a config's synced packages, as a sentence, or null when nothing is.
 *
 * Two failures read exactly like clean prose. vale exits 0 and reports nothing when its
 * StylesPath is missing, so a project that has never run `vale sync` looks like a pass.
 * A project that synced once and has an old copy looks like a pass too, and that one is
 * worse: it reports real alerts, just not the current set of them.
 *
 * `vale sync` does not refresh a package that is already in StylesPath. It reports
 * success and leaves the old files, so editing a rule upstream has no effect on any
 * consumer until StylesPath is deleted. The returned sentence says that, because the
 * command that looks like the fix is not the fix.
 *
 * The comparison is by content rather than by timestamp. A branch switch upstream rewrites
 * timestamps without changing a rule, and `vale sync` does not preserve them either.
 */
export function syncProblem(config) {
   const synced = syncedStyles(config);

   if (!synced) {
      return null;
   }
   const { stylesPath, expected } = synced;

   if (!hasSyncedCopy(stylesPath)) {
      return `${config} names vale packages that are not synced. Run \`vale sync\` there.`;
   }

   for (const [ path, { source, dir } ] of expected) {
      if (isCurrentCopy(join(stylesPath, path), source)) {
         continue;
      }
      return `${stylesPath} has an old copy of ${dir}. \`vale sync\` will not replace it. `
         + `Delete ${stylesPath} and sync again, or run the setup script the project documents.`;
   }
   return null;
}

/**
 * Brings a config's StylesPath up to date with its packages.
 *
 * A StylesPath that was never synced gets a real `vale sync`. Copying the style files is
 * not enough there: the sync also writes `.vale-config/`, which is how vale applies each
 * package's own `.vale.ini` settings to the project. The sync is given a time limit,
 * because a package given by URL is a download and the hook that calls this is waited on.
 *
 * A StylesPath that was synced once has each old file replaced with the current file from
 * its package. This is the step that `vale sync` leaves out. Only a file that a local
 * package provides is written, and no file is deleted, so a rule the project keeps beside
 * the synced files stays.
 *
 * Each file is written beside its destination and then renamed over it. vale in another
 * session may read StylesPath at the same moment, and after a rename it reads either the
 * old file or the new one, never part of one.
 */
export function refreshSyncedStyles(config) {
   const synced = syncedStyles(config),
         vale = valeBinary();

   if (!synced) {
      return;
   }

   if (!hasSyncedCopy(synced.stylesPath)) {
      if (vale) {
         // vale resolves a relative `Packages` entry against the working directory.
         spawnSync(vale, [ `--config=${config}`, 'sync' ], { cwd: dirname(config), stdio: 'ignore', timeout: SYNC_TIMEOUT_MS });
      }
      return;
   }

   for (const [ path, { source } ] of synced.expected) {
      const target = join(synced.stylesPath, path),
            staged = `${target}.${process.pid}.tmp`;

      if (isCurrentCopy(target, source)) {
         continue;
      }
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, staged);
      renameSync(staged, target);
   }
}

/**
 * Where a config's packages are synced to, and the files they should have there.
 *
 * `expected` has one entry for each file path under StylesPath, with the package file it
 * is a copy of. Null for a config that cannot be read, or that lists no packages.
 */
function syncedStyles(config) {
   let text;

   try {
      text = readFileSync(config, 'utf8');
   } catch {
      return null;
   }
   const packages = (/^\s*Packages\s*=\s*(.+?)\s*$/m).exec(text);

   if (!packages) {
      return null;
   }
   const named = (/^\s*StylesPath\s*=\s*(.+?)\s*$/m).exec(text),
         stylesPath = join(dirname(config), named ? named[1] : 'styles'),
         expected = new Map();

   // Left to right, so a later package's copy of a path is the one that should be on disk.
   for (const entry of packages[1].split(',')) {
      const dir = isAbsolute(entry.trim()) ? entry.trim() : join(dirname(config), entry.trim());

      for (const [ path, source ] of packagedStyles(dir)) {
         expected.set(path, { source, dir });
      }
   }
   return { stylesPath, expected };
}

function hasSyncedCopy(stylesPath) {
   return existsSync(stylesPath) && readdirSync(stylesPath).length > 0;
}

function isCurrentCopy(synced, source) {
   return existsSync(synced) && readFileSync(synced).equals(readFileSync(source));
}

/** The config for a path that may be relative to REPO_ROOT. */
function configForFile(file) {
   return configFor(dirname(isAbsolute(file) ? file : join(REPO_ROOT, file)));
}

/**
 * Runs vale and returns its alerts, or null when vale itself failed.
 *
 * A failed run must not read as a clean pass. vale writes a runtime error to stdout for a
 * single path and to stderr for several, so both are read.
 */
export function runVale(vale, config, args, input) {
   const result = spawnSync(vale, [ '--output=JSON', `--config=${config}`, ...args ], {
      // vale resolves a relative `Packages` entry against the working directory rather
      // than against the config naming them, so it has to run beside its own config. For
      // this repo's config that is REPO_ROOT, which is where the CLI's relative paths are
      // resolved, so nothing about linting this repo changes.
      cwd: dirname(config),
      input,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
   });

   if (result.error) {
      return null;
   }

   for (const stream of [ result.stdout, result.stderr ]) {
      if (!stream?.trim()) {
         continue;
      }

      let parsed;

      try {
         parsed = JSON.parse(stream);
      } catch {
         continue;
      }
      if (typeof parsed.Code === 'string') {
         return null;
      }
      if (stream === result.stdout) {
         return parsed;
      }
   }
   return result.status === 0 ? {} : null;
}

/**
 * Every checkable file under the given paths. A path may be a file or a directory.
 *
 * A plain walk, so this works outside a git repository. Dot directories are skipped
 * whole: they define editor and tool config, which is where vale hit frontmatter it could
 * not parse and stopped. That also means .github is not read.
 */
export function collectFiles(paths) {
   const found = [];

   function walk(dir) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
         const full = join(dir, entry.name);

         if (entry.isDirectory()) {
            if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
               walk(full);
            }
         } else if (entry.isFile()) {
            found.push(full);
         }
      }
   }

   for (const path of paths) {
      const full = join(REPO_ROOT, path);

      let info;

      try {
         info = statSync(full);
      } catch {
         continue;
      }
      if (info.isDirectory()) {
         walk(full);
      } else {
         found.push(full);
      }
   }

   return [ ...new Set(found.map((f) => { return relative(REPO_ROOT, f); })) ]
      .filter((f) => { return isChecked(f) && !isSkipped(f); })
      .sort();
}

/**
 * Extensions vale has no comment syntax for, and the extension to read them as instead.
 *
 * Vale reads a file it does not recognize as one long sentence, so a listed word in a
 * string literal is reported the same as one in a paragraph. It knows `.js` and `.ts` but
 * not `.mjs`, `.cjs`, `.mts` or `.cts`, which is every file in bin/, lib/ and hooks/.
 *
 * A `[formats]` alias does not fix this. `mjs = js` in .vale.ini makes vale report nothing
 * at all for a `.mjs` file, because that section maps an extension onto a markup format
 * rather than onto a comment syntax.
 *
 * Kotlin, shell, SQL, SCSS, YAML, TOML and Terraform have no comment syntax in vale
 * either, and no near neighbor to borrow one from, so they stay read in full.
 */
const READ_AS = new Map([
   [ '.mjs', '.js' ],
   [ '.cjs', '.js' ],
   [ '.mts', '.ts' ],
   [ '.cts', '.ts' ],
]);

// The prose in a source file that vale never reads. It reads a file's comments and
// nothing else, so a test's name, an assertion's message, a thrown error, a command's own
// help text and a log line all go unchecked, and each of those is read more often than
// most documentation.
//
// Every pattern calls the sentence it finds `prose` and the quote around it `q`, so
// one pattern reads a single-quoted, double-quoted or backtick string. Each has the `d` flag
// because the mask below needs the string's offsets, not its text.
//
// `OWN_CALL` keeps a method on something else out, so `regex.test('...')` and
// `page.expect('...')` are not read. `NESTED_ARG` allows one level of parentheses in the
// value an assertion compares.
//
// Two call forms are out of reach of a regex and stay unread: a name behind a second call,
// such as `it.each([1, 2])('retries %i times')`, and an assertion whose value nests more
// than one level of parentheses.
const QUOTED = String.raw`(?<q>['"\`])(?<prose>(?:\\.|(?!\k<q>)[^\\])*)\k<q>`,
      OWN_CALL = String.raw`(?<![.\w$])`,
      NESTED_ARG = String.raw`(?:[^()]|\([^()]*\))*`,
      // A flag or name argument, which is what a help string follows.
      FLAG_ARG = String.raw`(?:'[^']*'|"[^"]*")`;

const SOURCE_STRINGS = [
   // A test's name, in vitest, jest, mocha and Playwright.
   `${OWN_CALL}(?:describe|context|it|test|specify|bench)(?:\\.[A-Za-z]+)*\\s*\\(\\s*${QUOTED}`,
   // An assertion's message, printed beside the values it compared.
   `${OWN_CALL}(?:expect|assert)(?:\\.[A-Za-z]+)*\\s*\\(${NESTED_ARG},\\s*${QUOTED}\\s*\\)`,
   // The message in a thrown error or a Rust panic, which is what a person sees when the
   // program stops.
   `(?:new\\s+\\w*Error|panic!|unreachable!|todo!|unimplemented!|raise\\s+\\w+)\\s*\\(\\s*${QUOTED}`,
   // A command line's own documentation: commander's `.description()` and `.option()`,
   // clap's `help =` and `about =`. Documentation that ships inside the binary.
   `\\.(?:description|summary|usage|addHelpText)\\s*\\(\\s*${QUOTED}`,
   `\\.(?:option|requiredOption|argument|command)\\s*\\(\\s*${FLAG_ARG}\\s*,\\s*${QUOTED}`,
   `${OWN_CALL}(?:help|about|long_about|long_help)\\s*=\\s*${QUOTED}`,
   // A log line, read by whoever is working out what went wrong.
   `${OWN_CALL}(?:log|logger|console|tracing)\\.[A-Za-z]+\\s*\\(\\s*${QUOTED}`,
   `${OWN_CALL}(?:info|warn|error|debug|trace)!\\s*\\(\\s*${QUOTED}`,
].map((source) => { return new RegExp(source, 'dg'); });

// A prompt body assigned to a name has no call to anchor on, and reading every quote in a
// file is not reliable: an apostrophe in a comment opens a string that never closes. A file
// says so itself with a `prose-lint: strings` comment on its own line, and then every
// string that follows an assignment, a comma, an opening bracket or a line start is read.
const OPT_IN = /^[ \t]*(?:\/\/|#|\/\*)[ \t]*prose-lint:[ \t]*strings\b/m,
      ASSIGNED = new RegExp(String.raw`(?<=(?:^|[=+,([])[ \t]*)${QUOTED}`, 'dgm');

const SOURCE_EXT = new Set([
   '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.rs', '.swift',
]);

/**
 * The file's text with every character replaced by a space, except the sentences the
 * patterns above find. Empty when the file has none.
 *
 * Masking rather than extracting keeps every offset, so vale's line and column point at
 * the source file and the hook's Edit filter compares the same numbers it always has.
 *
 * The result is read as `.txt`. Markdown reads a line indented four spaces as a code
 * block and a test name is always indented, so `.md` would skip nearly all of them. Plain
 * text has no code span either, so backtick spans are masked here to stop a reported term
 * inside `--force-flag` from counting.
 */
export function stringShadow(source) {
   const out = source.split('').map((ch) => { return ch === '\n' ? '\n' : ' '; });

   let found = false;

   for (const pattern of OPT_IN.test(source) ? [ ...SOURCE_STRINGS, ASSIGNED ] : SOURCE_STRINGS) {
      for (const match of source.matchAll(pattern)) {
         const span = match.indices?.groups?.prose;

         if (!span) {
            continue;
         }
         for (let i = span[0]; i < span[1]; i++) {
            out[i] = source[i];
         }
         found = true;
      }
   }

   return found ? out.join('').replace(/`[^`\n]*`/g, (span) => { return ' '.repeat(span.length); }) : '';
}

/**
 * Lints a file's bytes under a different extension. Returns alerts, or null when vale
 * failed.
 *
 * The bytes go in on stdin, so nothing is copied and the reported line and column still
 * point at the original file.
 *
 * `text` replaces the file's own bytes, which is how the masked source in `stringShadow`
 * is linted under the line numbers of the file it came from.
 *
 * A caller may pass either path form: the CLI works in paths relative to the repo, the hook
 * gets an absolute path from the tool that wrote the file.
 */
function readAs(vale, file, ext, text) {
   const onDisk = isAbsolute(file) ? file : join(REPO_ROOT, file),
         result = runVale(vale, configForFile(file), [ `--ext=${ext}` ], text ?? readFileSync(onDisk, 'utf8'));

   return result === null ? null : Object.values(result).flat();
}

/**
 * Lints the masked sources in `shadows` (file to text). Returns a map of the same files to
 * their alerts, or null when vale failed.
 *
 * vale reads one document from stdin, so one run per file costs a process start each: 210ms
 * against 9ms per file when vale is handed a list of paths. The masks are written to a temp
 * directory and passed as paths instead, which is one run per config rather than per file.
 *
 * The temp path decides nothing. `--config` is passed for the source file, so a project
 * with its own .vale.ini still governs its own strings.
 */
function lintShadows(vale, shadows) {
   if (shadows.size === 0) {
      return new Map();
   }

   const dir = mkdtempSync(join(tmpdir(), 'prose-shadow-')),
         byConfig = new Map(),
         source = new Map(),
         found = new Map();

   try {
      let n = 0;

      for (const [ file, text ] of shadows) {
         const path = join(dir, `${n++}.txt`),
               config = configForFile(file);

         writeFileSync(path, text);
         source.set(path, file);
         byConfig.set(config, [ ...byConfig.get(config) ?? [], path ]);
      }

      for (const [ config, paths ] of byConfig) {
         for (let i = 0; i < paths.length; i += 200) {
            const batch = runVale(vale, config, paths.slice(i, i + 200));

            if (batch === null) {
               return null;
            }
            for (const [ path, alerts ] of Object.entries(batch)) {
               // `Vale.Repetition` reports a word typed twice in a row. The mask leaves
               // only spaces between two sentences, so the same word in two different test
               // names reads as a repeat. The word lists are what this pass is for.
               const words = alerts.filter((alert) => { return alert.Check !== 'Vale.Repetition'; }),
                     file = source.get(isAbsolute(path) ? path : join(dirname(config), path));

               if (file && words.length) {
                  found.set(file, [ ...found.get(file) ?? [], ...words ]);
               }
            }
         }
      }
   } finally {
      rmSync(dir, { recursive: true, force: true });
   }

   return found;
}

/**
 * Lints the given files. Returns a map of file to alerts, or null when vale failed.
 *
 * Two kinds of file take a `readAs` pass instead of a path. A Vue component mixes three
 * languages and vale reads one format per file: `vue = html` in .vale.ini reaches the
 * template's prose, and a second pass with `--ext=.ts` adds the comments in the script
 * and style blocks. `//`, `///`, `/* *``/` and `/*``* *``/` are the same in TypeScript and
 * SCSS, so one pass covers both. A READ_AS extension takes the pass instead of a path
 * pass, because reading it under its own extension gives the wrong answer rather than a
 * partial one.
 */
export function lintFiles(files) {
   const vale = valeBinary();

   if (!vale || !files.length) {
      return {};
   }

   const alerts = {},
         byConfig = new Map();

   // A batch has to share one config, because `--config` is per invocation.
   for (const file of files) {
      if (READ_AS.has(extname(file))) {
         continue;
      }
      const config = configForFile(file);

      byConfig.set(config, [ ...byConfig.get(config) ?? [], file ]);
   }

   for (const [ config, group ] of byConfig) {
      // vale takes many paths at once, but not an unbounded number.
      for (let i = 0; i < group.length; i += 200) {
         const batch = runVale(vale, config, group.slice(i, i + 200));

         if (batch === null) {
            return null;
         }
         Object.assign(alerts, batch);
      }
   }

   for (const file of files.filter((f) => { return READ_AS.has(extname(f)) || extname(f) === '.vue'; })) {
      const found = readAs(vale, file, READ_AS.get(extname(file)) ?? '.ts');

      if (found === null) {
         return null;
      }
      if (found.length) {
         alerts[file] = [ ...alerts[file] ?? [], ...found ];
      }
   }

   const shadows = new Map();

   for (const file of files.filter((f) => { return SOURCE_EXT.has(extname(f)); })) {
      const onDisk = isAbsolute(file) ? file : join(REPO_ROOT, file),
            shadow = stringShadow(readFileSync(onDisk, 'utf8'));

      if (shadow) {
         shadows.set(file, shadow);
      }
   }

   const fromStrings = lintShadows(vale, shadows);

   if (fromStrings === null) {
      return null;
   }
   for (const [ file, found ] of fromStrings) {
      alerts[file] = [ ...alerts[file] ?? [], ...found ];
   }
   return alerts;
}

/** Lints a string rather than a file. Returns alerts, or null when vale failed. */
export function lintText(text, ext = '.md') {
   const vale = valeBinary();

   if (!vale) {
      return [];
   }
   // A reply belongs to no file, so the project the agent is working in decides the rules.
   const result = runVale(vale, configFor(process.cwd()), [ `--ext=${ext}` ], text);

   return result === null ? null : Object.values(result).flat();
}

/**
 * Em dashes and semicolons in prose, as messages. Empty when there are none.
 *
 * vale skips fenced blocks and inline spans itself, so the word lists never see code. This
 * count is for characters inside a sentence rather than words, which vale has no rule
 * for, so the same two spans are removed here first.
 */
export function punctuationProblems(text) {
   const prose = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' '),
         emDashes = (prose.match(/—/g) ?? []).length,
         semicolons = (prose.match(/;/g) ?? []).length,
         problems = [];

   if (emDashes) {
      problems.push(`${emDashes} em dash(es). Write two sentences.`);
   }
   if (semicolons) {
      problems.push(`${semicolons} semicolon(s) in prose. Write two sentences.`);
   }
   return problems;
}

/**
 * References to the task tracker, as messages. Empty when there are none.
 *
 * orch attaches the merge request link on the Asana side. A commit message or merge
 * request description that points back at the task is a leak of the workflow into the code
 * history, so it has to be caught before the command runs.
 */
export function trackerProblems(text) {
   const prose = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');

   return /asana/i.test(prose)
      ? [ 'Names Asana. A commit message or merge request description must not reference the task tracker.' ]
      : [];
}

// A heredoc opener: everything on the line up to and including `<<TAG`, then the body,
// then the tag alone on its own line. The tag may be quoted, and `<<-` is allowed.
const HEREDOC = /^([^\n]*<<-?[ \t]*(["']?)([A-Za-z_][A-Za-z0-9_]*)\2[^\n]*)\n([\s\S]*?)\n[ \t]*\3[ \t]*(?=\n|$)/gm,
      // A `>` or `>>` redirect and its target, skipping `2>`, `>&2` and `&>`.
      REDIRECT = /(?:^|[^&\d])>{1,2}[ \t]*(?:"([^"]*)"|'([^']*)'|([^\s;|&]+))/,
      // Commands that take a message or description on stdin, which is prose.
      MESSAGE_COMMAND = /\b(git commit|glab|gh)\b/,
      // A call that writes a file, in the languages a heredoc feeds to an interpreter.
      WRITE_CALL = /\b(?:write_text|writeFileSync|writeFile)\s*\(|\bopen\s*\([^)]*,\s*['"][wa]/,
      // A quoted path in that script. The extension decides how the strings around it are
      // read, so a script touching several files of one kind still resolves to one.
      SCRIPT_PATH = /['"]([\w.$@/-]+\.[A-Za-z][A-Za-z0-9]{0,4})['"]/g,
      // A string literal in that script.
      SCRIPT_STRING = /"""([\s\S]*?)"""|'''([\s\S]*?)'''|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g,
      // Words it takes for a literal to be file content. Below this it is a path, a flag
      // or an identifier, and reading those reports a term inside a symbol name. Counting
      // words rather than characters is what reaches a short doc comment: a one-sentence
      // `/** ... */` runs under 40 characters, and a 40-character floor missed it.
      MIN_SCRIPT_WORDS = 3,
      // A message flag, at the end of the text read so far in the current command. The
      // quoted string after one is prose.
      //
      // The second alternative is the forge APIs: `gh api -f body='...'` and `glab api
      // --field body="..."` put a review comment on the command line under a field name
      // rather than a message flag, which is how a comment reaches a colleague unread.
      MESSAGE_FLAG = new RegExp('(?:^|\\s)(?:'
         + '(?:-[mdbt]|--(?:message|description|body|title|notes))\\s*=?'
         + '|(?:-f|-F|--field|--raw-field)\\s+(?:body|note|description|title|message)\\s*='
         + ')\\s*$'),
      // A flag whose value is a path holding the message: `git commit -F msg.txt`, `gh pr
      // create --body-file body.md`. The file is read from disk, because nothing else in
      // this hook ever sees it. A `-F body=...` is the forge API form above, not a path.
      MESSAGE_FILE = /(?:^|\s)(?:-F|--file|--body-file|--description-file|--notes-file|--message-file)[ \t=]+(?:"([^"]*)"|'([^']*)'|([^\s;|&]+))/g,
      // Commands whose message flags take prose. Looser than MESSAGE_COMMAND, because
      // `git -c commit.gpgsign=false commit -m` puts an option between the two words.
      // The flag itself is the evidence here, so the command name only has to rule out
      // an unrelated `-d` or `-m`, such as `curl -d` or `grep -m`.
      MESSAGE_ARG_COMMAND = /\b(?:git|glab|gh)\b/,
      // A `-d` and its aliases. The value is a request body rather than a message, so it
      // is read as JSON below instead of as prose, and a `-d` on any command counts. The
      // review skills post every draft comment as `curl -d '{"note": "..."}'`, which no
      // message flag and no heredoc ever reaches.
      DATA_FLAG = /(?:^|\s)(?:-d|--data(?:-raw|-binary|-ascii|-urlencode)?)[ \t]*=?[ \t]*$/,
      // JSON keys whose value is written for a person to read. `note` is a GitLab draft
      // note, `body` a GitHub review comment or a pull request description, and `comments`
      // holds one object per line comment in a GitHub pending review.
      PROSE_KEYS = new Set([ 'note', 'body', 'description', 'title', 'message' ]),
      // Shell characters that end one command and start the next.
      SEPARATORS = '\n;&|(){}',
      SHELL_EXTENSIONS = new Set([ '.sh', '.bash', '.zsh' ]),
      SHELL_SHEBANG = /^#!.*\b(?:ba|z|da)?sh\b/,
      // A shell script a command runs: `bash x.sh`, `source x.sh`, `. x.sh`, or a path in
      // the command position, such as `./x.sh`. `cat x.sh` reads a script without running
      // it, so a path after any other command does not count.
      SCRIPT_RUN = new RegExp('(?:(?:^|[;&|(])[ \\t]*(?:RUN)?|[ \\t]RUN)(?:"([^"]+)"|\'([^\']+)\'|([^\\s;|&()]+))'
         .replaceAll('RUN', '(?:(?:ba|z|da)?sh|source|\\.)[ \\t]+(?:-\\w+[ \\t]+)*'), 'gm'),
      ENV_VAR = /\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g;

/**
 * The prose fields in a parsed JSON request body, at any depth.
 *
 * A GitLab draft note puts one string under `note`. A GitHub pending review nests one
 * `body` per comment inside a `comments` array, so both an object and an array have to be
 * walked. A key outside `PROSE_KEYS` is data: a path, a line number or a sha.
 */
function proseFields(value) {
   if (Array.isArray(value)) {
      return value.flatMap(proseFields);
   }
   if (value === null || typeof value !== 'object') {
      return [];
   }

   return Object.entries(value).flatMap(([ key, field ]) => {
      if (PROSE_KEYS.has(key) && typeof field === 'string') {
         return [ { body: field, ext: '.md', prose: true, review: key === 'note' || key === 'body' } ];
      }
      return proseFields(field);
   });
}

/**
 * The prose fields in JSON text. Empty when the text is not valid JSON.
 *
 * A body that does not parse is a form encoding or a shell variable, and neither can be
 * read here.
 */
export function proseInJSON(text) {
   try {
      return proseFields(JSON.parse(text));
   } catch {
      return [];
   }
}

/**
 * The quoted string starting at `start`, and the index just past its closing quote.
 *
 * Inside double quotes the shell drops a backslash before `$`, a backtick, `"` or `\`,
 * and drops a backslashed newline whole. vale has to read the text git receives, not the
 * text the tool call spells, so those are undone here. A single-quoted string has no
 * escapes at all.
 */
function quoted(command, start) {
   const quote = command[start],
         escaped = '$`"\\\n';

   let text = '',
       i = start + 1;

   while (i < command.length) {
      const char = command[i];

      if (char === quote) {
         return { text, end: i + 1 };
      }
      if (quote === '"' && char === '\\' && escaped.includes(command[i + 1])) {
         text += command[i + 1] === '\n' ? '' : command[i + 1];
         i += 2;
         continue;
      }
      text += char;
      i++;
   }
   return { text, end: i };
}

/**
 * The message arguments in a shell command, in the same `{ body, ext, prose }` form as a heredoc body.
 *
 * `git commit -m "..."`, `glab mr create --description "..."` and `gh pr create --body
 * "..."` put prose on the command line, where the heredoc parser never sees it. That is
 * how a commit message reaches a repository unread.
 *
 * The scan runs outside the quotes, so a `-m` inside a message body is text rather than a
 * flag, and a `grep -m` chained after a commit is not a message.
 */
function messageArgs(command) {
   const found = [];

   let read = '',
       i = 0;

   while (i < command.length) {
      const char = command[i];

      if (char !== '"' && char !== '\'') {
         read = SEPARATORS.includes(char) ? '' : read + char;
         i++;
         continue;
      }

      const { text, end } = quoted(command, i);

      if (MESSAGE_FLAG.test(read) && MESSAGE_ARG_COMMAND.test(read)) {
         found.push({ body: text, ext: '.md', prose: true, review: /\bapi\b/.test(read) });
      } else if (DATA_FLAG.test(read)) {
         found.push(...proseInJSON(text));
      }
      // The argument is read, so the flag is spent. Standing in for it keeps the second
      // quoted word in `-m "subject" "elsewhere"` from counting as a message too.
      read += ' arg';
      i = end;
   }
   return found;
}

/**
 * The prose and the comments in a shell command, with the vale format each should be read
 * as. Heredoc bodies, message arguments and the contents of a message file all come back.
 *
 * Merge request descriptions and commit messages reach a forge two ways. As a heredoc: written
 * to a `.md` or `.txt` file, or piped straight into `git commit`, `glab` or `gh`. Or as a
 * quoted argument to `-m`, `--description` or `--body`. Both are prose.
 *
 * A heredoc redirected to a file is read under that file's extension, so vale reads a
 * source file's comments and reports nothing for a format the skip section in .vale.ini
 * names. One feeding an interpreter is left out: the body is code, and a semicolon in it
 * is not punctuation.
 */
function messageFiles(command) {
   if (!MESSAGE_ARG_COMMAND.test(command)) {
      return [];
   }

   const found = [];

   for (const [ , doubled, singled, bare ] of command.matchAll(MESSAGE_FILE)) {
      const target = doubled ?? singled ?? bare;

      // `-F body=...` is a field, not a file. A path holding a shell variable cannot be
      // expanded here, and `existsSync` reports it missing, so both are left alone.
      if (!target || target.includes('=') || !existsSync(target) || !isChecked(target)) {
         continue;
      }

      const ext = extname(target);

      found.push({ body: readFileSync(target, 'utf8'), ext: PUNCTUATED.has(ext) ? '.md' : ext, prose: PUNCTUATED.has(ext) });
   }

   return found;
}

/**
 * The file text inside a heredoc that feeds an interpreter, read as the file it writes.
 *
 * `python3 - <<'PY'` has no redirect and no message command, so the two rules above leave
 * it alone, and a script is the right thing to leave alone. A script that writes a file
 * is not: the text it writes is the same prose a Write or an Edit would have had checked,
 * and this is the one route to a commit that reaches no event at all. It is also the
 * common one, at 513 commands in four days of transcripts.
 *
 * The script's own statements are dropped and its long string literals kept, because the
 * file's text is in those. A literal under `MIN_SCRIPT_WORDS` words is a path, a flag or
 * an identifier, so those are dropped. Both sides of a `replace` pair are read, which reports the
 * old text as well as the new: the old text is in the file today, so a term in it is a
 * real hit rather than a false one.
 *
 * Returns nothing when no path in the script is a file vale reads, so a script writing
 * JSON or a lockfile stays out.
 */
function scriptWrites(body) {
   if (!WRITE_CALL.test(body)) {
      return [];
   }
   const counts = new Map();

   for (const [ , path ] of body.matchAll(SCRIPT_PATH)) {
      const ext = extname(path);

      // `isSkipped` covers the files that name the banned words rather than use them: the
      // word lists, the fixtures and the test that asserts which terms they trip. Writing
      // one of those through a script has to stay as exempt as editing it directly.
      if (isChecked(path) && !isSkipped(path)) {
         counts.set(ext, (counts.get(ext) ?? 0) + 1);
      }
   }
   if (!counts.size) {
      return [];
   }
   const [ ext ] = [ ...counts ].sort((a, b) => { return b[1] - a[1]; })[0],
         text = [ ...body.matchAll(SCRIPT_STRING) ]
            .map((m) => { return m[1] ?? m[2] ?? m[3] ?? m[4] ?? ''; })
            .filter((s) => { return s.trim().split(/\s+/).length >= MIN_SCRIPT_WORDS; })
            .join('\n\n');

   return text ? [ { body: text, ext: PUNCTUATED.has(ext) ? '.md' : ext, prose: PUNCTUATED.has(ext) } ] : [];
}

/**
 * Whether a file is a shell script, by its extension or, for a file with none, its
 * shebang.
 *
 * A shell script is a command saved for later. Linting it as code reads only its comments,
 * so the heredocs and `-m` messages in it went unread, and writing the command to a script
 * and running that was a way around the Bash check.
 */
export function isShellScript(file, text) {
   const ext = extname(file).toLowerCase();

   return SHELL_EXTENSIONS.has(ext) || (ext === '' && SHELL_SHEBANG.test(text));
}

/**
 * The prose in each shell script the command runs, read from disk.
 *
 * This is the run-time half of `isShellScript`: a script written by `cp`, by an
 * interpreter or before the hook existed never went through a Write check. `$VAR` and `${VAR}`
 * expand from the hook's environment. A path that still does not resolve is left alone,
 * the same as in `messageFiles`.
 */
function scriptRuns(command, seen) {
   const found = [];

   for (const match of command.matchAll(SCRIPT_RUN)) {
      const target = (match[1] ?? match[2] ?? match[3] ?? '').replace(ENV_VAR, (whole, name) => {
         return process.env[name] ?? whole;
      });

      if (!target || seen.has(target) || !existsSync(target) || !statSync(target).isFile()) {
         continue;
      }
      seen.add(target);

      const text = readFileSync(target, 'utf8');

      if (isShellScript(target, text)) {
         found.push(...proseIn(text, seen));
      }
   }
   return found;
}

/**
 * `seen` is the set of scripts already read, so a script that runs itself is read once.
 */
export function proseIn(command, seen = new Set()) {
   const found = [];

   for (const [ , opener, , , body ] of command.matchAll(HEREDOC)) {
      const redirect = REDIRECT.exec(opener),
            target = redirect ? (redirect[1] ?? redirect[2] ?? redirect[3]) : null,
            ext = target === null ? null : extname(target);

      if (ext === null ? MESSAGE_COMMAND.test(opener) : PUNCTUATED.has(ext)) {
         found.push({ body, ext: '.md', prose: true });
      } else if (ext !== null && isShellScript(target, body)) {
         // A heredoc that writes a script is checked as the commands in it.
         found.push({ body, ext, prose: false }, ...proseIn(body, seen));
      } else if (ext !== null && isChecked(target)) {
         found.push({ body, ext, prose: false });
      } else if (ext === null) {
         found.push(...scriptWrites(body));
      }
   }
   return [ ...found, ...messageArgs(command), ...messageFiles(command), ...scriptRuns(command, seen) ];
}
