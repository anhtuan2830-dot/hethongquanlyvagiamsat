(function smartLineRenderer() {
'use strict';
const $ = id => document.getElementById(id);
const api = window.api;
const lineButtons = [...document.querySelectorAll('[data-line]')];
const commandButtons = [...document.querySelectorAll('[data-pos]')];
const state = { mode: 'manual', selectedLine: 'A', online: false, sending: false, switching: false,
  disableManual: false, disableCounting: false, pending: null, paused: false, cancellingOrderId: '', cancelConfirmed: false, calibrationUntil: 0, frameUrl: '', frameLoaded: false };
let frameTimer = null;
let healthRequest = 0;
const routePaths = { A: 'M300 205V112H100V60', B: 'M300 205V60', C: 'M300 205V112H500V60' };
const lineColors = { A: 'var(--accent)', B: 'var(--blue)', C: 'var(--warn)' };

function report(message, color = 'var(--muted)') {
  $('manualResp').textContent = message;
  $('manualResp').style.color = color;
}
function setSystemStatus(message, color = 'var(--muted)') {
  $('systemStatus').textContent = message;
  $('systemStatus').style.color = color;
  document.querySelector('.system-status .status-dot').style.background = color;
}
function addActivity(message, error = false) {
  const list = $('activityList');
  list.querySelector('.activity-empty')?.remove();
  const item = document.createElement('li');
  item.classList.toggle('error', error);
  const label = document.createElement('span');
  label.textContent = message;
  const time = document.createElement('time');
  time.dateTime = new Date().toISOString();
  time.textContent = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  item.append(label, time);
  list.prepend(item);
  while (list.children.length > 4) list.lastElementChild.remove();
}
function errorText(result) {
  const error = result?.error || result?.data?.error || result?.pi?.error || result?.esp32?.error;
  return typeof error === 'string' ? error : error ? JSON.stringify(error) : 'Trạm chưa xác nhận lệnh. Kiểm tra kết nối robot.';
}
function succeeded(result) {
  return Boolean(result?.success && result?.data?.ok !== false && result?.pi?.success !== false && result?.pi?.ok !== false);
}
function setOnline(online) {
  state.online = online;
  $('connectionBadge').classList.toggle('online', online);
  $('connectionBadge').classList.toggle('offline', !online);
  $('connectionText').textContent = online ? 'Raspberry Pi đã kết nối' : 'Chưa kết nối Raspberry Pi';
}
function renderRoute() {
  const line = state.pending?.warehouse || state.selectedLine;
  $('activeRoute').setAttribute('d', routePaths[line] || routePaths.A);
  $('activeRoute').style.stroke = lineColors[line] || lineColors.A;
  ['A', 'B', 'C'].forEach(name => {
    $('map' + name).classList.toggle('selected', name === line);
    $('map' + name).style.setProperty('--line', lineColors[name]);
  });
  document.querySelector('.route-legend .tiny-dot').style.background = lineColors[line] || lineColors.A;
  $('routeLegend').textContent = state.pending ? `Chuyến đang thực hiện · Line ${line}` : `Tuyến đã chọn · Line ${line}`;
}
function renderControls() {
  const calibrationLeft = Math.max(0, Math.ceil((state.calibrationUntil - Date.now()) / 1000));
  const manual = state.mode === 'manual';
  const busy = state.sending || state.switching;
  const controlsAvailable = state.online && !state.disableManual && manual && !busy;
  $('manualBtn').classList.toggle('active', manual);
  $('autoBtn').classList.toggle('active', !manual);
  $('manualBtn').setAttribute('aria-pressed', String(manual));
  $('autoBtn').setAttribute('aria-pressed', String(!manual));
  $('manualBtn').disabled = !state.online || busy || Boolean(state.pending) || calibrationLeft > 0 || state.disableManual;
  $('autoBtn').disabled = !state.online || busy || Boolean(state.pending) || calibrationLeft > 0;
  for (const button of [$('manualBtn'), $('autoBtn')]) button.title = state.pending ? 'Chờ robot hoàn thành chuyến trước khi đổi chế độ.' : '';
  $('modeBadge').textContent = state.mode.toUpperCase();
  $('manualSection').hidden = !manual;
  $('autoDescription').hidden = manual;
  $('routePreview').hidden = !manual;
  $('autoPanel').hidden = manual;
  $('cameraEmpty').hidden = manual || (state.online && state.frameLoaded);
  lineButtons.forEach(button => {
    const selected = button.dataset.line === state.selectedLine;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
    button.disabled = !manual || Boolean(state.pending) || busy || state.disableManual;
  });
  $('startLineBtn').disabled = !controlsAvailable || Boolean(state.pending) || state.paused || calibrationLeft > 0;
  $('startLineBtn').querySelector('span').textContent = state.sending ? 'Đang gửi lệnh…' : state.pending ? `Đang thực hiện · Line ${state.pending.warehouse}` : `Bắt đầu chuyến · Line ${state.selectedLine}`;
  $('selectionHint').textContent = state.pending ? 'Robot đang thực hiện chuyến. Chờ xe hoàn thành để chọn line tiếp theo.' : state.disableManual ? 'Điều khiển tay đã bị tắt trong cấu hình.' : `Đã chọn line ${state.selectedLine}. Nhấn bắt đầu để gửi robot đến kho.`;
  commandButtons.forEach(button => {
    button.disabled = button.dataset.pos === 'stop' ? !state.online : (!controlsAvailable || Boolean(state.pending) || calibrationLeft > 0);
  });
  $("cancelOrderBtn").disabled = !state.online || busy;
  $("cancelOrderBtn").textContent = state.sending && state.cancellingOrderId ? 'Đang hủy chuyến…' : 'Hủy chuyến hiện tại';
  $('calibrateBtn').textContent = calibrationLeft > 0 ? `Chờ calib · ${calibrationLeft}s` : 'Calib cảm biến';
  $('calibrationHint').textContent = calibrationLeft > 0
    ? `Đang chờ hiệu chuẩn (${calibrationLeft}s). Đưa 6 mắt qua nền trắng và vạch đen trong 8 giây đầu; chờ còi kết thúc trên ESP32.`
    : 'Chọn MANUAL khi xe đứng yên. Sau khi bấm, đưa cả 6 mắt cảm biến qua nền trắng và vạch đen trong 8 giây. Hết thời gian chờ không xác nhận chất lượng calib.';
  $('tripValue').textContent = state.pending ? `Đang giao · Kho ${state.pending.warehouse}` : 'Chưa có chuyến';
  $('hintText').textContent = manual ? 'Chế độ manual · Sơ đồ minh họa tuyến, không phải vị trí trực tiếp của robot.' : 'Chế độ auto · Camera đọc QR để chọn kho A, B hoặc C.';
  renderRoute();
}
function updateFrame() {
  if (frameTimer) clearInterval(frameTimer);
  frameTimer = null;
  state.frameLoaded = false;
  renderControls();
  if (state.mode !== 'auto' || !state.frameUrl) return;
  const refresh = () => {
    if (!state.online) return;
    const url = new URL(state.frameUrl, window.location.href);
    url.searchParams.set('t', String(Date.now()));
    $('frame').src = url.href;
  };
  refresh();
  frameTimer = setInterval(refresh, 900);
}
$('frame').addEventListener('load', () => { state.frameLoaded = true; renderControls(); });
$('frame').addEventListener('error', () => { state.frameLoaded = false; renderControls(); });
lineButtons.forEach(button => button.addEventListener('click', () => {
  state.selectedLine = button.dataset.line;
  renderControls();
}));

async function switchMode(mode) {
  if (!state.online || state.pending || state.calibrationUntil > Date.now() || state.sending || state.switching || mode === state.mode) return;
  state.switching = true;
  renderControls();
  report(`Đang chuyển sang chế độ ${mode.toUpperCase()}…`);
  try {
    const result = await api.switchMode(mode);
    if (!succeeded(result)) throw new Error(errorText(result));
    state.mode = mode;
    updateFrame();
    const label = mode === 'auto' ? 'tự động' : 'điều khiển tay';
    report(`Đã chuyển sang chế độ ${label}.`, 'var(--accent)');
    addActivity(`Chuyển sang chế độ ${label}`);
  } catch (error) {
    report(`Không thể đổi chế độ: ${error.message}`, 'var(--danger)');
    addActivity(`Đổi chế độ thất bại: ${error.message}`, true);
  } finally {
    state.switching = false;
    renderControls();
    await pollHealth();
  }
}
$('autoBtn').addEventListener('click', () => switchMode('auto'));
$('manualBtn').addEventListener('click', () => switchMode('manual'));

async function sendCommand(position) {
  const delivery = ['A', 'B', 'C'].includes(position);
  if (!state.online || (position !== 'stop' && (state.mode !== 'manual' || state.disableManual || state.sending || state.switching))) return;
  if (position !== 'stop' && state.pending) return;
  if (position !== 'stop' && state.calibrationUntil > Date.now()) return;
  if (delivery && state.paused) return;
  state.sending = true;
  renderControls();
  const label = delivery ? `chuyến đến kho ${position}` : ({ up: 'nâng servo', down: 'hạ servo', stop: 'dừng xe', calibrate: 'calib cảm biến' })[position];
  report(`Đang gửi lệnh ${label}…`);
  try {
    const result = await api.sendManualCommand(position);
    if (!succeeded(result)) throw new Error(errorText(result));
    if (delivery) {
      state.pending = result.pending_order || result.data?.pending_order || { warehouse: position, order_id: 'awaiting-health' };
    }
    if (position === 'calibrate') state.calibrationUntil = Date.now() + 1000 * (result.data?.calibration_wait_seconds || 10);
    report(delivery ? `Đã gửi chuyến đến kho ${position}. Kho cập nhật khi xe hoàn thành.` : `Robot đã nhận lệnh ${label}.`, 'var(--accent)');
    addActivity(delivery ? `Bắt đầu chuyến · Line ${position}` : `Đã gửi lệnh ${label}`);
  } catch (error) {
    report(`Gửi lệnh thất bại: ${error.message}`, 'var(--danger)');
    addActivity(`Lệnh ${label} thất bại`, true);
  } finally {
    // Refresh the Pi's authoritative pending order before unlocking a new trip.
    await pollHealth();
    state.sending = false;
    renderControls();
  }
}
async function cancelCurrentOrder() {
  if (!state.online || state.sending || state.switching) return;
  const order = state.pending;
  const prompt = order
    ? `Hủy đơn đến kho ${order.warehouse} (${order.order_id})? Xe sẽ dừng, ESP32 và Raspberry Pi sẽ xóa chuyến. Google Sheets sẽ không được cộng cho chuyến này.`
    : 'Không có đơn chờ trên Raspberry Pi. Vẫn gửi lệnh để dừng ESP32 và xóa trạng thái chuyến bị kẹt?';
  if (!window.confirm(prompt + '\n\nLệnh hủy dừng xe tại vị trí hiện tại; hãy đưa xe về vạch xuất phát trước khi giao chuyến mới.')) return;
  state.sending = true;
  state.cancellingOrderId = order?.order_id || '';
  state.cancelConfirmed = false;
  renderControls();
  report('Đang yêu cầu ESP32 dừng và hủy chuyến…', 'var(--warn)');
  let cancelStatus = null;
  try {
    const result = await api.cancelOrder(state.cancellingOrderId);
    cancelStatus = result?.status ?? null;
    if (!succeeded(result)) throw new Error(errorText(result));
    state.cancelConfirmed = true;
    report('Đã hủy chuyến. ESP32 đã dừng; đơn chờ đã xóa. Kho không tăng.', 'var(--accent)');
    addActivity(order ? `Đã hủy chuyến · Kho ${order.warehouse}` : 'Đã xóa trạng thái chuyến trên ESP32');
  } catch (error) {
    if (cancelStatus === 409) state.cancellingOrderId = '';
    if (cancelStatus == null && state.cancellingOrderId) {
      try {
        const retry = await api.cancelOrder(state.cancellingOrderId);
        cancelStatus = retry?.status ?? null;
        if (succeeded(retry)) {
          state.cancelConfirmed = true;
          report('Đã hủy chuyến. ESP32 đã dừng; đơn chờ đã xóa. Kho không tăng.', 'var(--accent)');
          addActivity(order ? `Đã hủy chuyến · Kho ${order.warehouse}` : 'Đã xóa trạng thái chuyến trên ESP32');
        } else if (cancelStatus === 409) state.cancellingOrderId = '';
      } catch (_) { /* Health polling below will refresh the Pi's authoritative state. */ }
    }
    if (!state.cancelConfirmed) {
      report(`Không hủy được chuyến: ${error.message}`, 'var(--danger)');
      addActivity(`Hủy chuyến thất bại: ${error.message}`, true);
    }
  } finally {
    await pollHealth();
    if (state.pending?.order_id === state.cancellingOrderId) {
      state.cancellingOrderId = '';
      state.cancelConfirmed = false;
    }
    state.sending = false;
    renderControls();
  }
}
$('cancelOrderBtn').addEventListener('click', cancelCurrentOrder);
$('startLineBtn').addEventListener('click', () => sendCommand(state.selectedLine));
commandButtons.forEach(button => button.addEventListener('click', () => sendCommand(button.dataset.pos)));

async function pollHealth() {
  const requestId = ++healthRequest;
  try {
    const result = await api.getHealth();
    if (requestId !== healthRequest) return;
    const health = result?.data;
    if (!result?.success || !health?.ok) throw new Error('Raspberry Pi unavailable');
    setOnline(true);
    if (!state.switching && ['auto', 'manual'].includes(health.mode) && health.mode !== state.mode) {
      state.mode = health.mode;
      updateFrame();
    }
    $('qrValue').textContent = health.qr || '—';
    const remaining = Math.max(0, Number(health.cooldown_remaining) || 0);
    $('cooldownBadge').textContent = `${Math.ceil(remaining)}s`;
    $('scanBadge').className = `badge ${remaining > 0 ? 'cooldown' : health.scanning ? 'scanning' : 'idle'}`;
    $('scanBadge').textContent = remaining > 0 ? 'Đang chờ' : health.scanning ? 'Đang quét QR' : state.mode === 'auto' ? 'Tạm dừng' : 'Đã dừng quét';
    const inventory = health.inventory || {};
    if (Number.isFinite(health.calibration_remaining)) {
      state.calibrationUntil = Date.now() + Math.max(0, health.calibration_remaining) * 1000;
    }
    const previous = state.pending;
    state.pending = inventory.pending_order || null;
    state.paused = Boolean(inventory.paused);
    if (state.pending && state.pending.order_id !== previous?.order_id && !state.sending) addActivity(`Robot đang giao · Kho ${state.pending.warehouse}`);
    // Absence of a pending order alone is not evidence of successful counting.
    if (previous && !state.pending) {
      if (state.cancellingOrderId === previous.order_id && state.cancelConfirmed) {
        addActivity(`Đã hủy chuyến · Kho ${previous.warehouse}`);
        state.cancellingOrderId = '';
        state.cancelConfirmed = false;
      } else if (state.cancellingOrderId === previous.order_id && state.sending) {
        // Wait for the cancel API outcome before classifying a vanished order.
        state.pending = previous;
      } else {
        addActivity(`Chuyến kho ${previous.warehouse} đã kết thúc`);
        if (!state.disableCounting) pollCounts();
      }
    }
    if (state.calibrationUntil > Date.now()) setSystemStatus('Đang chờ calib cảm biến · Đưa các mắt qua nền trắng và vạch đen; chờ còi kết thúc trên ESP32.', 'var(--warn)');
    else if (state.paused) setSystemStatus(`Tạm dừng${inventory.paused_warehouse ? ` · Kho ${inventory.paused_warehouse}` : ''}: ${inventory.pause_reason || 'Kho chưa sẵn sàng.'}`, 'var(--warn)');
    else if (state.pending) setSystemStatus(`Robot đang giao đến kho ${state.pending.warehouse} · Đơn ${state.pending.order_id}.`, 'var(--accent)');
    else if (inventory.available === false) setSystemStatus(`Kho chưa sẵn sàng: ${inventory.error || 'Kiểm tra kết nối Google Sheets.'}`, 'var(--warn)');
    else if (state.mode === 'auto' && !health.camera) setSystemStatus('Không tìm thấy camera Raspberry Pi.', 'var(--danger)');
    else if (state.mode === 'auto' && !health.frame_available) setSystemStatus('Đang chờ khung hình từ camera Raspberry Pi.', 'var(--warn)');
    else if (inventory.enabled === false) setSystemStatus('Raspberry Pi đã kết nối · Thống kê Google Sheets chưa được bật.', 'var(--warn)');
    else setSystemStatus('Raspberry Pi sẵn sàng · Chưa có đơn đang giao.', 'var(--accent)');
  } catch (error) {
    if (requestId !== healthRequest) return;
    setOnline(false);
    state.frameLoaded = false;
    $('scanBadge').className = 'badge idle';
    $('scanBadge').textContent = 'Mất kết nối';
    setSystemStatus('Không kết nối được dịch vụ Raspberry Pi. Kiểm tra nguồn và mạng.', 'var(--danger)');
  }
  renderControls();
}
function showInventoryUnavailable() {
  for (const name of ['A', 'B', 'C']) {
    $('count' + name).textContent = '—';
    $('capacity' + name).textContent = 'Sức chứa: --';
    $('percent' + name).textContent = '—';
    $('fill' + name).style.width = '0%';
  }
  $('countTotal').textContent = '—';
}
async function pollCounts() {
  try {
    const result = await api.getCounts();
    if (!result?.success || !result.counts || result.counts.enabled === false || result.counts.available === false) return showInventoryUnavailable();
    let total = 0;
    for (const name of ['A', 'B', 'C']) {
      const count = result.counts[name] == null ? NaN : Number(result.counts[name]);
      const rawCapacity = result.counts.capacities?.[name];
      const capacity = rawCapacity == null ? NaN : Number(rawCapacity);
      if (!Number.isFinite(count) || count < 0) return showInventoryUnavailable();
      total += count;
      $('count' + name).textContent = String(count);
      $('capacity' + name).textContent = Number.isFinite(capacity) ? `Sức chứa: ${capacity}` : 'Sức chứa: --';
      const percent = capacity > 0 ? Math.min(100, Math.round(count / capacity * 100)) : null;
      $('percent' + name).textContent = percent === null ? '—' : `${percent}%`;
      $('fill' + name).style.width = `${percent ?? 0}%`;
    }
    $('countTotal').textContent = String(total);
  } catch (error) { showInventoryUnavailable(); }
}

function applySchoolLogo(source) {
  $('schoolLogo').src = source;
  $('brandSchoolLogo').src = source;
}
$('brandSchoolLogo').addEventListener('error', () => { $('brandSchoolLogo').hidden = true; });
$('brandSchoolLogo').addEventListener('load', () => { $('brandSchoolLogo').hidden = false; });
// A missing school asset has a local typography fallback.
$('schoolLogo').addEventListener('load', () => { $('schoolLogo').hidden = false; $('logoFallback').hidden = true; });
$('schoolLogo').addEventListener('error', () => { $('schoolLogo').hidden = true; $('logoFallback').hidden = false; });
try {
  applySchoolLogo(localStorage.getItem('smartLineSchoolLogo') || 'iconHue.jpg');
} catch (error) { applySchoolLogo('iconHue.jpg'); }
$('changeLogoBtn').addEventListener('click', () => $('logoInput').click());
$('logoInput').addEventListener('change', () => {
  const file = $('logoInput').files?.[0];
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = () => {
    applySchoolLogo(reader.result);
    try { localStorage.setItem('smartLineSchoolLogo', reader.result); }
    catch (error) { report('Logo đã hiển thị; ảnh quá lớn để lưu trên máy này.', 'var(--warn)'); }
  };
  reader.readAsDataURL(file);
});
for (const link of document.querySelectorAll('.nav-item')) link.addEventListener('click', () => {
  document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item === link));
});

renderControls();
(async function initialize() {
  if (!api || typeof api.getHealth !== 'function') {
    setOnline(false);
    report('Mở giao diện trong ứng dụng Electron để điều khiển robot.');
    setSystemStatus('Bản xem giao diện · Chưa có kết nối điều khiển Electron.', 'var(--warn)');
    renderControls();
    return;
  }
  try {
    const result = await api.getConfig?.();
    if (result?.success && result.config) {
      const config = result.config;
      state.frameUrl = config.frameUrl || '';
      state.disableManual = Boolean(config.disableManual);
      state.disableCounting = Boolean(config.disableCounting);
    }
  } catch (error) { report('Chưa đọc được cấu hình ứng dụng.', 'var(--warn)'); }
  await pollHealth();
  if (state.online) report(state.disableManual ? 'Điều khiển tay đã bị tắt trong cấu hình.' : 'Sẵn sàng. Chọn line để bắt đầu chuyến.');
  async function healthLoop() { await pollHealth(); setTimeout(healthLoop, 1000); }
  setTimeout(healthLoop, 1000);
  if (!state.disableCounting) {
    async function countsLoop() { await pollCounts(); setTimeout(countsLoop, 5000); }
    countsLoop();
  }
  window.addEventListener('beforeunload', () => { if (frameTimer) clearInterval(frameTimer); });
})();
})();
