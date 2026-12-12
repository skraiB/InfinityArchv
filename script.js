const STORAGE_KEY = 'hamster_tracker_state_v1';
const CLOUD_URL_KEY = 'hamster_google_sheet_url';

let syncTimeout = null;
let isGoalEditing = false;
let isSearchMode = false;
let searchQuery = '';
let savedTaskDraft = '';

/* --- Редактирование цели баллов --- */
function fitGoalEditInput() {
    const input = document.getElementById('max-score-input');
    const len = Math.max(3, String(input.value || '').length + 1);
    input.style.width = Math.min(len + 1, 14) + 'ch';
}

function toggleGoalEdit() {
    const input = document.getElementById('max-score-input');
    const displaySpan = document.getElementById('goal-display-text');
    const btn = document.getElementById('edit-goal-btn');

    if (!isGoalEditing) {
        isGoalEditing = true;
        displaySpan.style.display = 'none';
        input.classList.add('editing');
        btn.classList.add('active');
        fitGoalEditInput();
        input.focus();
        input.select();
    } else {
        lockGoalEdit();
    }
}

function lockGoalEdit() {
    const input = document.getElementById('max-score-input');
    const displaySpan = document.getElementById('goal-display-text');
    const btn = document.getElementById('edit-goal-btn');

    if (!isGoalEditing) return;
    isGoalEditing = false;

    let val = parseInt(input.value);
    if (isNaN(val) || val <= 0) {
        val = 10;
        input.value = val;
        changeGoal(val);
    }

    displaySpan.textContent = val;
    displaySpan.style.display = 'inline';
    input.classList.remove('editing');
    btn.classList.remove('active');
}

function handleGoalKey(event) {
    if (event.key === 'Enter' || event.key === 'Escape') {
        lockGoalEdit();
    }
}

/* --- Боковая плашка справа и нижняя панель задач --- */
function updateSidePanelLayout() {
    const mainEl = document.querySelector('.page-main');
    const shellEl = document.querySelector('.app-shell');
    if (!mainEl || !shellEl) return;

    const mainWidth = mainEl.clientWidth;
    const shellWidth = shellEl.offsetWidth;
    const shiftX = Math.max(0, (mainWidth - shellWidth) / 2);
    const panelWidth = Math.max(0, mainWidth - shellWidth - 24);

    document.documentElement.style.setProperty('--app-shift-x', `-${shiftX.toFixed(1)}px`);
    document.documentElement.style.setProperty('--side-panel-w', `${panelWidth.toFixed(1)}px`);
}

function triggerCardsInertia(isOpen) {
    const cards = document.querySelectorAll('.carousel-card');
    const cls = isOpen ? 'inertia-open' : 'inertia-close';
    cards.forEach(card => {
        card.classList.remove('inertia-open', 'inertia-close');
        void card.offsetWidth;
        card.classList.add(cls);
        const inner = card.querySelector('.card-tilt-inner');
        if (inner) {
            inner.addEventListener('animationend', () => {
                card.classList.remove('inertia-open', 'inertia-close');
            }, { once: true });
        }
    });
}

function toggleSideWindow() {
    const willOpen = !document.body.classList.contains('windows-open');
    if (willOpen) {
        updateSidePanelLayout();
    }
    const isOpen = document.body.classList.toggle('windows-open');
    const btn = document.getElementById('windows-btn');
    const panel = document.getElementById('side-windows-panel');
    if (btn) btn.classList.toggle('open', isOpen);
    if (panel) panel.setAttribute('aria-hidden', String(!isOpen));
    triggerCardsInertia(isOpen);
}

window.addEventListener('resize', () => {
    if (document.body.classList.contains('windows-open')) {
        updateSidePanelLayout();
    }
});

/* --- Плавающие окна --- */
let floatingWinZ = 500;
let floatingWinCount = 0;
let floatingDragState = null;
let taskbarDragState = null;
let sideBtnDragState = null;
const floatingWindows = [];

function syncTaskbarVisibility() {
    const taskbar = document.getElementById('bottom-taskbar');
    const hasWindows = floatingWindows.length > 0;
    document.body.classList.toggle('taskbar-open', hasWindows);
    if (taskbar) taskbar.setAttribute('aria-hidden', String(!hasWindows));
}

function syncTaskbarIndicators(focusedEntry = null) {
    floatingWindows.forEach(entry => {
        const isVisible = !entry.minimized;
        entry.item.classList.toggle('visible-win', isVisible);
        entry.item.classList.toggle('active', isVisible && entry === focusedEntry);
    });
}

function updateWindowMinTarget(entry) {
    const { win, item } = entry;
    if (!win || !item) return;
    const itemRect = item.getBoundingClientRect();
    const isMobile = window.innerWidth <= 860;
    const taskbarRestingCenterY = window.innerHeight - (isMobile ? 12 : 16) - 26;
    const wasTaskbarOpen = document.body.classList.contains('taskbar-open');
    const iconCenterX = itemRect.left + itemRect.width / 2;
    const iconCenterY = (wasTaskbarOpen && itemRect.height > 0 && itemRect.top < window.innerHeight)
        ? (itemRect.top + itemRect.height / 2)
        : taskbarRestingCenterY;
    const winCenterX = win.offsetLeft + win.offsetWidth / 2;
    const winCenterY = win.offsetTop + win.offsetHeight / 2;
    win.style.setProperty('--win-min-x', `${(iconCenterX - winCenterX).toFixed(1)}px`);
    win.style.setProperty('--win-min-y', `${(iconCenterY - winCenterY).toFixed(1)}px`);
}

function setActiveFloatingWindow(targetEntry) {
    if (targetEntry.minimized) {
        updateWindowMinTarget(targetEntry);
    }
    targetEntry.minimized = false;
    targetEntry.win.classList.remove('minimized');
    targetEntry.win.style.zIndex = ++floatingWinZ;
    syncTaskbarIndicators(targetEntry);
}

function minimizeFloatingWindow(targetEntry) {
    updateWindowMinTarget(targetEntry);
    targetEntry.minimized = true;
    targetEntry.win.classList.add('minimized');

    const visibleWindows = floatingWindows.filter(e => !e.minimized);
    const topVisible = visibleWindows.length > 0
        ? visibleWindows.reduce((top, cur) => Number(cur.win.style.zIndex) > Number(top.win.style.zIndex) ? cur : top)
        : null;
    syncTaskbarIndicators(topVisible);
}

function animateTaskbarLayout(taskbar, mutateFn, excludeItem = null) {
    if (!taskbar) {
        mutateFn();
        return;
    }
    const items = Array.from(taskbar.children);
    const beforeLeft = new Map();
    items.forEach(el => {
        if (el !== excludeItem) beforeLeft.set(el, el.getBoundingClientRect().left);
    });
    mutateFn();
    items.forEach(el => {
        if (el === excludeItem || !el.isConnected) return;
        const oldX = beforeLeft.get(el);
        if (oldX === undefined) return;
        const dx = oldX - el.getBoundingClientRect().left;
        if (Math.abs(dx) < 0.5) return;
        el.style.transition = 'none';
        el.style.transform = `translateX(${dx.toFixed(1)}px)`;
        void el.offsetWidth;
        el.style.transition = '';
        el.style.transform = '';
    });
}

function closeFloatingWindow(targetEntry) {
    targetEntry.win.remove();
    const taskbar = document.getElementById('bottom-taskbar');
    animateTaskbarLayout(taskbar, () => targetEntry.item.remove());
    const idx = floatingWindows.indexOf(targetEntry);
    if (idx !== -1) floatingWindows.splice(idx, 1);

    const visibleWindows = floatingWindows.filter(e => !e.minimized);
    const topVisible = visibleWindows.length > 0
        ? visibleWindows.reduce((top, cur) => Number(cur.win.style.zIndex) > Number(top.win.style.zIndex) ? cur : top)
        : null;
    if (topVisible) {
        setActiveFloatingWindow(topVisible);
    } else {
        syncTaskbarIndicators(null);
    }
    syncTaskbarVisibility();
}

function createFloatingWindow() {
    const win = document.createElement('div');
    win.className = 'floating-window';

    const offset = (floatingWinCount % 6) * 24;
    floatingWinCount++;
    const startLeft = Math.round(window.innerWidth / 2 - 210 + offset);
    const startTop = Math.round(window.innerHeight / 2 - 210 + offset);

    win.style.left = startLeft + 'px';
    win.style.top = startTop + 'px';

    const header = document.createElement('div');
    header.className = 'floating-win-header';

    const minBtn = document.createElement('button');
    minBtn.type = 'button';
    minBtn.className = 'floating-win-min';
    minBtn.title = 'Свернуть окно';
    minBtn.textContent = '—';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'floating-win-close';
    closeBtn.title = 'Закрыть окно';
    closeBtn.textContent = '✕';

    const bodyEl = document.createElement('div');
    bodyEl.className = 'floating-win-body';

    header.appendChild(minBtn);
    header.appendChild(closeBtn);
    win.appendChild(header);
    win.appendChild(bodyEl);

    const taskbarItem = document.createElement('button');
    taskbarItem.type = 'button';
    taskbarItem.className = 'taskbar-item';
    taskbarItem.title = `Окно ${floatingWinCount}`;
    taskbarItem.innerHTML = `
        <svg class="taskbar-item-icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="3"></rect>
            <line x1="3" y1="9" x2="21" y2="9"></line>
        </svg>
        <span class="taskbar-active-bar"></span>
    `;

    const entry = { win, item: taskbarItem, minimized: false };
    floatingWindows.push(entry);

    minBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    minBtn.onclick = () => minimizeFloatingWindow(entry);

    closeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    closeBtn.onclick = () => closeFloatingWindow(entry);

    win.addEventListener('pointerdown', () => {
        setActiveFloatingWindow(entry);
    });

    let suppressTaskbarClick = false;
    taskbarItem.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        suppressTaskbarClick = false;
        taskbarDragState = {
            entry,
            item: taskbarItem,
            startX: e.clientX,
            active: false,
            pointerOffsetFromCenter: 0,
            onSuppress: () => { suppressTaskbarClick = true; }
        };
    });

    taskbarItem.onclick = () => {
        if (suppressTaskbarClick) {
            suppressTaskbarClick = false;
            return;
        }
        setActiveFloatingWindow(entry);
    };

    function isNearWindowBorder(e) {
        const rect = win.getBoundingClientRect();
        const edge = 10;
        return (
            e.clientX - rect.left <= edge ||
            rect.right - e.clientX <= edge ||
            e.clientY - rect.top <= edge ||
            rect.bottom - e.clientY <= edge
        );
    }

    win.addEventListener('pointermove', (e) => {
        if (floatingDragState) return;
        if (e.target.closest('.floating-win-header, .floating-win-close, .floating-win-min')) {
            win.style.cursor = '';
            return;
        }
        win.style.cursor = isNearWindowBorder(e) ? 'grab' : '';
    });

    win.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('.floating-win-close, .floating-win-min')) return;
        const onHeader = !!e.target.closest('.floating-win-header');
        if (!onHeader && !isNearWindowBorder(e)) return;
        e.preventDefault();
        setActiveFloatingWindow(entry);
        win.classList.add('is-dragging');
        floatingDragState = {
            win,
            startX: e.clientX,
            startY: e.clientY,
            origLeft: win.offsetLeft,
            origTop: win.offsetTop
        };
    });

    const taskbar = document.getElementById('bottom-taskbar');
    animateTaskbarLayout(taskbar, () => {
        taskbar.appendChild(taskbarItem);
    }, taskbarItem);
    document.body.appendChild(win);

    syncTaskbarVisibility();
    win.style.transition = 'none';
    win.classList.add('minimized');
    updateWindowMinTarget(entry);
    void win.offsetWidth;
    win.style.transition = '';
    entry.minimized = true;
    setActiveFloatingWindow(entry);
}

document.addEventListener('pointermove', (e) => {
    if (floatingDragState) {
        const d = floatingDragState;
        const winW = d.win.offsetWidth || 420;
        const winH = d.win.offsetHeight || 420;
        const rawLeft = d.origLeft + (e.clientX - d.startX);
        const rawTop = d.origTop + (e.clientY - d.startY);
        const clampedLeft = Math.max(-(winW - 60), Math.min(window.innerWidth - 60, rawLeft));
        const clampedTop = Math.max(-(winH - 48), Math.min(window.innerHeight - 56, rawTop));
        d.win.style.left = clampedLeft + 'px';
        d.win.style.top = clampedTop + 'px';
    }
    if (taskbarDragState) {
        const td = taskbarDragState;
        const taskbar = document.getElementById('bottom-taskbar');
        if (!taskbar) return;
        if (!td.active) {
            if (Math.abs(e.clientX - td.startX) <= 5) return;
            td.active = true;
            td.onSuppress();
            const barRect = taskbar.getBoundingClientRect();
            const itemCenterInBar = td.item.offsetLeft + td.item.offsetWidth / 2;
            td.pointerOffsetFromCenter = e.clientX - (barRect.left + itemCenterInBar);
            td.item.classList.add('is-dragging');
        }
        const targetCenterX = e.clientX - td.pointerOffsetFromCenter;
        const prev = td.item.previousElementSibling;
        if (prev) {
            const prevRect = prev.getBoundingClientRect();
            if (targetCenterX < prevRect.left + prevRect.width / 2) {
                animateTaskbarLayout(taskbar, () => taskbar.insertBefore(td.item, prev), td.item);
            }
        }
        const next = td.item.nextElementSibling;
        if (next) {
            const nextRect = next.getBoundingClientRect();
            if (targetCenterX > nextRect.left + nextRect.width / 2) {
                animateTaskbarLayout(taskbar, () => taskbar.insertBefore(next, td.item), td.item);
            }
        }
        const barRectNow = taskbar.getBoundingClientRect();
        const currentLayoutCenterX = barRectNow.left + td.item.offsetLeft + td.item.offsetWidth / 2;
        td.item.style.transform = `translateX(${(targetCenterX - currentLayoutCenterX).toFixed(1)}px) scale(1.06)`;
    }
    if (sideBtnDragState) {
        const sd = sideBtnDragState;
        const container = sd.container;
        if (!sd.active) {
            if (Math.abs(e.clientY - sd.startY) <= 5) return;
            sd.active = true;
            sd.onSuppress();
            const contRect = container.getBoundingClientRect();
            const btnCenterInCont = sd.btn.offsetTop - container.scrollTop + sd.btn.offsetHeight / 2;
            sd.pointerOffsetFromCenter = e.clientY - (contRect.top + btnCenterInCont);
            sd.btn.classList.add('is-dragging');
        }
        const targetCenterY = e.clientY - sd.pointerOffsetFromCenter;
        const prev = sd.btn.previousElementSibling;
        if (prev) {
            const prevRect = prev.getBoundingClientRect();
            if (targetCenterY < prevRect.top + prevRect.height / 2) {
                animateSideButtonsLayout(container, () => container.insertBefore(sd.btn, prev), sd.btn);
            }
        }
        const next = sd.btn.nextElementSibling;
        if (next) {
            const nextRect = next.getBoundingClientRect();
            if (targetCenterY > nextRect.top + nextRect.height / 2) {
                animateSideButtonsLayout(container, () => container.insertBefore(next, sd.btn), sd.btn);
            }
        }
        const contRectNow = container.getBoundingClientRect();
        const currentLayoutCenterY = contRectNow.top + sd.btn.offsetTop - container.scrollTop + sd.btn.offsetHeight / 2;
        sd.btn.style.transform = `translateY(${(targetCenterY - currentLayoutCenterY).toFixed(1)}px) scale(1.02)`;
    }
});

function stopFloatingDrag() {
    if (floatingDragState && floatingDragState.win) {
        floatingDragState.win.classList.remove('is-dragging');
    }
    floatingDragState = null;
    if (taskbarDragState) {
        const td = taskbarDragState;
        td.item.classList.remove('is-dragging');
        td.item.style.transform = '';
        if (td.active) {
            const taskbar = document.getElementById('bottom-taskbar');
            if (taskbar) {
                const orderedItems = Array.from(taskbar.children);
                floatingWindows.sort((a, b) => orderedItems.indexOf(a.item) - orderedItems.indexOf(b.item));
            }
        }
        taskbarDragState = null;
    }
    if (sideBtnDragState) {
        const sd = sideBtnDragState;
        sd.btn.classList.remove('is-dragging');
        sd.btn.style.transform = '';
        sideBtnDragState = null;
    }
}
document.addEventListener('pointerup', stopFloatingDrag);
document.addEventListener('pointercancel', stopFloatingDrag);

/* --- Открытие и закрытие всплывающей панели --- */
function toggleCloudBox(forceClose = false) {
    const box = document.getElementById('cloud-box');
    const btn = document.getElementById('gear-btn');
    if (forceClose) {
        box.classList.remove('open');
        btn.classList.remove('open');
    } else {
        box.classList.toggle('open');
        btn.classList.toggle('open');
    }
}

document.addEventListener('pointerdown', (e) => {
    const box = document.getElementById('cloud-box');
    const btn = document.getElementById('gear-btn');
    if (!box || !box.classList.contains('open')) return;
    if (!box.contains(e.target) && (!btn || !btn.contains(e.target))) {
        toggleCloudBox(true);
    }
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        const box = document.getElementById('cloud-box');
        if (box && box.classList.contains('open')) {
            toggleCloudBox(true);
        }
    }
});

/* --- Календарные даты --- */
function getLocalDateStr(dateObj = new Date()) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function diffInDays(dateStr1, dateStr2) {
    const [y1, m1, d1] = dateStr1.split('-').map(Number);
    const [y2, m2, d2] = dateStr2.split('-').map(Number);
    const utc1 = Date.UTC(y1, m1 - 1, d1);
    const utc2 = Date.UTC(y2, m2 - 1, d2);
    return Math.round((utc2 - utc1) / (1000 * 60 * 60 * 24));
}

/* --- Набор карточек хомяков --- */
const hamsterCardsData = [
    { bg1: '#fff3cd', bg2: '#ffe69c', emoji: '🐹', title: 'Рыжик' },
    { bg1: '#d1e7dd', bg2: '#a3cfbb', emoji: '🌻', title: 'Семка' },
    { bg1: '#cfe2ff', bg2: '#9ec5fe', emoji: '💤', title: 'Соня' },
    { bg1: '#f8d7da', bg2: '#f1aeb5', emoji: '🍎', title: 'Пухляш' },
    { bg1: '#e2d9f3', bg2: '#c5b3e6', emoji: '⚡', title: 'Шустрик' },
    { bg1: '#ffe5d0', bg2: '#feb272', emoji: '🧀', title: 'Чизик' },
    { bg1: '#d3f9d8', bg2: '#8ce99a', emoji: '🍀', title: 'Лаки' }
];

const defaultDayTemplate = {
    goal: 30,
    tasks: [
        { title: 'Налить свежую воду в поилку', points: 10, completed: false },
        { title: 'Покормить хомяка семечками', points: 10, completed: false },
        { title: 'Погладить пушистые щечки', points: 10, completed: false }
    ]
};

const defaultState = {
    updatedAt: 0,
    currentSlide: 0,
    currentPeriod: 'day',
    lastOpenDate: getLocalDateStr(),
    streak: { baseCount: 0, lastCompletedDate: null },
    dailyCards: hamsterCardsData.map(() => structuredClone(defaultDayTemplate)),
    periodsData: {
        day: {
            label: 'Баллы дня',
            goal: 30,
            tasks: structuredClone(defaultDayTemplate.tasks)
        },
        week: {
            label: 'Баллы недели',
            goal: 210,
            tasks: []
        }
    }
};

function ensureDailyCards(stateObj) {
    const total = hamsterCardsData.length;
    if (!Array.isArray(stateObj.dailyCards) || stateObj.dailyCards.length !== total) {
        const legacyDay = stateObj.periodsData && stateObj.periodsData.day;
        const slideIdx = Number.isInteger(stateObj.currentSlide)
            ? ((stateObj.currentSlide % total) + total) % total
            : 0;
        stateObj.dailyCards = Array.from({ length: total }, (_, idx) => {
            if (idx === slideIdx && legacyDay && Array.isArray(legacyDay.tasks)) {
                return {
                    goal: typeof legacyDay.goal === 'number' ? legacyDay.goal : defaultDayTemplate.goal,
                    tasks: structuredClone(legacyDay.tasks)
                };
            }
            return structuredClone(defaultDayTemplate);
        });
    }
    return stateObj;
}

function normalizeCalendarRules(stateObj) {
    ensureDailyCards(stateObj);
    const today = getLocalDateStr();
    stateObj.lastOpenDate = today;
    if (stateObj.streak && stateObj.streak.lastCompletedDate) {
        const gap = diffInDays(stateObj.streak.lastCompletedDate, today);
        if (gap > 1 || gap < 0) {
            stateObj.streak.baseCount = 0;
            stateObj.streak.lastCompletedDate = null;
        }
    }
    return stateObj;
}

function getDayData(index = appState.currentSlide) {
    const total = hamsterCardsData.length;
    const raw = Number.isInteger(index) ? index : 0;
    const idx = ((raw % total) + total) % total;
    return appState.dailyCards[idx];
}

function getCurrentPeriodData() {
    if (appState.currentPeriod === 'day') {
        return getDayData(appState.currentSlide);
    }
    return appState.periodsData[appState.currentPeriod];
}

let appState = loadLocalState();

function loadLocalState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return structuredClone(defaultState);
        return normalizeCalendarRules(JSON.parse(raw));
    } catch (e) {
        return structuredClone(defaultState);
    }
}

function saveState(pushCloud = true) {
    appState.updatedAt = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));

    if (pushCloud) {
        schedulePushToCloud();
    }
}

/* --- Синхронизация --- */
function setCloudStatus(text, color = '#868e96', showDot = false) {
    const el = document.getElementById('cloud-indicator');
    const dot = document.getElementById('sync-dot');
    el.textContent = text;
    el.style.color = color;

    if (showDot) {
        dot.classList.add('visible');
        dot.style.backgroundColor = color;
    } else {
        dot.classList.remove('visible');
    }
}

function getCloudUrl() {
    return (localStorage.getItem(CLOUD_URL_KEY) || '').trim();
}

async function connectAndPullCloud() {
    const inputVal = document.getElementById('cloud-url-input').value.trim();
    if (!inputVal) {
        localStorage.removeItem(CLOUD_URL_KEY);
        setCloudStatus('Отключено', '#868e96', false);
        return;
    }
    localStorage.setItem(CLOUD_URL_KEY, inputVal);
    const ok = await pullFromCloud(true);
    if (ok) {
        setTimeout(() => toggleCloudBox(true), 600);
    }
}

async function pullFromCloud(uploadIfEmpty = false) {
    const url = getCloudUrl();
    if (!url) return false;

    setCloudStatus('Загрузка...', '#f59f00', true);
    try {
        const res = await fetch(url + '?t=' + Date.now());
        const cloudData = await res.json();

        if (cloudData && cloudData.periodsData) {
            appState = normalizeCalendarRules(cloudData);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
            updateCarouselUI();
            switchPeriod(appState.currentPeriod || 'day', false);
            setCloudStatus('Синхронизировано ✓', '#2ecc71', true);
            return true;
        } else if (uploadIfEmpty) {
            await pushToCloudNow();
            return true;
        } else {
            setCloudStatus('Нет данных', '#868e96', true);
            return true;
        }
    } catch (err) {
        setCloudStatus('Ошибка ссылки', '#e03131', true);
        return false;
    }
}

function schedulePushToCloud() {
    const url = getCloudUrl();
    if (!url) return;

    setCloudStatus('Сохранение...', '#f59f00', true);
    clearTimeout(syncTimeout);
    syncTimeout = setTimeout(pushToCloudNow, 700);
}

async function pushToCloudNow() {
    const url = getCloudUrl();
    if (!url) return;

    try {
        await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(appState)
        });
        setCloudStatus('Сохранено ✓', '#2ecc71', true);
    } catch (err) {
        setCloudStatus('Ошибка сохранения', '#e03131', true);
    }
}

/* --- Дуговая карусель с инерцией + 3D эффект наклона в стиле Steam --- */
const stage = document.getElementById('carousel-stage');
const dotsContainer = document.getElementById('slider-dots');
const weekdayEl = document.getElementById('carousel-weekday');
const WEEKDAYS_SHORT = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

const CAROUSEL_ARC_DESKTOP = [
    { d: 0.0, x: 0, y: 0,   scale: 1.00, rot: 0, opacity: 1.00 },
    { d: 1.0, x: 0, y: 130, scale: 0.66, rot: 0, opacity: 0.88 },
    { d: 2.0, x: 0, y: 198, scale: 0.40, rot: 0, opacity: 0.72 },
    { d: 3.0, x: 0, y: 236, scale: 0.22, rot: 0, opacity: 0.55 },
    { d: 3.5, x: 0, y: 256, scale: 0.12, rot: 0, opacity: 0.00 }
];

const CAROUSEL_ARC_MOBILE = [
    { d: 0.0, x: 0, y: 0,   scale: 1.00, rot: 0, opacity: 1.00 },
    { d: 1.0, x: 0, y: 74,  scale: 0.66, rot: 0, opacity: 0.88 },
    { d: 2.0, x: 0, y: 112, scale: 0.40, rot: 0, opacity: 0.72 },
    { d: 3.0, x: 0, y: 134, scale: 0.22, rot: 0, opacity: 0.55 },
    { d: 3.5, x: 0, y: 144, scale: 0.12, rot: 0, opacity: 0.00 }
];

const carouselPhysics = {
    pos: 0,
    vel: 0,
    driveVel: 0,
    mode: 'idle',
    snapTarget: 0,
    fanProgress: 0,
    fanTarget: 0,
    weekOrder: [0, 1, 2, 3, 4, 5, 6],
    weekCurrentPoses: null,
    weekSwapActive: false,
    lastFrameTime: 0,
    rafId: null,
    lastStepTime: 0,
    lastStepDir: 0,
    stepStreak: 0,
    wheelAccum: 0,
    lastWheelTime: 0
};

function isCarouselLocked() {
    return appState.currentPeriod === 'week' || carouselPhysics.fanTarget === 1;
}

function getWrappedIndex(rawIndex, total = hamsterCardsData.length) {
    return ((rawIndex % total) + total) % total;
}

function getWeekSlotPose(slotIndex, isMobile) {
    const stepY = isMobile ? 16 : 44;
    return {
        x: 0,
        y: (slotIndex - 3) * stepY,
        scale: 1.00,
        rot: 0,
        opacity: 1.0,
        zIndex: 10 + slotIndex
    };
}

function getWeekStackTransform(cardIndex, isMobile) {
    if (carouselPhysics.weekSwapActive && carouselPhysics.weekCurrentPoses && carouselPhysics.weekCurrentPoses[cardIndex]) {
        return carouselPhysics.weekCurrentPoses[cardIndex];
    }
    const slotIndex = carouselPhysics.weekOrder.indexOf(cardIndex);
    return getWeekSlotPose(slotIndex === -1 ? cardIndex : slotIndex, isMobile);
}

function swapWeekBottomCard(clickedCardIndex) {
    const p = carouselPhysics;
    const bottomSlot = p.weekOrder.length - 1;
    const slotIdx = p.weekOrder.indexOf(clickedCardIndex);
    if (slotIdx === -1 || slotIdx === bottomSlot) return;

    const isMobile = window.innerWidth <= 860;
    if (!p.weekCurrentPoses) {
        p.weekCurrentPoses = hamsterCardsData.map((_, i) => {
            const s = p.weekOrder.indexOf(i);
            return { ...getWeekSlotPose(s, isMobile) };
        });
    }

    const prevBottomCard = p.weekOrder[bottomSlot];
    p.weekOrder[bottomSlot] = clickedCardIndex;
    p.weekOrder[slotIdx] = prevBottomCard;

    // Выбранная карта плавно выходит на передний нижний слой, а прежняя уходит в её слот
    p.weekCurrentPoses[clickedCardIndex].zIndex = 24;
    p.weekCurrentPoses[prevBottomCard].zIndex = 10 + slotIdx;

    p.pos = clickedCardIndex;
    p.snapTarget = clickedCardIndex;
    appState.currentSlide = clickedCardIndex;

    p.weekSwapActive = true;
    startCarouselLoop();
    saveState(true);
}

function getArcTransform(diff, isMobile) {
    const table = isMobile ? CAROUSEL_ARC_MOBILE : CAROUSEL_ARC_DESKTOP;
    const absDiff = Math.abs(diff);
    const sign = diff < 0 ? -1 : 1;

    let a = table[table.length - 1];
    let b = a;
    let t = 0;

    for (let i = 0; i < table.length - 1; i++) {
        if (absDiff <= table[i + 1].d) {
            a = table[i];
            b = table[i + 1];
            const span = b.d - a.d;
            t = span > 0 ? (absDiff - a.d) / span : 0;
            break;
        }
    }

    return {
        x: a.x + (b.x - a.x) * t,
        y: sign * (a.y + (b.y - a.y) * t),
        scale: a.scale + (b.scale - a.scale) * t,
        rot: sign * (a.rot + (b.rot - a.rot) * t),
        opacity: a.opacity + (b.opacity - a.opacity) * t,
        zIndex: Math.max(1, Math.round(100 - absDiff * 25))
    };
}

function attachSteamTilt(cardEl, innerEl, glareEl, index) {
    cardEl.addEventListener('mousemove', (e) => {
        const isTransitioning = carouselPhysics.fanProgress > 0.05 && carouselPhysics.fanProgress < 0.95;
        if (isTransitioning || carouselPhysics.mode === 'spin' || Math.abs(carouselPhysics.vel) > 0.35) return;

        const rect = cardEl.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        const normX = (x / rect.width) * 2 - 1;
        const normY = (y / rect.height) * 2 - 1;

        const inWeek = carouselPhysics.fanProgress >= 0.95;
        const isActive = !inWeek && (index === appState.currentSlide);
        const maxDeg = isActive ? 16 : 11;
        const scaleAmt = inWeek ? 1.04 : (isActive ? 1.09 : 1.05);

        const rotateY = normX * maxDeg;
        const rotateX = -normY * maxDeg;

        const liftY = inWeek ? 'translateY(-10px) ' : '';
        innerEl.classList.add('is-tilting');
        innerEl.style.transform = `${liftY}scale(${scaleAmt}) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg)`;

        const glareX = ((x / rect.width) * 100).toFixed(1);
        const glareY = ((y / rect.height) * 100).toFixed(1);
        glareEl.style.background = `radial-gradient(circle at ${glareX}% ${glareY}%, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0.14) 42%, rgba(255,255,255,0) 70%)`;
    });

    cardEl.addEventListener('mouseleave', () => {
        resetCardTilt(innerEl);
    });
}

function resetCardTilt(innerEl) {
    innerEl.classList.remove('is-tilting');
    innerEl.style.transform = '';
}

function attachArrowHold(btn, direction) {
    if (!btn) return;
    let holdDelay = null;
    let holdInterval = null;

    const stopHold = () => {
        clearTimeout(holdDelay);
        clearInterval(holdInterval);
        holdDelay = null;
        holdInterval = null;
    };

    btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        stopHold();
        changeSlide(direction);
        holdDelay = setTimeout(() => {
            changeSlide(direction);
            holdInterval = setInterval(() => changeSlide(direction), 90);
        }, 220);
    });

    btn.addEventListener('pointerup', stopHold);
    btn.addEventListener('pointerleave', stopHold);
    btn.addEventListener('pointercancel', stopHold);
    btn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            changeSlide(direction);
        }
    });
}

function initCarousel() {
    stage.innerHTML = '';
    dotsContainer.innerHTML = '';

    hamsterCardsData.forEach((item, index) => {
        const card = document.createElement('div');
        card.className = 'carousel-card';
        card.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            if (isCarouselLocked()) {
                swapWeekBottomCard(index);
                return;
            }
            const activeIdx = getWrappedIndex(Math.round(carouselPhysics.pos));
            if (index !== activeIdx) goToSlide(index);
        });

        const inner = document.createElement('div');
        inner.className = 'card-tilt-inner';

        if (item.image) {
            const img = document.createElement('img');
            img.src = item.image;
            img.alt = item.title || `Хомяк ${index + 1}`;
            inner.appendChild(img);
        } else {
            const art = document.createElement('div');
            art.className = 'hamster-card-art';
            art.style.background = `linear-gradient(135deg, ${item.bg1}, ${item.bg2})`;
            art.innerHTML = `<span class="hamster-emoji">${item.emoji}</span><span class="hamster-name">${item.title}</span>`;
            inner.appendChild(art);
        }

        const glare = document.createElement('div');
        glare.className = 'card-glare';

        inner.appendChild(glare);
        card.appendChild(inner);
        stage.appendChild(card);

        attachSteamTilt(card, inner, glare, index);

        const dot = document.createElement('div');
        dot.className = 'dot';
        dot.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            goToSlide(index);
        });
        dotsContainer.appendChild(dot);
    });

    attachArrowHold(document.getElementById('arrow-up-btn'), -1);
    attachArrowHold(document.getElementById('arrow-down-btn'), 1);

    const wrapper = document.getElementById('carousel-wrapper');
    wrapper.addEventListener('wheel', (e) => {
        if (isCarouselLocked()) return;
        e.preventDefault();
        if (e.deltaY === 0) return;

        const now = performance.now();
        if (now - carouselPhysics.lastWheelTime > 220 || Math.sign(e.deltaY) !== Math.sign(carouselPhysics.wheelAccum)) {
            carouselPhysics.wheelAccum = 0;
        }
        carouselPhysics.lastWheelTime = now;

        if (Math.abs(e.deltaY) >= 40) {
            carouselPhysics.wheelAccum = 0;
            changeSlide(e.deltaY > 0 ? 1 : -1);
        } else {
            carouselPhysics.wheelAccum += e.deltaY;
            if (Math.abs(carouselPhysics.wheelAccum) >= 75) {
                const dir = carouselPhysics.wheelAccum > 0 ? 1 : -1;
                carouselPhysics.wheelAccum -= dir * 75;
                changeSlide(dir);
            }
        }
    }, { passive: false });

    window.addEventListener('resize', renderCarouselFrame);

    if (weekdayEl) {
        weekdayEl.addEventListener('focus', () => {
            weekdayEl.select();
        });

        weekdayEl.addEventListener('input', () => {
            if (weekdayEl.value.length > 2) {
                weekdayEl.value = weekdayEl.value.slice(0, 2);
            }
            const val = weekdayEl.value.trim().toLowerCase();
            if (val.length === 2) {
                const targetIdx = WEEKDAYS_SHORT.indexOf(val);
                if (targetIdx !== -1) {
                    weekdayEl.value = WEEKDAYS_SHORT[targetIdx];
                    weekdayEl.blur();
                    goToSlideTopToBottom(targetIdx);
                }
            }
        });

        weekdayEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                const val = weekdayEl.value.trim().toLowerCase();
                const targetIdx = WEEKDAYS_SHORT.indexOf(val);
                if (targetIdx !== -1) {
                    weekdayEl.value = WEEKDAYS_SHORT[targetIdx];
                    goToSlideTopToBottom(targetIdx);
                } else {
                    weekdayEl.value = WEEKDAYS_SHORT[appState.currentSlide] || '';
                }
                weekdayEl.blur();
            } else if (e.key === 'Escape') {
                weekdayEl.value = WEEKDAYS_SHORT[appState.currentSlide] || '';
                weekdayEl.blur();
            }
        });

        weekdayEl.addEventListener('blur', () => {
            const val = weekdayEl.value.trim().toLowerCase();
            if (WEEKDAYS_SHORT.indexOf(val) === -1) {
                weekdayEl.value = WEEKDAYS_SHORT[appState.currentSlide] || '';
            }
        });
    }

    updateCarouselUI();
}

function renderCarouselFrame() {
    const cards = stage.querySelectorAll('.carousel-card');
    const dots = dotsContainer.querySelectorAll('.dot');
    const total = cards.length;
    if (!total) return;

    const isMobile = window.innerWidth <= 860;
    const normPos = ((carouselPhysics.pos % total) + total) % total;
    const activeIndex = getWrappedIndex(Math.round(carouselPhysics.pos), total);
    const isMovingFast = carouselPhysics.mode === 'spin' || Math.abs(carouselPhysics.vel) > 0.35;

    if (activeIndex !== appState.currentSlide) {
        appState.currentSlide = activeIndex;
        if (appState.currentPeriod === 'day') {
            lockGoalEdit();
            const dayData = getDayData(activeIndex);
            document.getElementById('max-score-input').value = dayData.goal;
            document.getElementById('goal-display-text').textContent = dayData.goal;
            renderTasks(false, true);
        }
    }

    const fanT = carouselPhysics.fanProgress;
    const isWeekActive = fanT > 0.001;

    cards.forEach((card, index) => {
        let diff = index - normPos;
        if (diff > total / 2) diff -= total;
        if (diff < -total / 2) diff += total;

        const absDiff = Math.abs(diff);
        const arcPose = getArcTransform(diff, isMobile);
        let pose = arcPose;

        if (isWeekActive) {
            const weekPose = getWeekStackTransform(index, isMobile);
            pose = {
                x: arcPose.x + (weekPose.x - arcPose.x) * fanT,
                y: arcPose.y + (weekPose.y - arcPose.y) * fanT,
                scale: arcPose.scale + (weekPose.scale - arcPose.scale) * fanT,
                rot: arcPose.rot + (weekPose.rot - arcPose.rot) * fanT,
                opacity: arcPose.opacity + (weekPose.opacity - arcPose.opacity) * fanT,
                zIndex: fanT > 0.5 ? weekPose.zIndex : arcPose.zIndex
            };
        }

        card.style.transform = `translate(${pose.x.toFixed(2)}px, ${pose.y.toFixed(2)}px) scale(${pose.scale.toFixed(4)}) rotate(${pose.rot.toFixed(2)}deg)`;
        card.style.opacity = pose.opacity.toFixed(3);
        card.style.zIndex = pose.zIndex;
        card.style.pointerEvents = pose.opacity <= 0.02 ? 'none' : 'auto';
        card.classList.toggle('pos-0', (!isWeekActive && absDiff < 0.45) || (isWeekActive && index === carouselPhysics.weekOrder[total - 1]));

        if (isMovingFast || (isWeekActive && fanT < 0.95)) {
            const inner = card.querySelector('.card-tilt-inner');
            if (inner && inner.classList.contains('is-tilting')) {
                resetCardTilt(inner);
            }
        }
    });

    dots.forEach((dot, idx) => {
        dot.classList.toggle('active', idx === activeIndex);
    });
    if (weekdayEl && document.activeElement !== weekdayEl) {
        const nextLabel = WEEKDAYS_SHORT[activeIndex] || '';
        if (weekdayEl.value !== nextLabel) {
            weekdayEl.value = nextLabel;
            weekdayEl.classList.remove('weekday-swap');
            void weekdayEl.offsetWidth;
            weekdayEl.classList.add('weekday-swap');
        }
    }
}

function updateCarouselUI() {
    const total = hamsterCardsData.length;
    if (!total) return;

    let current = Number.isInteger(appState.currentSlide) ? appState.currentSlide : 0;
    current = getWrappedIndex(current, total);
    appState.currentSlide = current;

    if (carouselPhysics.rafId !== null) {
        cancelAnimationFrame(carouselPhysics.rafId);
        carouselPhysics.rafId = null;
    }
    carouselPhysics.pos = current;
    carouselPhysics.snapTarget = current;
    carouselPhysics.vel = 0;
    carouselPhysics.driveVel = 0;
    carouselPhysics.mode = 'idle';

    renderCarouselFrame();
}

function kickSnapVelocity(diff) {
    const omega = 7.5;
    const rawKick = 0.72 * omega * diff;
    const kick = Math.max(-14.0, Math.min(14.0, rawKick));
    if (Math.sign(carouselPhysics.vel) !== Math.sign(diff) || Math.abs(carouselPhysics.vel) < Math.abs(kick)) {
        carouselPhysics.vel = kick;
    }
}

function startCarouselLoop() {
    if (carouselPhysics.rafId !== null) return;
    const now = performance.now();
    carouselPhysics.lastFrameTime = now - 12;
    stepCarouselAnimation(now);
}

function stepCarouselAnimation(now) {
    const rawDt = (now - carouselPhysics.lastFrameTime) / 1000;
    carouselPhysics.lastFrameTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.04);

    const p = carouselPhysics;

    if (Math.abs(p.fanTarget - p.fanProgress) > 0.001) {
        p.fanProgress += (p.fanTarget - p.fanProgress) * (1 - Math.exp(-5.5 * dt));
        if (Math.abs(p.fanTarget - p.fanProgress) <= 0.002) {
            p.fanProgress = p.fanTarget;
        }
    } else {
        p.fanProgress = p.fanTarget;
    }

    if (p.mode === 'spin') {
        const timeSinceInput = now - p.lastStepTime;
        if (timeSinceInput < 120) {
            const accelRate = 2.6;
            p.vel += (p.driveVel - p.vel) * (1 - Math.exp(-accelRate * dt));
        } else {
            p.driveVel = 0;
            const friction = 0.85;
            p.vel *= Math.exp(-friction * dt);

            if (Math.abs(p.vel) < 0.55) {
                const omega = 7.5;
                if (p.vel > 0.03) {
                    p.snapTarget = Math.ceil(p.pos + p.vel / omega);
                } else if (p.vel < -0.03) {
                    p.snapTarget = Math.floor(p.pos + p.vel / omega);
                } else {
                    p.snapTarget = Math.round(p.pos);
                }
                p.mode = 'snap';
            }
        }
        p.pos += p.vel * dt;
    } else if (p.mode === 'snap') {
        const stiffness = 56.25;
        const damping = 15;
        const diff = p.snapTarget - p.pos;
        const accel = stiffness * diff - damping * p.vel;
        p.vel += accel * dt;
        p.pos += p.vel * dt;

        if (Math.abs(p.snapTarget - p.pos) < 0.002 && Math.abs(p.vel) < 0.008) {
            p.pos = getWrappedIndex(p.snapTarget);
            p.snapTarget = p.pos;
            p.vel = 0;
            p.driveVel = 0;
            p.mode = 'idle';
            saveState(true);
        }
    }

    if (p.weekSwapActive && p.weekCurrentPoses) {
        const isMobile = window.innerWidth <= 860;
        const factor = 1 - Math.exp(-6.2 * dt);
        let allSettled = true;

        for (let i = 0; i < hamsterCardsData.length; i++) {
            const slotIdx = p.weekOrder.indexOf(i);
            const targetPose = getWeekSlotPose(slotIdx, isMobile);
            const cur = p.weekCurrentPoses[i];

            cur.x += (targetPose.x - cur.x) * factor;
            cur.y += (targetPose.y - cur.y) * factor;
            cur.scale += (targetPose.scale - cur.scale) * factor;
            cur.rot += (targetPose.rot - cur.rot) * factor;

            if (
                Math.abs(targetPose.x - cur.x) > 0.25 ||
                Math.abs(targetPose.y - cur.y) > 0.25 ||
                Math.abs(targetPose.scale - cur.scale) > 0.002 ||
                Math.abs(targetPose.rot - cur.rot) > 0.15
            ) {
                allSettled = false;
            } else {
                cur.x = targetPose.x;
                cur.y = targetPose.y;
                cur.scale = targetPose.scale;
                cur.rot = targetPose.rot;
                cur.zIndex = targetPose.zIndex;
            }
        }

        if (allSettled) {
            p.weekSwapActive = false;
            p.weekCurrentPoses = null;
        }
    }

    renderCarouselFrame();

    if (p.mode === 'idle' && p.fanProgress === p.fanTarget && !p.weekSwapActive) {
        p.rafId = null;
        return;
    }
    p.rafId = requestAnimationFrame(stepCarouselAnimation);
}

function changeSlide(direction) {
    if (isCarouselLocked()) return;
    const p = carouselPhysics;
    const now = performance.now();
    const dtInput = now - p.lastStepTime;
    const isRapidSameDir = (direction === p.lastStepDir) && (dtInput < 190);

    if (isRapidSameDir) {
        p.stepStreak += 1;
    } else {
        p.stepStreak = 1;
        if (direction !== p.lastStepDir && p.mode === 'spin') {
            p.driveVel = direction * 4.5;
        }
    }

    p.lastStepTime = now;
    p.lastStepDir = direction;

    const MAX_DRIVE_VEL = 34.0;

    if (p.stepStreak >= 3 || (p.mode === 'spin' && direction === p.lastStepDir) || Math.abs(p.vel) >= 3.2) {
        p.mode = 'spin';
        if (Math.abs(p.driveVel) < 4.0 || Math.sign(p.driveVel) !== direction) {
            p.driveVel = direction * Math.max(Math.abs(p.vel) + 1.5, 4.2);
        } else {
            p.driveVel = Math.max(-MAX_DRIVE_VEL, Math.min(MAX_DRIVE_VEL, p.driveVel + direction * 1.25));
        }
    } else {
        const base = (p.mode === 'snap') ? p.snapTarget : Math.round(p.pos);
        p.snapTarget = base + direction;
        p.driveVel = 0;
        p.mode = 'snap';
        kickSnapVelocity(p.snapTarget - p.pos);
    }

    startCarouselLoop();
}

function goToSlideTopToBottom(index) {
    if (isCarouselLocked()) return;
    const total = hamsterCardsData.length;
    const target = getWrappedIndex(index, total);
    const curMod = getWrappedIndex(Math.round(carouselPhysics.pos), total);
    const steps = (target - curMod + total) % total;
    if (steps === 0) return;

    carouselPhysics.stepStreak = 0;
    carouselPhysics.driveVel = 0;
    carouselPhysics.snapTarget = Math.round(carouselPhysics.pos) + steps;
    carouselPhysics.mode = 'snap';
    kickSnapVelocity(carouselPhysics.snapTarget - carouselPhysics.pos);
    startCarouselLoop();
}

function goToSlide(index) {
    if (isCarouselLocked()) return;
    const total = hamsterCardsData.length;
    const target = getWrappedIndex(index, total);
    const curMod = getWrappedIndex(Math.round(carouselPhysics.pos), total);
    let diff = (target - curMod + total) % total;
    if (diff > total / 2) diff -= total;

    carouselPhysics.stepStreak = 0;
    carouselPhysics.driveVel = 0;
    carouselPhysics.snapTarget = Math.round(carouselPhysics.pos) + diff;
    carouselPhysics.mode = 'snap';
    kickSnapVelocity(carouselPhysics.snapTarget - carouselPhysics.pos);
    startCarouselLoop();
}

/* --- Огонек ударного режима: загорается по набору дневной нормы баллов --- */
function updateStreakFlame(shouldSave = true) {
    const today = getLocalDateStr();
    const badge = document.getElementById('streak-badge');
    const countEl = document.getElementById('streak-count');

    const goalReached = appState.dailyCards.some(dayData => {
        const dayScore = dayData.tasks.reduce((sum, task) => {
            return task.completed ? sum + task.points : sum;
        }, 0);
        return dayData.goal > 0 && dayScore >= dayData.goal;
    });

    if (goalReached) {
        let totalStreak = appState.streak.baseCount;
        if (appState.streak.lastCompletedDate !== today) {
            totalStreak = appState.streak.baseCount + 1;
            appState.streak.baseCount = totalStreak;
            appState.streak.lastCompletedDate = today;
        }

        badge.classList.add('lit');
        countEl.textContent = totalStreak;
    } else {
        if (appState.streak.lastCompletedDate === today) {
            appState.streak.baseCount = Math.max(0, appState.streak.baseCount - 1);
            if (appState.streak.baseCount > 0) {
                const yesterday = new Date();
                yesterday.setDate(yesterday.getDate() - 1);
                appState.streak.lastCompletedDate = getLocalDateStr(yesterday);
            } else {
                appState.streak.lastCompletedDate = null;
            }
        }

        badge.classList.remove('lit');
        countEl.textContent = appState.streak.baseCount;
    }

    if (shouldSave) saveState(true);
}

/* --- Задания и вкладки --- */
function switchPeriod(period, shouldSave = false) {
    if (period !== 'day' && period !== 'week') {
        period = 'day';
    }
    lockGoalEdit();
    appState.currentPeriod = period;

    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    document.getElementById('tab-' + period).classList.add('active');

    const labelData = appState.periodsData[period];
    const data = getCurrentPeriodData();
    const goal = period === 'week' ? getWeeklyDailyGoal() : data.goal;

    document.getElementById('period-label').textContent = labelData.label;
    document.getElementById('max-score-input').value = goal;
    document.getElementById('goal-display-text').textContent = goal;
    document.getElementById('edit-goal-btn').style.display = period === 'week' ? 'none' : 'flex';
    if (!isSearchMode) {
        document.getElementById('task-input').placeholder = period === 'week'
            ? 'Общее задание недели...'
            : 'Новое задание дня...';
    }

    const leftPanel = document.querySelector('.left-panel');
    if (leftPanel) {
        leftPanel.classList.toggle('week-fan-mode', period === 'week');
    }
    if (period === 'week') {
        if (weekdayEl) weekdayEl.blur();
        const activeIdx = getWrappedIndex(Math.round(carouselPhysics.pos));
        carouselPhysics.pos = activeIdx;
        carouselPhysics.snapTarget = activeIdx;
        carouselPhysics.vel = 0;
        carouselPhysics.driveVel = 0;
        carouselPhysics.mode = 'idle';
        appState.currentSlide = activeIdx;

        const bottomSlot = carouselPhysics.weekOrder.length - 1;
        const curSlot = carouselPhysics.weekOrder.indexOf(activeIdx);
        if (curSlot !== -1 && curSlot !== bottomSlot) {
            const prevBottom = carouselPhysics.weekOrder[bottomSlot];
            carouselPhysics.weekOrder[bottomSlot] = activeIdx;
            carouselPhysics.weekOrder[curSlot] = prevBottom;
        }
        carouselPhysics.weekCurrentPoses = null;
        carouselPhysics.weekSwapActive = false;
        carouselPhysics.fanTarget = 1;
    } else {
        carouselPhysics.fanTarget = 0;
    }
    startCarouselLoop();

    renderTasks(shouldSave, true);
}

function renderTasks(shouldSave = true, animateSwap = false) {
    const list = document.getElementById('tasks-list');
    list.innerHTML = '';

    if (animateSwap) {
        list.classList.remove('tasks-swap');
        void list.offsetWidth;
        list.classList.add('tasks-swap');
    }

    const tasks = getCurrentPeriodData().tasks;
    const activeFilter = isSearchMode ? searchQuery.trim().toLowerCase() : '';
    let renderedCount = 0;

    tasks.forEach((task, index) => {
        if (activeFilter && !String(task.title || '').toLowerCase().includes(activeFilter)) {
            return;
        }
        renderedCount++;
        const card = document.createElement('div');
        card.className = 'task-card'
            + (task.isWeekly ? ' weekly-task' : '')
            + (task.completed ? ' completed' : '');
        card.onclick = () => {
            if (suppressTaskClick) return;
            toggleTask(index);
        };
        if (!activeFilter) {
            card.addEventListener('pointerdown', (e) => startTaskDrag(e, card, index));
        }

        const titleSpan = document.createElement('span');
        titleSpan.className = 'task-title';
        titleSpan.textContent = task.title;

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'task-actions';

        if (task.isWeekly) {
            const star = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            star.setAttribute('class', 'task-weekly-star');
            star.setAttribute('viewBox', '0 0 24 24');
            star.setAttribute('title', 'Общее задание недели');
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', 'M12 2.5l2.93 5.94 6.56.95-4.74 4.62 1.12 6.53L12 17.45l-5.87 3.09 1.12-6.53L2.51 9.39l6.56-.95L12 2.5z');
            star.appendChild(path);
            actionsDiv.appendChild(star);
        }

        const rewardSpan = document.createElement('span');
        rewardSpan.className = 'task-reward';
        rewardSpan.textContent = `+${task.points} баллов`;

        const delBtn = document.createElement('button');
        delBtn.className = 'delete-btn';
        delBtn.title = 'Удалить';
        delBtn.textContent = '✕';
        delBtn.onclick = (e) => {
            e.stopPropagation();
            deleteTask(index);
        };

        actionsDiv.appendChild(rewardSpan);
        actionsDiv.appendChild(delBtn);
        card.appendChild(titleSpan);
        card.appendChild(actionsDiv);
        list.appendChild(card);
    });

    if (activeFilter && renderedCount === 0) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'tasks-empty';
        emptyEl.textContent = 'Ничего не найдено';
        list.appendChild(emptyEl);
    }

    updateProgress(animateSwap);
    updateStreakFlame(shouldSave);
}

function getWeeklyDailyScore() {
    return appState.dailyCards.reduce((weekSum, dayData) => {
        return weekSum + dayData.tasks.reduce((sum, task) => {
            return task.completed ? sum + task.points : sum;
        }, 0);
    }, 0);
}

function getWeeklyDailyGoal() {
    return appState.dailyCards.reduce((sum, dayData) => {
        return sum + (parseInt(dayData.goal) || 0);
    }, 0);
}

function updateProgress(animateSwap = false) {
    const data = getCurrentPeriodData();
    let currentScore = data.tasks.reduce((sum, task) => {
        return task.completed ? sum + task.points : sum;
    }, 0);
    const goal = appState.currentPeriod === 'week' ? getWeeklyDailyGoal() : data.goal;

    if (appState.currentPeriod === 'week') {
        currentScore += getWeeklyDailyScore();
        document.getElementById('max-score-input').value = goal;
        document.getElementById('goal-display-text').textContent = goal;
    }

    document.getElementById('current-score').textContent = currentScore;

    if (animateSwap) {
        const scoreEl = document.querySelector('.score-fraction');
        if (scoreEl) {
            scoreEl.classList.remove('score-swap');
            void scoreEl.offsetWidth;
            scoreEl.classList.add('score-swap');
        }
    }

    let percentage = 0;
    if (goal > 0) {
        percentage = Math.min((currentScore / goal) * 100, 100);
    }
    document.getElementById('progress-fill').style.width = percentage + '%';
}

function changeGoal(val) {
    const parsed = parseInt(val) || 0;
    getCurrentPeriodData().goal = parsed;
    document.getElementById('goal-display-text').textContent = parsed;
    fitGoalEditInput();
    updateProgress();
    updateStreakFlame(true);
}

let taskDragState = null;
let suppressTaskClick = false;

function startTaskDrag(e, card, index) {
    if (e.button !== 0) return;
    if (e.target.closest('.delete-btn')) return;

    taskDragState = {
        card,
        fromIndex: index,
        startX: e.clientX,
        startY: e.clientY,
        rect: card.getBoundingClientRect(),
        active: false,
        placeholder: null
    };
}

document.addEventListener('pointermove', (e) => {
    if (!taskDragState) return;
    const list = document.getElementById('tasks-list');
    const d = taskDragState;

    if (!d.active) {
        if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return;
        d.active = true;

        const placeholder = document.createElement('div');
        placeholder.className = 'task-placeholder';
        placeholder.style.height = d.rect.height + 'px';
        d.placeholder = placeholder;

        list.insertBefore(placeholder, d.card);
        document.body.appendChild(d.card);

        d.card.classList.add('is-dragging');
        d.card.style.left = d.rect.left + 'px';
        d.card.style.top = d.rect.top + 'px';
        d.card.style.width = d.rect.width + 'px';
        d.card.style.height = d.rect.height + 'px';
    }

    const deltaY = e.clientY - d.startY;
    d.card.style.top = (d.rect.top + deltaY) + 'px';

    const listRect = list.getBoundingClientRect();
    if (e.clientY < listRect.top + 36) {
        list.scrollTop -= 8;
    } else if (e.clientY > listRect.bottom - 36) {
        list.scrollTop += 8;
    }

    const dragCenterY = d.rect.top + deltaY + d.rect.height / 2;
    const siblings = Array.from(list.querySelectorAll('.task-card'));
    let insertTarget = null;
    for (const sib of siblings) {
        const sRect = sib.getBoundingClientRect();
        if (dragCenterY < sRect.top + sRect.height / 2) {
            insertTarget = sib;
            break;
        }
    }
    if (insertTarget) {
        if (d.placeholder.nextSibling !== insertTarget) {
            list.insertBefore(d.placeholder, insertTarget);
        }
    } else if (d.placeholder.nextSibling !== null) {
        list.appendChild(d.placeholder);
    }
});

function finishTaskDrag() {
    if (!taskDragState) return;
    const d = taskDragState;
    taskDragState = null;
    if (!d.active) return;

    const list = document.getElementById('tasks-list');
    let toIndex = 0;
    for (const child of list.children) {
        if (child === d.placeholder) break;
        if (child.classList.contains('task-card')) toIndex++;
    }

    d.card.remove();
    d.placeholder.remove();

    const tasks = getCurrentPeriodData().tasks;
    const [moved] = tasks.splice(d.fromIndex, 1);
    const completedCount = tasks.filter(t => t.completed).length;

    if (moved.completed) {
        toIndex = Math.max(0, Math.min(toIndex, completedCount));
    } else {
        toIndex = Math.max(completedCount, Math.min(toIndex, tasks.length));
    }

    tasks.splice(toIndex, 0, moved);
    if (moved.isWeekly && !moved.completed) {
        moved.demoted = tasks.slice(0, toIndex).some(t => !t.completed && !t.isWeekly);
    }

    const changed = d.fromIndex !== toIndex;

    suppressTaskClick = true;
    setTimeout(() => { suppressTaskClick = false; }, 0);
    renderTasks(changed);
}

document.addEventListener('pointerup', finishTaskDrag);
document.addEventListener('pointercancel', finishTaskDrag);

function toggleTask(index) {
    const tasks = getCurrentPeriodData().tasks;
    const [task] = tasks.splice(index, 1);
    task.completed = !task.completed;

    if (task.completed) {
        tasks.unshift(task);
    } else if (task.isWeekly && task.demoted) {
        tasks.push(task);
    } else {
        let insertIdx = 0;
        while (insertIdx < tasks.length && tasks[insertIdx].completed) {
            insertIdx++;
        }
        if (!task.isWeekly) {
            while (insertIdx < tasks.length && tasks[insertIdx].isWeekly && !tasks[insertIdx].demoted) {
                insertIdx++;
            }
        }
        tasks.splice(insertIdx, 0, task);
    }

    renderTasks(true);
}

function deleteTask(index) {
    getCurrentPeriodData().tasks.splice(index, 1);
    renderTasks(true);
}

function setSearchMode(enabled, { keepValue = false } = {}) {
    const input = document.getElementById('task-input');
    const searchBtn = document.getElementById('search-btn');
    if (!input) return;

    if (enabled === isSearchMode) return;
    isSearchMode = enabled;

    if (isSearchMode) {
        savedTaskDraft = input.value;
        input.value = searchQuery;
        input.placeholder = 'Поиск...';
        input.classList.add('search-active');
        if (searchBtn) searchBtn.classList.add('active');
        input.focus();
    } else {
        searchQuery = '';
        if (!keepValue) {
            input.value = savedTaskDraft;
        }
        savedTaskDraft = '';
        input.placeholder = appState.currentPeriod === 'week'
            ? 'Общее задание недели...'
            : 'Новое задание дня...';
        input.classList.remove('search-active');
        if (searchBtn) searchBtn.classList.remove('active');
    }
    renderTasks(false);
}

function toggleSearchMode() {
    setSearchMode(!isSearchMode);
}

function handleTaskInput(value) {
    if (!isSearchMode) return;
    searchQuery = value;
    renderTasks(false);
}

function addNewTask() {
    if (isSearchMode) {
        setSearchMode(false, { keepValue: true });
    }
    const titleInput = document.getElementById('task-input');
    const pointsInput = document.getElementById('points-input');

    const title = titleInput.value.trim();
    const points = parseInt(pointsInput.value);

    if (!title) {
        alert('Пожалуйста, напишите текст задания!');
        return;
    }
    if (isNaN(points) || points <= 0) {
        alert('Укажите количество баллов больше нуля!');
        return;
    }

    if (appState.currentPeriod === 'week') {
        const weekTasks = appState.periodsData.week.tasks;
        let weekInsertIdx = 0;
        while (weekInsertIdx < weekTasks.length && weekTasks[weekInsertIdx].completed) {
            weekInsertIdx++;
        }
        while (weekInsertIdx < weekTasks.length && weekTasks[weekInsertIdx].isWeekly) {
            weekInsertIdx++;
        }
        weekTasks.splice(weekInsertIdx, 0, {
            title: title,
            points: points,
            completed: false,
            isWeekly: true
        });

        appState.dailyCards.forEach(dayData => {
            const newTask = {
                title: title,
                points: points,
                completed: false,
                isWeekly: true
            };
            let insertIdx = 0;
            while (insertIdx < dayData.tasks.length && dayData.tasks[insertIdx].completed) {
                insertIdx++;
            }
            while (insertIdx < dayData.tasks.length && dayData.tasks[insertIdx].isWeekly && !dayData.tasks[insertIdx].demoted) {
                insertIdx++;
            }
            dayData.tasks.splice(insertIdx, 0, newTask);
        });
    } else {
        getCurrentPeriodData().tasks.push({
            title: title,
            points: points,
            completed: false
        });
    }

    titleInput.value = '';
    renderTasks(true);
}

function handleEnter(event) {
    if (event.key === 'Enter') {
        if (isSearchMode) return;
        addNewTask();
    }
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && getCloudUrl()) {
        pullFromCloud(false);
    }
});

function animateSideButtonsLayout(container, mutateFn, excludeEl = null) {
    if (!container) {
        mutateFn();
        return;
    }
    const items = Array.from(container.children);
    const beforeTop = new Map();
    items.forEach(el => {
        if (el !== excludeEl) beforeTop.set(el, el.getBoundingClientRect().top);
    });
    mutateFn();
    items.forEach(el => {
        if (el === excludeEl || !el.isConnected) return;
        const oldY = beforeTop.get(el);
        if (oldY === undefined) return;
        const dy = oldY - el.getBoundingClientRect().top;
        if (Math.abs(dy) < 0.5) return;
        el.style.transition = 'none';
        el.style.transform = `translateY(${dy.toFixed(1)}px)`;
        void el.offsetWidth;
        el.style.transition = '';
        el.style.transform = '';
    });
}

function initSidePanelButtons() {
    const container = document.querySelector('#side-windows-panel .side-windows-inner');
    if (!container) return;

    Array.from(container.querySelectorAll('.add-window-btn')).forEach(btn => {
        const labelText = btn.textContent.trim();
        btn.textContent = '';

        const labelSpan = document.createElement('span');
        labelSpan.className = 'side-btn-label';
        labelSpan.textContent = labelText;

        const heartSpan = document.createElement('span');
        heartSpan.className = 'side-btn-heart';
        heartSpan.title = 'Закрепить вверху';
        heartSpan.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7-4.6-9.2-8.7C1.1 8.7 2.8 5 6.4 4.5c2-.3 3.9.7 5.6 2.6 1.7-1.9 3.6-2.9 5.6-2.6 3.6.5 5.3 4.2 3.6 7.3C19 15.9 12 20.5 12 20.5z"></path></svg>';

        btn.appendChild(labelSpan);
        btn.appendChild(heartSpan);

        let suppressClick = false;

        heartSpan.addEventListener('pointerdown', (e) => e.stopPropagation());
        heartSpan.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const willFav = !btn.classList.contains('is-favorite');
            btn.classList.toggle('is-favorite', willFav);
            animateSideButtonsLayout(container, () => {
                if (willFav) {
                    container.insertBefore(btn, container.firstElementChild);
                } else {
                    const firstNonFav = Array.from(container.children).find(el => el !== btn && !el.classList.contains('is-favorite'));
                    if (firstNonFav) {
                        container.insertBefore(btn, firstNonFav);
                    } else {
                        container.appendChild(btn);
                    }
                }
            });
        });

        btn.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            if (e.target.closest('.side-btn-heart')) return;
            suppressClick = false;
            sideBtnDragState = {
                btn,
                container,
                startY: e.clientY,
                active: false,
                pointerOffsetFromCenter: 0,
                onSuppress: () => { suppressClick = true; }
            };
        });

        btn.addEventListener('click', (e) => {
            if (suppressClick) {
                suppressClick = false;
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        }, true);
    });
}

// Инициализация
initSidePanelButtons();
initCarousel();
switchPeriod(appState.currentPeriod || 'day', false);

const savedUrl = getCloudUrl();
if (savedUrl) {
    document.getElementById('cloud-url-input').value = savedUrl;
    pullFromCloud(false);
}
