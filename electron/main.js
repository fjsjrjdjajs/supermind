const { app, BrowserWindow, dialog, Tray, Menu, session, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');

let mainWindow;
let mainWindowURL;
// The packaged backend requires this per-launch token to create the first
// administrator; the window opens the setup page with it while setup is open.
let setupToken;
let setupPending = false;
let serverProcess;
let tray = null;
let serverErrorLogs = [];
const PORT = 3000;
const DEV_FRONTEND_PORT = 5173; // Rsbuild dev server port

// The backend listens on 127.0.0.1 only. Chromium would otherwise also try ::1
// for a localhost window, where any local process can listen on the same port.
if (process.env.NODE_ENV !== 'development') {
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP localhost 127.0.0.1');
}

// Save the log to a file and open it.
function saveAndOpenErrorLog() {
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const logFileName = `supermind-crash-${timestamp}.log`;
    const logDir = app.getPath('logs');
    const logFilePath = path.join(logDir, logFileName);
    
    // Make sure the log directory exists.
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }
    
    // Write the crash log.
    const logContent = `SuperMind crash log
Generated at: ${new Date().toLocaleString('en-US')}
Platform: ${process.platform}
Architecture: ${process.arch}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Full error log:

${serverErrorLogs.join('\n')}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Log file location: ${logFilePath}
`;
    
    fs.writeFileSync(logFilePath, logContent, 'utf8');
    
    // Open the log file.
    shell.openPath(logFilePath).then((error) => {
      if (error) {
        console.error('Failed to open log file:', error);
        // If the file cannot be opened, show its location instead.
        shell.showItemInFolder(logFilePath);
      }
    });
    
    return logFilePath;
  } catch (err) {
    console.error('Failed to save error log:', err);
    return null;
  }
}

// Identify common errors in the logs and suggest possible solutions.
function analyzeError(errorLogs) {
  const allLogs = errorLogs.join('\n');
  
  // Check for a port conflict.
  if (allLogs.includes('failed to start HTTP server') || 
      allLogs.includes('bind: address already in use') ||
      allLogs.includes('listen tcp') && allLogs.includes('bind: address already in use')) {
    return {
      type: 'Port in use',
      title: `Port ${PORT} is in use`,
      message: 'The server could not start because another program is using the port.',
      solution: `Possible solutions:\n\n1. Close the other program using port ${PORT}.\n2. Check whether another instance of SuperMind is already running.\n3. To find the process using the port, run:\n   Mac/Linux: lsof -i :${PORT}\n   Windows: netstat -ano | findstr :${PORT}\n4. Restart your computer to free the port.`
    };
  }
  
  // Check for database access errors.
  if (allLogs.includes('database is locked') || 
      allLogs.includes('unable to open database')) {
    return {
      type: 'Data file in use',
      title: 'Cannot access the data file',
      message: 'Another program may be using the application’s data file.',
      solution: 'Possible solutions:\n\n1. Check whether another SuperMind window is already open.\n   - Look for another SuperMind icon in the taskbar or Dock.\n   - Check the system tray (Windows) or menu bar (Mac) for the SuperMind icon.\n\n2. If you just quit the app, wait 10 seconds and try again.\n\n3. Restart your computer to release the file.\n\n4. If the problem persists, quit all SuperMind instances, leave the database and its .db-shm and .db-wal files in place, and restart the app.'
    };
  }
  
  // Check for permission errors.
  if (allLogs.includes('permission denied') || 
      allLogs.includes('access denied')) {
    return {
      type: 'Permission error',
      title: 'Insufficient permissions',
      message: 'The app does not have permission to perform this operation.',
      solution: 'Possible solutions:\n\n1. Check that your account can read and write to the data directory.\n2. Check that your account has permission to run the executable.\n3. On a Mac, check the Privacy & Security settings.\n4. If you need additional permissions, ask your system administrator.'
    };
  }
  
  // Check for network errors.
  if (allLogs.includes('network is unreachable') || 
      allLogs.includes('no such host') ||
      allLogs.includes('connection refused')) {
    return {
      type: 'Network error',
      title: 'Network connection failed',
      message: 'The app could not establish a network connection.',
      solution: 'Possible solutions:\n\n1. Check your network connection.\n2. Check your firewall settings.\n3. Check your proxy configuration.\n4. Verify the address of the server you are trying to reach.'
    };
  }
  
  // Check for configuration file errors.
  if (allLogs.includes('invalid configuration') || 
      allLogs.includes('failed to parse config') ||
      allLogs.includes('yaml') || allLogs.includes('json') && allLogs.includes('parse')) {
    return {
      type: 'Configuration error',
      title: 'Configuration file error',
      message: 'The configuration file is incorrectly formatted or contains invalid settings.',
      solution: 'Possible solutions:\n\n1. Check the configuration file format.\n2. Restore the default settings.\n3. Move the configuration file aside so the app can generate a new one.\n4. Consult the documentation for the correct file format.'
    };
  }
  
  // Check for insufficient memory.
  if (allLogs.includes('out of memory') || 
      allLogs.includes('cannot allocate memory')) {
    return {
      type: 'Out of memory',
      title: 'Not enough system memory',
      message: 'The app ran out of memory.',
      solution: 'Possible solutions:\n\n1. Close other programs that are using memory.\n2. Increase the memory available to the system.\n3. Restart your computer to free up memory.\n4. Check for a memory leak.'
    };
  }
  
  // Check for missing files.
  if (allLogs.includes('no such file or directory') || 
      allLogs.includes('cannot find the file')) {
    return {
      type: 'Missing file',
      title: 'Required file not found',
      message: 'A file required to run the app is missing.',
      solution: 'Possible solutions:\n\n1. Reinstall the app.\n2. Check that the installation directory is complete.\n3. Make sure all dependency files are present.\n4. Verify the file path.'
    };
  }
  
  return null;
}

function getBinaryPath() {
  const isDev = process.env.NODE_ENV === 'development';
  const platform = process.platform;

  if (isDev) {
    const binaryName = platform === 'win32' ? 'supermind.exe' : 'supermind';
    return path.join(__dirname, '..', binaryName);
  }

  let binaryName;
  switch (platform) {
    case 'win32':
      binaryName = 'supermind.exe';
      break;
    case 'darwin':
      binaryName = 'supermind';
      break;
    case 'linux':
      binaryName = 'supermind';
      break;
    default:
      binaryName = 'supermind';
  }

  return path.join(process.resourcesPath, 'bin', binaryName);
}

// Check if a server is available with retry logic
function checkServerAvailability(port, maxRetries = 30, retryDelay = 1000) {
  return new Promise((resolve, reject) => {
    let currentAttempt = 0;
    
    const tryConnect = () => {
      currentAttempt++;
      
      if (currentAttempt % 5 === 1 && currentAttempt > 1) {
        console.log(`Attempting to connect to port ${port}... (attempt ${currentAttempt}/${maxRetries})`);
      }
      
      const req = http.get({
        hostname: '127.0.0.1', // Use IPv4 explicitly instead of 'localhost' to avoid IPv6 issues
        port: port,
        timeout: 10000
      }, (res) => {
        // Server responded, connection successful
        req.destroy();
        console.log(`✓ Successfully connected to port ${port} (status: ${res.statusCode})`);
        resolve();
      });

      req.on('error', (err) => {
        if (currentAttempt >= maxRetries) {
          reject(new Error(`Failed to connect to port ${port} after ${maxRetries} attempts: ${err.message}`));
        } else {
          setTimeout(tryConnect, retryDelay);
        }
      });

      req.on('timeout', () => {
        req.destroy();
        if (currentAttempt >= maxRetries) {
          reject(new Error(`Connection timeout on port ${port} after ${maxRetries} attempts`));
        } else {
          setTimeout(tryConnect, retryDelay);
        }
      });
    };
    
    tryConnect();
  });
}

// The window must use the host name of the server address setting: OAuth
// providers return there, and the sign-in binding and session cookies are
// host-only. Chromium resolves localhost itself and falls back from ::1 to the
// 127.0.0.1 listener, so the two loopback names the backend answers on are
// accepted when the setting names the backend's own port; anything else keeps
// 127.0.0.1, and the backend then refuses OAuth with the address to open.
function windowURL(serverAddress, backendPort, loadPort) {
  const fallback = `http://127.0.0.1:${loadPort}`;
  let address;
  try {
    address = new URL(serverAddress);
  } catch {
    return fallback;
  }
  const hostname = address.hostname.toLowerCase();
  if (address.protocol !== 'http:' || (address.port || '80') !== String(backendPort)) {
    return fallback;
  }
  if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
    return fallback;
  }
  return `http://${hostname}:${loadPort}`;
}

// Read the server address setting and the setup state from the started
// backend. Any failure resolves to an empty address, which keeps the 127.0.0.1
// window, and to an unknown setup state, which opens the home page.
function readServerStatus(port) {
  const unknownStatus = { serverAddress: '', setupPending: false };
  return new Promise((resolve) => {
    const req = http.get({
      hostname: '127.0.0.1', // Same IPv4 address as the startup check
      port: port,
      path: '/api/status',
      timeout: 5000
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          const data = JSON.parse(body)?.data;
          resolve({
            serverAddress: typeof data?.server_address === 'string' ? data.server_address : '',
            setupPending: data?.setup === false,
          });
        } catch {
          resolve(unknownStatus);
        }
      });
    });
    req.on('error', () => resolve(unknownStatus));
    req.on('timeout', () => {
      req.destroy();
      resolve(unknownStatus);
    });
  });
}

// The backend signs sessions with SESSION_SECRET and derives CRYPTO_SECRET from it. Without one
// it picks a random secret for each launch, so every restart would sign the user out and void
// the links and digests made with it. Keep one secret per profile, readable by the user only.
function backendSessionSecret(dataDir) {
  const file = path.join(dataDir, 'session-secret');
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved) {
      return saved;
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
  }
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  fs.writeFileSync(file, secret + '\n', { mode: 0o600 });
  return secret;
}

function startServer() {
  return new Promise((resolve, reject) => {
    const isDev = process.env.NODE_ENV === 'development';

    const userDataPath = app.getPath('userData');
    const dataDir = path.join(userDataPath, 'data');
    
    // Pass the data directory to preload.js through the environment.
    process.env.ELECTRON_DATA_DIR = dataDir;
    
    if (isDev) {
      // In development, the developer starts the Go backend and frontend dev server manually.
      // Only the frontend dev server needs to be ready here.
      console.log('Development mode: skipping server startup');
      console.log('Please make sure you have started:');
      console.log('  1. Go backend: make dev-api (port 3000)');
      console.log('  2. Frontend dev server: make dev-web (port 5173)');
      console.log('');
      console.log('Checking if servers are running...');
      
      // First check if both servers are accessible
      checkServerAvailability(DEV_FRONTEND_PORT)
        .then(() => {
          console.log('✓ Frontend dev server is accessible on port 5173');
          resolve();
        })
        .catch((err) => {
          console.error(`✗ Cannot connect to frontend dev server on port ${DEV_FRONTEND_PORT}`);
          console.error('Please make sure the frontend dev server is running:');
          console.error('  make dev-web');
          reject(err);
        });
      return;
    }

    // In production, start the bundled server executable. Another process can
    // hold the port first, so the window waits until the backend prints the
    // per-launch ready token, which it does once it holds the port itself. The
    // backend answers only to the loopback names, which stops DNS rebinding.
    const readyToken = crypto.randomUUID();
    setupToken = process.env.SETUP_TOKEN?.trim() || crypto.randomUUID();
    const env = {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: PORT.toString(),
      ALLOWED_HOSTS: '127.0.0.1,localhost',
      STARTUP_READY_TOKEN: readyToken,
      SETUP_TOKEN: setupToken
    };

    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    env.SQLITE_PATH = path.join(dataDir, 'supermind.db');
    if (!process.env.SESSION_SECRET?.trim()) {
      env.SESSION_SECRET = backendSessionSecret(dataDir);
    }
    
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('📁 Your data is stored in:');
    console.log('   ' + dataDir);
    console.log('   💡 Backup tip: quit SuperMind, then copy this entire directory to back up your data.');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    const binaryPath = getBinaryPath();
    const workingDir = process.resourcesPath;
    
    console.log('Starting server from:', binaryPath);

    serverProcess = spawn(binaryPath, ['--log-dir', app.getPath('logs')], {
      env,
      cwd: workingDir
    });

    let listening = false;
    let startupOutput = '';
    const startupTimer = setTimeout(() => {
      reject(new Error(`The server did not start listening on port ${PORT} within 60 seconds`));
    }, 60000);

    serverProcess.stdout.on('data', (data) => {
      console.log(`Server: ${data}`);
      if (listening) {
        return;
      }
      // Search before trimming: more output often follows the token in the
      // same chunk. Only a tail shorter than the token is kept, enough to
      // join a token split across chunks.
      startupOutput += data;
      if (!startupOutput.includes(readyToken)) {
        startupOutput = startupOutput.slice(-(readyToken.length - 1));
        return;
      }
      listening = true;
      clearTimeout(startupTimer);
      console.log(`✓ Backend server is listening on port ${PORT}`);
      resolve();
    });

    serverProcess.stderr.on('data', (data) => {
      const errorMsg = data.toString();
      console.error(`Server Error: ${errorMsg}`);
      serverErrorLogs.push(errorMsg);
      // Keep only the 100 most recent error log entries.
      if (serverErrorLogs.length > 100) {
        serverErrorLogs.shift();
      }
    });

    serverProcess.on('error', (err) => {
      console.error('Failed to start server:', err);
      reject(err);
    });

    serverProcess.on('close', (code) => {
      console.log(`Server process exited with code ${code}`);
      serverProcess = null;

      // Before it listened, the startup failure dialog reports the exit.
      if (!listening) {
        clearTimeout(startupTimer);
        reject(new Error(`The server exited with code ${code} before it started listening on port ${PORT}`));
        return;
      }

      // Every window goes, the main one even if only hidden to the tray, and
      // any popup the console opened, because another process may now take
      // the port they load from.
      for (const win of BrowserWindow.getAllWindows()) {
        win.destroy();
      }

      // Quitting stops the server on purpose. Any other exit, including a
      // clean one or by a signal such as an out-of-memory kill, is a crash.
      if (!app.isQuitting || (code !== 0 && code !== null)) {
        const errorDetails = serverErrorLogs.length > 0 
          ? serverErrorLogs.slice(-20).join('\n') 
          : 'No error logs were captured.';
        
        // Identify the type of error.
        const knownError = analyzeError(serverErrorLogs);
        
        let dialogOptions;
        if (knownError) {
          // For a known error, explain the problem and suggest solutions.
          dialogOptions = {
            type: 'error',
            title: knownError.title,
            message: knownError.message,
            detail: `${knownError.solution}\n\n━━━━━━━━━━━━━━━━━━━━━━\n\nExit code: ${code}\n\nError type: ${knownError.type}\n\nRecent error logs:\n${errorDetails}`,
            buttons: ['Quit App', 'View Full Log'],
            defaultId: 0,
            cancelId: 0
          };
        } else {
          // For an unrecognized error, show a generic message.
          dialogOptions = {
            type: 'error',
            title: 'Server crash',
            message: 'The server process exited unexpectedly.',
            detail: `Exit code: ${code}\n\nRecent error messages:\n${errorDetails}`,
            buttons: ['Quit App', 'View Full Log'],
            defaultId: 0,
            cancelId: 0
          };
        }
        
        dialog.showMessageBox(dialogOptions).then((result) => {
          if (result.response === 1) {
            // The user requested details; save and open the log file.
            const logPath = saveAndOpenErrorLog();
            
            // Show the log file confirmation.
            const confirmMessage = logPath 
              ? `Log saved to:\n${logPath}\n\nOpening the log in your default text editor.\n\nClick Quit to close the app.`
              : 'The log could not be saved. You can find it in the console.\n\nClick Quit to close the app.';
            
            dialog.showMessageBox({
              type: 'info',
              title: 'Crash log',
              message: confirmMessage,
              buttons: ['Quit'],
              defaultId: 0
            }).then(() => {
              app.isQuitting = true;
              app.quit();
            });
            
            // Also print the log to the console.
            console.log('=== Full error log ===');
            console.log(serverErrorLogs.join('\n'));
          } else {
            // The user chose to quit immediately.
            app.isQuitting = true;
            app.quit();
          }
        });
      }
    });
  });
}

// The windows show only the gateway's own pages: the origin the window opened
// on and, on the same host name, the backend port that OAuth returns to (the
// same origin outside development). Other pages open outside the app, where the
// user sees the address and the preload and permissions of the app do not reach.
function appOrigins() {
  const isDev = process.env.NODE_ENV === 'development';
  const windowAddress = new URL(mainWindowURL || `http://127.0.0.1:${isDev ? DEV_FRONTEND_PORT : PORT}`);
  return [...new Set([windowAddress.origin, `http://${windowAddress.hostname}:${PORT}`])];
}

function isAppURL(url) {
  const target = URL.parse(url);
  return target !== null && appOrigins().includes(target.origin);
}

// Gateway pages copy to and paste from the clipboard, show media full screen
// and take voice input; openExternal hands the mailto: and ccswitch: links they
// offer to the system. Other permissions, and other pages, get none.
function allowsPermission(permission, url, details) {
  if (!isAppURL(url)) {
    return false;
  }
  switch (permission) {
    case 'clipboard-read':
    case 'clipboard-sanitized-write':
    case 'fullscreen':
      return true;
    case 'media':
      return (details.mediaTypes || [details.mediaType]).every((type) => type === 'audio');
    case 'openExternal':
      return ['mailto:', 'ccswitch:'].includes(URL.parse(details.externalURL || '')?.protocol);
    default:
      return false;
  }
}

// An OAuth sign-in the backend starts leaves for the provider with a
// redirect_uri back to the gateway. It stays in the window, because the sign-in
// binding and session cookies belong to this window, not to the system browser.
function isOAuthAuthorization(url) {
  const target = URL.parse(url);
  return target?.protocol === 'https:' && isAppURL(target.searchParams.get('redirect_uri') || '');
}

// Web pages go to the system browser, mailto: to the mail client and ccswitch:
// to CC Switch (the key import the console offers). Every other scheme, such as
// file: or javascript:, is refused.
function openOutside(url) {
  const target = URL.parse(url);
  if (target && ['http:', 'https:', 'mailto:', 'ccswitch:'].includes(target.protocol)) {
    shell.openExternal(target.href);
  }
}

// A main-frame navigation stays in the window when it goes to a gateway page, to
// an OAuth authorization, or to another page of the https site it comes from
// (the provider's own sign-in steps). Anything else is cancelled and opened
// outside the app.
function guardNavigation(event, fromURL) {
  const target = URL.parse(event.url);
  const sameOrigin = target?.protocol === 'https:' && target.origin === URL.parse(fromURL)?.origin;
  if (isAppURL(event.url) || isOAuthAuthorization(event.url) || sameOrigin) {
    return;
  }
  event.preventDefault();
  openOutside(event.url);
}

// Applies to every window, including the OAuth pop-up the console opens on
// about:blank before sending it to the provider.
app.on('web-contents-created', (_event, contents) => {
  // A server redirect continues the navigation it redirects.
  let navigationURL = '';
  contents.on('will-navigate', (event) => {
    navigationURL = event.url;
    guardNavigation(event, contents.getURL());
  });
  contents.on('will-redirect', (event) => {
    if (!event.isMainFrame) {
      return;
    }
    const fromURL = navigationURL;
    navigationURL = event.url;
    guardNavigation(event, fromURL);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || isAppURL(url)) {
      return { action: 'allow' };
    }
    openOutside(url);
    return { action: 'deny' };
  });
});

function createWindow() {
  const isDev = process.env.NODE_ENV === 'development';
  // Until the backend has proven it holds the port (mainWindowURL is set only
  // after its ready token), the port the window loads from may be another
  // process's. macOS emits 'activate' from the dock during that wait.
  if (!mainWindowURL || (!isDev && !serverProcess)) {
    return;
  }
  const loadURL = setupPending && setupToken
    ? `${mainWindowURL}/setup?setup_token=${encodeURIComponent(setupToken)}`
    : mainWindowURL;

  mainWindow = new BrowserWindow({
    width: 1080,
    height: 720,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // The preload offers its bridge only to these origins, not to the OAuth
      // provider's pages the window also shows.
      additionalArguments: [`--app-origins=${appOrigins().join(',')}`],
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    },
    title: 'SuperMind',
    icon: path.join(__dirname, 'icon.png')
  });

  mainWindow.loadURL(loadURL);
  
  console.log(`Loading from: ${loadURL}`);

  if (isDev) {
    mainWindow.webContents.openDevTools();
  }

  // Close to tray instead of quitting
  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
      if (process.platform === 'darwin') {
        app.dock.hide();
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createTray() {
  // Use template icon for macOS (black with transparency, auto-adapts to theme)
  // Use colored icon for Windows
  const trayIconPath = process.platform === 'darwin'
    ? path.join(__dirname, 'tray-iconTemplate.png')
    : path.join(__dirname, 'tray-icon-windows.png');

  tray = new Tray(trayIconPath);

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Show SuperMind',
      click: () => {
        if (mainWindow === null) {
          createWindow();
        } else {
          mainWindow.show();
          if (process.platform === 'darwin') {
            app.dock.show();
          }
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        app.isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setToolTip('SuperMind');
  tray.setContextMenu(contextMenu);

  // On macOS, clicking the tray icon shows the window
  tray.on('click', () => {
    if (mainWindow === null) {
      createWindow();
    } else {
      mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show();
      if (mainWindow.isVisible() && process.platform === 'darwin') {
        app.dock.show();
      }
    }
  });
}

app.whenReady().then(async () => {
  // Installed before anything can open a window, so no page ever runs under
  // Electron's grant-everything default.
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(allowsPermission(permission, details.requestingUrl, details));
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    return allowsPermission(permission, requestingOrigin, details || {});
  });
  try {
    await startServer();
    const loadPort = process.env.NODE_ENV === 'development' ? DEV_FRONTEND_PORT : PORT;
    const status = await readServerStatus(PORT);
    mainWindowURL = windowURL(status.serverAddress, PORT, loadPort);
    setupPending = status.setupPending;
    createTray();
    createWindow();
  } catch (err) {
    console.error('Failed to start application:', err);
    
    // Identify the cause of the startup failure.
    const knownError = analyzeError(serverErrorLogs);
    
    if (knownError) {
      dialog.showMessageBox({
        type: 'error',
        title: knownError.title,
        message: `Startup failed: ${knownError.message}`,
        detail: `${knownError.solution}\n\n━━━━━━━━━━━━━━━━━━━━━━\n\nError message: ${err.message}\n\nError type: ${knownError.type}`,
        buttons: ['Quit', 'View Full Log'],
        defaultId: 0,
        cancelId: 0
      }).then((result) => {
        if (result.response === 1) {
          // The user chose to view the log.
          const logPath = saveAndOpenErrorLog();
          
          const confirmMessage = logPath 
            ? `Log saved to:\n${logPath}\n\nOpening the log in your default text editor.\n\nClick Quit to close the app.`
            : 'The log could not be saved. You can find it in the console.\n\nClick Quit to close the app.';
          
          dialog.showMessageBox({
            type: 'info',
            title: 'Crash log',
            message: confirmMessage,
            buttons: ['Quit'],
            defaultId: 0
          }).then(() => {
            app.quit();
          });
          
          console.log('=== Full error log ===');
          console.log(serverErrorLogs.join('\n'));
        } else {
          app.quit();
        }
      });
    } else {
      dialog.showMessageBox({
        type: 'error',
        title: 'Startup failed',
        message: 'The server could not start.',
        detail: `Error message: ${err.message}\n\nCheck the log for more information.`,
        buttons: ['Quit', 'View Full Log'],
        defaultId: 0,
        cancelId: 0
      }).then((result) => {
        if (result.response === 1) {
          // The user chose to view the log.
          const logPath = saveAndOpenErrorLog();
          
          const confirmMessage = logPath 
            ? `Log saved to:\n${logPath}\n\nOpening the log in your default text editor.\n\nClick Quit to close the app.`
            : 'The log could not be saved. You can find it in the console.\n\nClick Quit to close the app.';
          
          dialog.showMessageBox({
            type: 'info',
            title: 'Crash log',
            message: confirmMessage,
            buttons: ['Quit'],
            defaultId: 0
          }).then(() => {
            app.quit();
          });
          
          console.log('=== Full error log ===');
          console.log(serverErrorLogs.join('\n'));
        } else {
          app.quit();
        }
      });
    }
  }
});

app.on('window-all-closed', () => {
  // Don't quit when window is closed, keep running in tray
  // Only quit when explicitly choosing Quit from tray menu
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on('before-quit', (event) => {
  app.isQuitting = true;
  if (serverProcess) {
    event.preventDefault();

    console.log('Shutting down server...');
    serverProcess.kill('SIGTERM');

    const forceExit = setTimeout(() => {
      if (serverProcess) {
        serverProcess.kill('SIGKILL');
      }
      app.exit();
    }, 5000);

    serverProcess.on('close', () => {
      clearTimeout(forceExit);
      serverProcess = null;
      app.exit();
    });
  }
});
