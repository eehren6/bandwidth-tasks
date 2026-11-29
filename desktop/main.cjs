const path = require('path');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  nativeImage,
  shell,
  screen,
} = require('electron');

const APP_URL = process.env.BANDWIDTH_URL || 'https://bandwidth-tasks-app.web.app';
const WIDGET_URL = `${APP_URL}/?widget=1`;

let widgetWin = null;
let tray = null;

function createWidgetWindow() {
  const { width: screenW } = screen.getPrimaryDisplay().workAreaSize;

  widgetWin = new BrowserWindow({
    width: 360,
    height: 540,
    x: screenW - 384,
    y: 28,
    frame: false,
    transparent: true,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  widgetWin.setOpacity(0.92);
  widgetWin.loadURL(WIDGET_URL);

  widgetWin.on('closed', () => {
    widgetWin = null;
  });
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'public', 'icons', 'icon-192.png');
  const icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('Bandwidth — Today Widget (Ctrl+Shift+Space)');

  const setOpacityPreset = (val) => {
    if (widgetWin) widgetWin.setOpacity(val);
  };

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Show / Hide Today Widget (Ctrl+Shift+Space)',
      click: () => toggleWidget(),
    },
    {
      label: 'Open Full Bandwidth App',
      click: () => shell.openExternal(APP_URL),
    },
    { type: 'separator' },
    {
      label: 'Widget Transparency',
      submenu: [
        { label: '100% (Solid)', click: () => setOpacityPreset(1.0) },
        { label: '90% (Subtle)', click: () => setOpacityPreset(0.9) },
        { label: '75% (Translucent)', click: () => setOpacityPreset(0.75) },
        { label: '55% (Glass)', click: () => setOpacityPreset(0.55) },
      ],
    },
    { type: 'separator' },
    {
      label: 'Quit Widget',
      click: () => app.quit(),
    },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('click', () => toggleWidget());
}

function toggleWidget() {
  if (!widgetWin) {
    createWidgetWindow();
    return;
  }
  if (widgetWin.isVisible()) {
    widgetWin.hide();
  } else {
    widgetWin.show();
    widgetWin.focus();
  }
}

app.whenReady().then(() => {
  createWidgetWindow();
  createTray();

  globalShortcut.register('CommandOrControl+Shift+Space', () => {
    toggleWidget();
  });

  ipcMain.on('widget:set-opacity', (_e, opacity) => {
    if (widgetWin && typeof opacity === 'number') {
      widgetWin.setOpacity(Math.max(0.3, Math.min(1, opacity)));
    }
  });

  ipcMain.on('widget:set-always-on-top', (_e, flag) => {
    if (widgetWin) widgetWin.setAlwaysOnTop(Boolean(flag));
  });

  ipcMain.on('widget:open-main-app', () => {
    shell.openExternal(APP_URL);
  });

  ipcMain.on('widget:minimize', () => {
    if (widgetWin) widgetWin.hide();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});
