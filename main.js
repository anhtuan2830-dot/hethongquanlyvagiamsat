const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const axios = require('axios');

// Set axios defaults to avoid any hardcoded 5000ms timeout from older configs
axios.defaults.timeout = 0;  // Disable default timeout so our explicit timeout is used

// Raspberry Pi is the control and inventory authority. Set this when this
// Electron application runs on another computer, e.g. http://192.168.1.9:5000.
const PY_SERVICE_URL = (process.env.PY_SERVICE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');

const DISABLE_MANUAL = (process.env.DISABLE_MANUAL || '').toLowerCase() === 'true' || process.env.DISABLE_MANUAL === '1';
const DISABLE_COUNTING = (process.env.DISABLE_COUNTING || '').toLowerCase() === 'true' || process.env.DISABLE_COUNTING === '1';

// Provide config to renderer so the UI can disable features at runtime
ipcMain.handle('get-config', async () => {
  try {
    return { success: true, config: {
      disableManual: DISABLE_MANUAL,
      disableCounting: DISABLE_COUNTING,
      piServiceUrl: PY_SERVICE_URL,
      frameUrl: `${PY_SERVICE_URL}/frame`,
    } };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

let mainWindow = null;
let currentMode = 'manual'; // Start in manual mode

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 1000,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: '#fff9f4',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow();
  // Inventory is deliberately read from the Raspberry Pi / Google Sheets.
  // Do not create or watch the obsolete local counts.json file here.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

async function sendToPi(method, pathname, body) {
  try {
    const response = await axios({
      method,
      url: `${PY_SERVICE_URL}${pathname}`,
      data: body,
      // Inventory checks may include an Apps Script request (up to 15s).
      timeout: pathname === '/health' ? 5000 : 20000,
      headers: { 'Content-Type': 'application/json' },
      validateStatus: () => true,
    });
    const success = response.status >= 200 && response.status < 300 && response.data?.ok !== false;
    return { success, status: response.status, data: response.data, error: success ? null : response.data };
  } catch (err) {
    return { success: false, error: err.message || String(err) };
  }
}

// IPC handlers
ipcMain.handle('switch-mode', async (_evt, mode) => {
  console.log(`Switching mode to: ${mode}`);
  if (mode !== 'auto' && mode !== 'manual') {
    return { success: false, error: 'Invalid mode' };
  }
  const piResult = await sendToPi('post', '/set_mode', { mode });
  if (piResult.success) {
    currentMode = mode;
    return { success: true, mode: currentMode, pi: piResult };
  }
  return piResult;
});

ipcMain.handle('send-manual-command', async (_evt, position) => {
  console.log(`Manual command: ${position}`);
  return await sendToPi('post', '/command', { position });
});

ipcMain.handle('cancel-order', async (_evt, orderId) => {
  return await sendToPi('post', '/cancel_order', { order_id: orderId || '' });
});

ipcMain.handle('get-current-mode', async () => {
  return { mode: currentMode };
});

ipcMain.handle('get-counts', async () => {
  try {
    // /inventory returns A/B/C together. This avoids three Google Sheets
    // reads for every dashboard refresh.
    const result = await sendToPi('get', '/inventory');
    if (!result.success) {
      return { success: false, error: result.error || 'Cannot read inventory from Raspberry Pi' };
    }
    const inventory = result.data?.inventory || {};
    const counts = { A: null, B: null, C: null, capacities: {}, enabled: inventory.enabled === true,
      available: inventory.available !== false };
    const statuses = inventory.warehouses || {};
    ['A', 'B', 'C'].forEach((warehouse) => {
      const status = statuses[warehouse];
      if (status) {
        counts[warehouse] = status.quantity == null ? null : Number(status.quantity);
        counts.capacities[warehouse] = status.capacity == null ? null : Number(status.capacity);
      }
    });
    return { success: true, counts };
  } catch (err) {
    console.error('get-counts error:', err.message);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('get-health', async () => {
  return await sendToPi('get', '/health');
});

// Google Sheets is the inventory authority, so resetting a local JSON counter is
// intentionally no longer supported.
ipcMain.handle('reset-counts', async () => {
  return {
    success: false,
    error: 'Tồn kho được quản lý trên Google Sheets; hãy chỉnh số lượng trực tiếp trên Sheet.',
  };
});
