const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const vm = require('node:vm');

// An in-memory file system for the profile directory the app writes to.
function memoryFs(files = new Map()) {
  return {
    files,
    existsSync: () => true,
    readFileSync(file) {
      if (!files.has(file)) {
        throw Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' });
      }
      return files.get(file).data;
    },
    writeFileSync(file, data, options) {
      files.set(file, { data, mode: options?.mode });
    },
  };
}

test('packaged backend launch uses loopback and per-user storage', async () => {
  const paths = { userData: '/profile/SuperMind', logs: '/profile/App Logs' };
  const stop = new Error('intercepted backend launch');
  let launch;
  const modules = {
    electron: {
      app: { getPath: name => paths[name], whenReady: () => new Promise(() => {}), on() {}, commandLine: { appendSwitch() {} } },
    },
    child_process: { spawn(binary, args, options) { launch = { args, options }; throw stop; } },
    fs: memoryFs(),
    path: path.posix,
    http: {},
  };
  const context = vm.createContext({
    require: name => modules[name],
    process: { env: { HOST: '0.0.0.0', ALLOWED_HOSTS: '' }, resourcesPath: '/read-only/resources', platform: 'linux' },
    crypto,
  });
  vm.runInContext(readFileSync(path.join(__dirname, '../main.js'), 'utf8'), context);
  await assert.rejects(vm.runInContext('startServer()', context), err => err === stop);
  assert.deepEqual({ host: launch.options.env.HOST, args: Array.from(launch.args) }, {
    host: '127.0.0.1', args: ['--log-dir', paths.logs],
  });
  assert.equal(launch.options.env.SQLITE_PATH, '/profile/SuperMind/data/supermind.db');
  // The backend answers only to its loopback names, so a DNS-rebinding page
  // cannot use it, and it proves with a per-launch token that it holds the port.
  assert.equal(launch.options.env.ALLOWED_HOSTS, '127.0.0.1,localhost');
  assert.match(launch.options.env.STARTUP_READY_TOKEN, /^[0-9a-f-]{36}$/);
  // Only the app knows the per-launch setup token, so no other local process
  // or page can create the first administrator.
  assert.match(launch.options.env.SETUP_TOKEN, /^[0-9a-f-]{36}$/);
  assert.notEqual(launch.options.env.SETUP_TOKEN, launch.options.env.STARTUP_READY_TOKEN);
});

// The backend prints the ready token once it holds the port.
function listeningBackend(child, env) {
  child.stdout.emit('data', Buffer.from(`startup log\n${env.STARTUP_READY_TOKEN}\n`));
}

// Starts the packaged app with a backend whose status reports serverAddress,
// and records what the app does with Electron. runBackend plays the spawned
// backend process.
async function startPackagedApp(serverAddress, runBackend = listeningBackend, status = {}, launch = {}) {
  const started = {
    requests: [], loaded: [], windows: [], opened: [], dialogs: [], switches: [], appListeners: {}, permissions: {},
  };
  let ready;
  const http = {
    get(options, respond) {
      started.requests.push(`${options.hostname}:${options.port}${options.path || ''}`);
      const response = new EventEmitter();
      response.statusCode = 200;
      response.setEncoding = () => {};
      process.nextTick(() => {
        respond(response);
        response.emit('data', JSON.stringify({ success: true, data: { server_address: serverAddress, ...status } }));
        response.emit('end');
      });
      return { on() {}, destroy() {} };
    },
  };
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
  const allWindows = [];
  class BrowserWindow {
    static getAllWindows() { return allWindows.filter(win => !win.destroyed); }
    constructor(options) { this.webContents = {}; this.destroyed = false; allWindows.push(this); started.windows.push(options); started.window ??= this; }
    loadURL(url) { started.loaded.push(url); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
    close() {}
    on() {}
  }
  const modules = {
    electron: {
      app: {
        getPath: () => '/profile',
        whenReady: () => ({ then: (callback) => { ready = callback; } }),
        on(name, listener) { started.appListeners[name] = listener; },
        exit() { started.exited = true; },
        commandLine: { appendSwitch(name, value) { started.switches.push(`${name}=${value}`); } },
      },
      BrowserWindow,
      Tray: class { setToolTip() {} setContextMenu() {} on() {} },
      Menu: { buildFromTemplate: () => ({}) },
      dialog: { showMessageBox: (message) => { started.dialogs.push(message.title); return new Promise(() => {}); } },
      session: {
        defaultSession: {
          setPermissionRequestHandler(handler) { started.permissions.request = handler; },
          setPermissionCheckHandler(handler) { started.permissions.check = handler; },
        },
      },
      shell: { openExternal(url) { started.opened.push(url); } },
    },
    child_process: {
      spawn: (binary, args, options) => {
        started.env = options.env;
        process.nextTick(() => runBackend(child, options.env, started));
        return child;
      },
    },
    fs: launch.fs ?? memoryFs(),
    path: path.posix,
    http,
  };
  const context = vm.createContext({
    require: name => modules[name],
    process: { env: { ...launch.env }, resourcesPath: '/resources', platform: 'linux' },
    __dirname: '/app',
    URL,
    crypto,
    setTimeout,
    clearTimeout,
  });
  vm.runInContext(readFileSync(path.join(__dirname, '../main.js'), 'utf8'), context);
  await ready();
  started.backend = child;
  started.app = modules.electron.app;
  started.BrowserWindow = BrowserWindow;
  return started;
}

// OAuth providers return to the server address setting, and the sign-in
// binding and session cookies are host-only, so the window opens on that host
// name when it is a loopback name of the backend's own port. The readiness
// check keeps polling 127.0.0.1.
test('packaged window opens on the loopback host name of the server address', async (t) => {
  for (const [serverAddress, expected] of [
    ['http://localhost:3000', 'http://localhost:3000'],
    ['http://LOCALHOST:3000/', 'http://localhost:3000'],
    ['http://127.0.0.1:3000', 'http://127.0.0.1:3000'],
    ['http://localhost:8080', 'http://127.0.0.1:3000'],
    ['http://localhost', 'http://127.0.0.1:3000'],
    ['https://localhost:3000', 'http://127.0.0.1:3000'],
    ['http://[::1]:3000', 'http://127.0.0.1:3000'],
    ['https://gateway.example', 'http://127.0.0.1:3000'],
    ['', 'http://127.0.0.1:3000'],
  ]) {
    await t.test(serverAddress || 'empty', async () => {
      const { loaded, requests } = await startPackagedApp(serverAddress);
      assert.deepEqual(loaded, [expected]);
      assert.deepEqual(requests, ['127.0.0.1:3000/api/status']);
    });
  }
});

// The window opens the setup page with the token the app gave the backend
// while no administrator exists, and the home page once setup is done.
test('packaged window opens the setup link only while setup is open', async () => {
  const pending = await startPackagedApp('http://localhost:3000', listeningBackend, { setup: false });
  assert.deepEqual(Array.from(pending.loaded), [
    `http://localhost:3000/setup?setup_token=${pending.env.SETUP_TOKEN}`,
  ]);

  const done = await startPackagedApp('http://localhost:3000', listeningBackend, { setup: true });
  assert.deepEqual(Array.from(done.loaded), ['http://localhost:3000']);
});

// Another process can hold 127.0.0.1:3000 before the app starts; it answers
// every request, as the fake HTTP client here does. The window must not open
// on it: the app waits for its own backend's ready token, and a backend that
// exits first, here unable to bind, ends in the startup failure dialog. A
// localhost window resolves only to 127.0.0.1, which the backend holds, not
// to ::1, which any process can listen on.
test('packaged window opens only once the spawned backend holds the port', async () => {
  const squatted = await startPackagedApp('http://localhost:3000', (child) => {
    child.stderr.emit('data', Buffer.from('failed to start HTTP server: listen tcp 127.0.0.1:3000: bind: address already in use'));
    child.emit('close', 1);
  });
  assert.deepEqual(
    { windows: squatted.windows.length, loaded: Array.from(squatted.loaded), requests: Array.from(squatted.requests), dialogs: Array.from(squatted.dialogs) },
    { windows: 0, loaded: [], requests: [], dialogs: ['Port 3000 is in use'] },
  );

  // macOS emits 'activate' when the dock icon is clicked during the startup
  // wait; no window may open before the backend proves it holds the port.
  const activated = await startPackagedApp('http://localhost:3000', (child, env, app) => {
    app.appListeners.activate();
    child.stderr.emit('data', Buffer.from('failed to start HTTP server: listen tcp 127.0.0.1:3000: bind: address already in use'));
    child.emit('close', 1);
  });
  assert.deepEqual(
    { windows: activated.windows.length, loaded: Array.from(activated.loaded), dialogs: Array.from(activated.dialogs), permissionHandlers: Boolean(activated.permissions.request && activated.permissions.check) },
    { windows: 0, loaded: [], dialogs: ['Port 3000 is in use'], permissionHandlers: true },
  );

  // A token printed by anything else, or a partial one, is not the backend's.
  const impostor = await startPackagedApp('http://localhost:3000', (child, env) => {
    child.stdout.emit('data', Buffer.from(`${env.STARTUP_READY_TOKEN.slice(0, 20)}\n00000000-0000-4000-8000-000000000000\n`));
    child.emit('close', 1);
  });
  assert.deepEqual({ windows: impostor.windows.length, dialogs: Array.from(impostor.dialogs) }, { windows: 0, dialogs: ['Startup failed'] });

  // The token may arrive split across output chunks.
  const split = await startPackagedApp('http://localhost:3000', (child, env) => {
    child.stdout.emit('data', Buffer.from(`log line\n${env.STARTUP_READY_TOKEN.slice(0, 7)}`));
    child.stdout.emit('data', Buffer.from(`${env.STARTUP_READY_TOKEN.slice(7)}\n`));
  });
  assert.deepEqual(Array.from(split.loaded), ['http://localhost:3000']);
  assert.deepEqual(Array.from(split.switches), ['host-resolver-rules=MAP localhost 127.0.0.1']);

  // The backend's startup banner follows the token at once, often in the
  // same output chunk, and is much longer than the token.
  const bannered = await startPackagedApp('http://localhost:3000', (child, env) => {
    child.stdout.emit('data', Buffer.from(
      `${env.STARTUP_READY_TOKEN}\n\n`
      + '  \x1b[33mWarning: Refresh cookie is not secure and refresh/logout Origin validation is disabled. Please set SESSION_COOKIE_SECURE=true in production.\x1b[0m\n\n\n'
      + '  \x1b[32mSuperMind\x1b[0m  ready in 601 ms\n\n'
      + '  ➜  \x1b[1mLocal:  \x1b[0m http://127.0.0.1:3000/\n\n',
    ));
  });
  assert.deepEqual({ loaded: Array.from(bannered.loaded), dialogs: Array.from(bannered.dialogs) }, { loaded: ['http://localhost:3000'], dialogs: [] });
});

// Once the backend has stopped, another process may take the port the window
// loads from. An exit the user did not ask for, even a clean one or by a signal
// such as an out-of-memory kill, destroys the window rather than hiding it to
// the tray, where Show would bring it back, and reports the crash. A popup the
// console opened on a gateway page loads from the same port and goes too.
test('packaged window goes when the backend stops outside a quit', async (t) => {
  for (const code of [1, 0, null]) {
    await t.test(`exit code ${code}`, async () => {
      const started = await startPackagedApp('http://localhost:3000');
      const popup = new started.BrowserWindow({});
      started.backend.emit('close', code);
      assert.deepEqual(
        { destroyed: started.window.isDestroyed(), popupDestroyed: popup.isDestroyed(), dialogs: Array.from(started.dialogs) },
        { destroyed: true, popupDestroyed: true, dialogs: ['Server crash'] },
      );
    });
  }

  // Quitting stops the backend on purpose: the window goes without a dialog.
  const quitting = await startPackagedApp('http://localhost:3000');
  quitting.backend.kill = () => {};
  quitting.appListeners['before-quit']({ preventDefault() {} });
  quitting.backend.emit('close', null);
  assert.deepEqual(
    { quitting: quitting.app.isQuitting, destroyed: quitting.window.isDestroyed(), dialogs: Array.from(quitting.dialogs), exited: quitting.exited },
    { quitting: true, destroyed: true, dialogs: [], exited: true },
  );
});

// The preload runs on every page of the window, including the OAuth
// provider's sign-in pages. Only the gateway's own origins get the bridge and
// the local data path.
test('preload offers the bridge only to gateway pages', async () => {
  const started = await startPackagedApp('http://localhost:3000');
  const { additionalArguments } = started.windows[0].webPreferences;
  const bridge = (origin, argv) => {
    const exposed = {};
    const context = vm.createContext({
      require: () => ({ contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } } }),
      process: { argv: ['/app/SuperMind', ...argv], env: { ELECTRON_DATA_DIR: '/profile/data' }, versions: { electron: '42.0.0' }, platform: 'linux' },
      window: { location: { origin } },
    });
    vm.runInContext(readFileSync(path.join(__dirname, '../preload.js'), 'utf8'), context);
    return exposed.electron?.dataDir ?? null;
  };
  assert.deepEqual(Array.from(additionalArguments), ['--app-origins=http://localhost:3000']);
  assert.deepEqual({
    app: bridge('http://localhost:3000', additionalArguments),
    provider: bridge('https://oauth.telegram.org', additionalArguments),
    otherLoopbackName: bridge('http://127.0.0.1:3000', additionalArguments),
    opaque: bridge('null', additionalArguments),
    noArgument: bridge('http://localhost:3000', []),
  }, { app: '/profile/data', provider: null, otherLoopbackName: null, opaque: null, noArgument: null });
});

// Links and redirects to other sites must not turn an app window, which has no
// address bar and runs the preload, into that site. Only gateway pages and the
// OAuth sign-in that returns to the window stay inside; other web pages open in
// the system browser and other schemes are refused.
test('app windows keep to gateway pages and the OAuth sign-in', async () => {
  const started = await startPackagedApp('http://localhost:3000');
  const window = started.windows[0].webPreferences;
  assert.deepEqual(
    { contextIsolation: window.contextIsolation, nodeIntegration: window.nodeIntegration, sandbox: window.sandbox },
    { contextIsolation: true, nodeIntegration: false, sandbox: true },
  );

  const oauth = 'https://oauth.telegram.org/auth?client_id=1&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Foauth%2Ftelegram&state=s';
  const foreignOAuth = 'https://evil.example/auth?redirect_uri=https%3A%2F%2Fevil.example%2Fcb&state=s';
  const listeners = {};
  let openWindow;
  let shownURL = 'http://localhost:3000/console/playground';
  started.appListeners['web-contents-created']({}, {
    getURL: () => shownURL,
    on(name, listener) { listeners[name] = listener; },
    setWindowOpenHandler(handler) { openWindow = handler; },
  });
  const navigate = (name, url, isMainFrame = true) => {
    let stays = true;
    listeners[name]({ url, isMainFrame, preventDefault() { stays = false; } });
    return stays;
  };

  const opens = {};
  for (const url of ['https://evil.example/login', 'about:blank', 'http://localhost:3000/console/settings',
    'http://127.0.0.1:3000/', 'file:///etc/passwd', 'javascript:alert(1)', 'ccswitch://v1/import?resource=provider']) {
    opens[url] = openWindow({ url }).action;
  }
  assert.deepEqual({ ...opens }, {
    'https://evil.example/login': 'deny',
    'about:blank': 'allow',
    'http://localhost:3000/console/settings': 'allow',
    'http://127.0.0.1:3000/': 'deny',
    'file:///etc/passwd': 'deny',
    'javascript:alert(1)': 'deny',
    'ccswitch://v1/import?resource=provider': 'deny',
  });

  const fromConsole = {};
  for (const url of ['http://localhost:3000/console/topup', 'https://checkout.example/pay', 'data:text/html,x', oauth, foreignOAuth]) {
    fromConsole[url] = navigate('will-navigate', url);
  }
  assert.deepEqual({ ...fromConsole }, {
    'http://localhost:3000/console/topup': true,
    'https://checkout.example/pay': false,
    'data:text/html,x': false,
    [oauth]: true,
    [foreignOAuth]: false,
  });

  // The OAuth navigation's own redirects and the provider's sign-in pages stay;
  // the provider's links elsewhere leave the app.
  navigate('will-navigate', oauth);
  assert.equal(navigate('will-redirect', 'https://oauth.telegram.org/login?step=1'), true);
  assert.equal(navigate('will-redirect', 'https://evil.example/'), false);
  shownURL = 'https://oauth.telegram.org/login?step=1';
  assert.equal(navigate('will-navigate', 'https://oauth.telegram.org/confirm'), true);
  assert.equal(navigate('will-navigate', 'https://telegram.org/privacy'), false);
  assert.equal(navigate('will-redirect', 'http://localhost:3000/oauth/telegram?code=c&state=s'), true);

  assert.deepEqual(Array.from(started.opened), [
    'https://evil.example/login', 'http://127.0.0.1:3000/', 'ccswitch://v1/import?resource=provider',
    'https://checkout.example/pay', foreignOAuth, 'https://evil.example/', 'https://telegram.org/privacy',
  ]);

  // Gateway pages get the permissions the console uses; nothing else does.
  const request = (url, permission, details = {}) => {
    let granted;
    started.permissions.request({}, permission, (allowed) => { granted = allowed; }, { requestingUrl: url, ...details });
    return granted;
  };
  const app = 'http://localhost:3000/console';
  assert.deepEqual({
    clipboardWrite: request(app, 'clipboard-sanitized-write'),
    clipboardRead: request(app, 'clipboard-read'),
    fullscreen: request(app, 'fullscreen'),
    microphone: request(app, 'media', { mediaTypes: ['audio'] }),
    camera: request(app, 'media', { mediaTypes: ['audio', 'video'] }),
    screen: request(app, 'display-capture'),
    notifications: request(app, 'notifications'),
    geolocation: request(app, 'geolocation'),
    usb: request(app, 'usb'),
    mailClient: request(app, 'openExternal', { externalURL: 'mailto:support@example.com' }),
    ccSwitch: request(app, 'openExternal', { externalURL: 'ccswitch://v1/import?resource=provider' }),
    otherScheme: request(app, 'openExternal', { externalURL: 'ms-msdt:/id PCWDiagnostic' }),
    fileScheme: request(app, 'openExternal', { externalURL: 'file:///etc/passwd' }),
    providerClipboard: request('https://oauth.telegram.org/auth', 'clipboard-read'),
    foreignClipboard: request('https://evil.example/', 'clipboard-sanitized-write'),
    foreignMailClient: request('https://evil.example/', 'openExternal', { externalURL: 'mailto:x@example.com' }),
  }, {
    clipboardWrite: true,
    clipboardRead: true,
    fullscreen: true,
    microphone: true,
    camera: false,
    screen: false,
    notifications: false,
    geolocation: false,
    usb: false,
    mailClient: true,
    ccSwitch: true,
    otherScheme: false,
    fileScheme: false,
    providerClipboard: false,
    foreignClipboard: false,
    foreignMailClient: false,
  });
  assert.deepEqual({
    clipboardWrite: started.permissions.check({}, 'clipboard-sanitized-write', 'http://localhost:3000', {}),
    microphone: started.permissions.check({}, 'media', 'http://localhost:3000', { mediaType: 'audio' }),
    camera: started.permissions.check({}, 'media', 'http://localhost:3000', { mediaType: 'video' }),
    geolocation: started.permissions.check({}, 'geolocation', 'http://localhost:3000', {}),
    providerClipboard: started.permissions.check({}, 'clipboard-read', 'https://oauth.telegram.org', {}),
    foreignClipboard: started.permissions.check({}, 'clipboard-sanitized-write', 'https://evil.example', {}),
  }, {
    clipboardWrite: true,
    microphone: true,
    camera: false,
    geolocation: false,
    providerClipboard: false,
    foreignClipboard: false,
  });
});

test('server address read failures keep the 127.0.0.1 window', async () => {
  const modules = {
    electron: { app: { whenReady: () => new Promise(() => {}), on() {}, commandLine: { appendSwitch() {} } } },
    child_process: {},
    path: path.posix,
    fs: {},
    http: require('node:http'),
  };
  const context = vm.createContext({ require: name => modules[name], process: { env: {} }, URL });
  vm.runInContext(readFileSync(path.join(__dirname, '../main.js'), 'utf8'), context);
  const server = require('node:http').createServer((request, response) => {
    response.end(request.url === '/api/status' ? 'not json' : '');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  let malformed;
  try {
    malformed = await vm.runInContext(`readServerStatus(${port})`, context);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  const unreachable = await vm.runInContext(`readServerStatus(${port})`, context);
  const unknown = { serverAddress: '', setupPending: false };
  assert.deepEqual(JSON.parse(JSON.stringify([malformed, unreachable])), [unknown, unknown]);
  assert.equal(vm.runInContext(`windowURL('${malformed.serverAddress}', 3000, 3000)`, context), 'http://127.0.0.1:3000');
});

// Without its own SESSION_SECRET the backend would pick a new one on every launch and sign the
// user out; the app keeps one per profile, readable by the user only.
test('packaged backend keeps one session secret per profile across launches', async () => {
  const profile = memoryFs();
  const first = await startPackagedApp('', listeningBackend, {}, { fs: profile });
  const second = await startPackagedApp('', listeningBackend, {}, { fs: profile });

  assert.match(first.env.SESSION_SECRET, /^[0-9a-f]{64}$/);
  assert.equal(second.env.SESSION_SECRET, first.env.SESSION_SECRET);
  const saved = profile.files.get('/profile/data/session-secret');
  assert.equal(saved.mode, 0o600);
  assert.equal(saved.data.trim(), first.env.SESSION_SECRET);

  const other = await startPackagedApp('', listeningBackend, {}, { fs: memoryFs() });
  assert.notEqual(other.env.SESSION_SECRET, first.env.SESSION_SECRET);
});

test('packaged backend uses the SESSION_SECRET the user set', async () => {
  const profile = memoryFs();
  const started = await startPackagedApp('', listeningBackend, {}, { fs: profile, env: { SESSION_SECRET: 'set-by-user' } });

  assert.equal(started.env.SESSION_SECRET, 'set-by-user');
  assert.equal(profile.files.size, 0);
});
