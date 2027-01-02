        // 用户输入插入 innerHTML 前必须经过转义，防止 < > " ' 破坏页面结构
        function escapeHtml(value) {
            return (value === null || value === undefined ? '' : String(value))
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function inlineHandlerArg(value) {
            const serialized = JSON.stringify(value);
            return escapeHtml(serialized === undefined ? 'null' : serialized);
        }

        // VITAFLOW_CHART_THEME_START
        // This factory is local to VitaFlow; other workspaces keep their own Chart instances.
        const vitaFlowChartThemes = {
            classic: [['#4f46e5', '#0284c7', '#0f766e', '#7c3aed', '#a16207'], ['#a5b4fc', '#67e8f9', '#6ee7b7', '#c4b5fd', '#fcd34d']],
            paper: [['#49657f', '#81704f', '#50785d', '#79618a', '#8c5e3c'], ['#a8c0d5', '#cfbd98', '#a4c5ad', '#c5b1d5', '#dfb391']],
            forest: [['#326844', '#387a8a', '#81703d', '#70628f', '#906344'], ['#a2d0a8', '#82c7d3', '#d6c180', '#b5a6d3', '#d4ac87']],
            ocean: [['#12688e', '#248784', '#526eae', '#78649e', '#96742e'], ['#80cce7', '#78d3c4', '#a8b9ef', '#c7b2e7', '#dfc27f']],
        };
        const vitaFlowChartRecords = new Map();
        const vitaFlowThemeBrowser = typeof window === 'undefined' ? null : (window.window || window);

        function readVitaFlowChartTheme() {
            const browser = vitaFlowThemeBrowser;
            const root = browser?.document?.documentElement || (typeof document === 'undefined' ? null : document.documentElement);
            const name = root?.getAttribute?.('data-ops-style');
            if (!vitaFlowChartThemes[name]) return null;
            const dark = root.classList?.contains('dark') === true;
            let styles;
            try { styles = browser.getComputedStyle?.(root); } catch (_) {}
            const token = (key, fallback) => styles?.getPropertyValue?.(key)?.trim() || fallback;
            return {
                series: vitaFlowChartThemes[name][dark ? 1 : 0],
                accent: token('--ops-accent', vitaFlowChartThemes[name][dark ? 1 : 0][0]),
                muted: token('--ops-muted', dark ? '#a1a1aa' : '#64748b'),
                border: token('--ops-border', dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.12)'),
                surface: token('--ops-surface-muted', dark ? '#181a23' : '#e8edf4'),
            };
        }

        function vitaFlowChartColor(value, theme) {
            if (Array.isArray(value)) return value.map(item => vitaFlowChartColor(item, theme));
            if (!theme || typeof value !== 'string') return value;
            const original = value.toLowerCase().replace(/\s/g, '');
            const roles = { '#2563eb': 0, '#0ea5e9': 1, '#10b981': 2, '#6366f1': 3, '#d97706': 4 };
            const rgba = original.match(/^rgba?\((\d+),(\d+),(\d+)(?:,([\d.]+))?\)$/);
            const base = rgba ? '#' + rgba.slice(1, 4).map(part => Number(part).toString(16).padStart(2, '0')).join('') : original.slice(0, 7);
            let color = roles[base] === undefined ? null : theme.series[roles[base]];
            if (base === '#4338ca' || base === '#818cf8') color = theme.accent;
            if (base === '#5c6878' || base === '#18202c' || base === '#8b7a7a' || base === '#6a4a5a') return theme.muted;
            if (base === '#94a3b8' || base === '#c8a0c8') return theme.border;
            if (base === '#ffffff' || original === '#fff') return theme.surface;
            if (!color) return value; // Explicit success/danger colors are not decorative roles.
            const alpha = rgba?.[4] ?? (original.length === 9 && original[0] === '#' ? parseInt(original.slice(7), 16) / 255 : null);
            return alpha === null ? color : `rgba(${[1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16)).join(', ')}, ${alpha})`;
        }

        function vitaFlowChartColorSlots(value, path = [], slots = []) {
            if (!value || typeof value !== 'object') return slots;
            for (const [key, child] of Object.entries(value)) {
                const next = path.concat(key);
                if (/color$/i.test(key) && (typeof child === 'string' || Array.isArray(child))) slots.push([next, Array.isArray(child) ? child.slice() : child]);
                else if (child && typeof child === 'object') vitaFlowChartColorSlots(child, next, slots);
            }
            return slots;
        }

        function applyVitaFlowChartColors(target, slots, theme) {
            for (const [path, original] of slots) {
                let owner = target;
                for (const key of path.slice(0, -1)) owner = owner?.[key];
                if (owner) owner[path.at(-1)] = vitaFlowChartColor(original, theme);
            }
        }

        function createVitaFlowChart(context, config) {
            const slots = vitaFlowChartColorSlots({ data: config.data, options: config.options });
            applyVitaFlowChartColors(config, slots, readVitaFlowChartTheme());
            config.plugins = [...(config.plugins || []), {
                id: 'vitaflow-host-theme',
                afterDestroy(chart) { vitaFlowChartRecords.delete(chart); },
            }];
            const chart = new Chart(context, config);
            vitaFlowChartRecords.set(chart, slots);
            return chart;
        }

        function refreshVitaFlowChartColors() {
            const theme = readVitaFlowChartTheme();
            for (const [chart, slots] of vitaFlowChartRecords) {
                applyVitaFlowChartColors({ data: chart.data, options: chart.options }, slots, theme);
                chart.update('none');
            }
        }

        const vitaFlowThemeRoot = vitaFlowThemeBrowser?.document?.documentElement || (typeof document === 'undefined' ? null : document.documentElement);
        if (vitaFlowThemeRoot && typeof vitaFlowThemeBrowser?.MutationObserver === 'function') {
            new vitaFlowThemeBrowser.MutationObserver(refreshVitaFlowChartColors).observe(vitaFlowThemeRoot, { attributes: true, attributeFilter: ['class', 'data-ops-style'] });
        } else {
            vitaFlowThemeBrowser?.addEventListener?.('ops:style-changed', refreshVitaFlowChartColors);
        }
        // VITAFLOW_CHART_THEME_END

        // VITAFLOW_MODULE: date-utils
        // VITAFLOW_MODULE: dashboard-stats

        const accountNames = { physical: '精力', emotional: '情绪', focus: '专注', meaning: '推进' };
        const accountColors = { physical: '#2563eb', emotional: '#0ea5e9', focus: '#10b981', meaning: '#6366f1' };

        const initialCalendarDate = new Date();
        let selectedAddAccount = 'physical';
        let selectedDate = formatLocalDate(initialCalendarDate);
        let currentYear = initialCalendarDate.getFullYear();
        let currentMonth = initialCalendarDate.getMonth();
        let mainChart, accountCharts = {}, streakChart, tasksChart, avgChart, compareChart;
        let accountsData = {};

        // VITAFLOW_MODULE: initial-data

        // VITAFLOW_MODULE: calendar-todos
        function openDetail(type) {
            const pageEl = document.getElementById(type + 'Page');
            if (!pageEl) return;
            document.getElementById('mainPage').style.display = 'none';
            document.querySelectorAll('.detail-page').forEach(p => p.classList.remove('active'));
            pageEl.classList.add('active');

            if (['physical', 'emotional', 'focus', 'meaning'].includes(type)) {
                const score = accountsData[type].score;
                const input = document.getElementById(type + 'ScoreInput');
                input.value = score == null ? 50 : score;
                input.dataset.scoreSelected = score == null ? 'false' : 'true';
                document.getElementById(type + 'Preview').textContent = score == null ? '待记录' : score;
                renderAccountChart(type);
                renderHistory(type);
                if (type === 'meaning') renderMeaningQuizHistory();
            } else if (type === 'streak') {
                renderStreakChart();
                renderStreakHistory();
                renderStreakAnalysis();
            } else if (type === 'tasks') {
                renderAllTasks();
                renderTasksChart();
                renderTasksDistribution();
            } else if (type === 'avg') {
                renderAvgChart();
                renderCompareChart();
            } else if (type === 'pomodoro') {
                renderPomodoroStats();
            }
        }

        function goBack() {
            document.querySelectorAll('.detail-page').forEach(p => p.classList.remove('active'));
            document.getElementById('mainPage').style.display = 'block';
            updateMainScores();
            initMainChart();
        }

        function switchTab(account, tab) {
            const page = document.getElementById(account + 'Page');
            if (!page) return;
            page.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            page.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            const currentEvent = typeof event !== 'undefined' ? event : null;
            if (currentEvent?.target && typeof currentEvent.target.classList?.add === 'function') {
                currentEvent.target.classList.add('active');
            } else {
                const buttons = Array.from(page.querySelectorAll('.tab-btn'));
                const matchBtn = buttons.find(btn => (btn.getAttribute?.('onclick') || '').includes("'" + tab + "'"));
                if (matchBtn) matchBtn.classList.add('active');
            }
            const targetContent = document.getElementById(account + '-' + tab);
            if (targetContent) targetContent.classList.add('active');

            if (tab === 'trend') {
                if (['physical', 'emotional', 'focus', 'meaning'].includes(account)) {
                    renderAccountChart(account);
                } else if (account === 'streak') {
                    renderStreakChart();
                } else if (account === 'tasks') {
                    renderTasksChart();
                } else if (account === 'avg') {
                    renderAvgChart();
                }
            } else if (tab === 'analysis' && account === 'streak') {
                renderStreakAnalysis();
            } else if (tab === 'compare') {
                renderCompareChart();
            } else if (tab === 'distribution' && account === 'tasks') {
                renderTasksDistribution();
            } else if (tab === 'history' && account === 'meaning') {
                renderMeaningQuizBoard();
                renderMeaningQuizHistoryChart();
                renderHistory('meaning');
            } else if (tab === 'guide' && account === 'meaning') {
                renderMeaningQuizChart();
                renderMeaningQuizHistory();
            } else if (tab === 'history' && account === 'emotional') {
                renderHistory('emotional');
            } else if (tab === 'history' && account === 'focus') {
                renderHistory('focus');
                renderFocusReflectionBoard();
            } else if (tab === 'history' && account === 'physical') {
                renderHistory('physical');
            }
        }

        function updateScorePreview(account, value) {
            const input = document.getElementById(account + 'ScoreInput');
            if (input) input.dataset.scoreSelected = 'true';
            document.getElementById(account + 'Preview').textContent = value;
        }

        function saveRecord(account) {
            const scoreInput = document.getElementById(account + 'ScoreInput');
            if (accountsData[account].score == null && scoreInput.dataset.scoreSelected !== 'true') {
                alert('请先选择评分，再保存记录。');
                return;
            }
            const score = parseInt(scoreInput.value, 10);
            if (!Number.isFinite(score)) {
                alert('请选择有效评分。');
                return;
            }
            const date = document.getElementById(account + 'DateInput').value;
            
            accountsData[account].score = score;
            const history = accountsData[account].history;
            const existingIndex = history.findIndex(h => h.date === date);
            if (existingIndex >= 0) {
                history[existingIndex].score = score;
            } else {
                history.push({ date, score });
            }
            history.sort((a, b) => new Date(a.date) - new Date(b.date));
            
            localStorage.setItem('vitaflow_accounts', JSON.stringify(accountsData));
            document.getElementById(account + 'Progress').textContent = score;
            updateProgressRing(account, score);
            renderHistory(account);
            updateMainScores();
            alert('✅ ' + accountNames[account] + '记录已保存！');
        }

        function updateProgressRing(account, score) {
            const circumference = 264;
            const numericScore = score == null || score === '' ? null : Number(score);
            const offset = Number.isFinite(numericScore) ? circumference - (numericScore / 100) * circumference : circumference;
            const fg = document.querySelector('#' + account + 'Page .progress-ring .fg');
            if (fg) {
                fg.style.strokeDashoffset = offset;
                fg.style.opacity = Number.isFinite(numericScore) ? '1' : '0.25';
            }
        }

        function renderHistory(account) {
            const history = accountsData[account].history.slice(-7).reverse();
            const listEl = document.getElementById(account + 'HistoryList');
            if (!listEl) return;
            if (history.length === 0) {
                listEl.innerHTML = '<div style="text-align: center; color: var(--muted);">暂无评分记录</div>';
                return;
            }
            
            listEl.innerHTML = history.map((item, i) => {
                const prev = history[i + 1];
                const trend = prev ? (item.score > prev.score ? 'up' : item.score < prev.score ? 'down' : '') : '';
                const trendIcon = trend === 'up' ? '↑' : trend === 'down' ? '↓' : '';
                return `
                    <div class="history-item">
                        <div>
                            <span class="history-date">${escapeHtml(item.date)}</span>
                            ${trend ? '<span class="history-trend ' + trend + '">' + trendIcon + ' ' + Math.abs(item.score - prev.score) + '</span>' : ''}
                        </div>
                        <div class="history-score" style="color: var(--${account}-text)">${escapeHtml(item.score)}</div>
                    </div>
                `;
            }).join('');
        }

        function updateMainScores() {
            const setText = (id, value) => {
                const element = document.getElementById(id);
                if (element) element.textContent = value;
            };
            const diaryDay = (() => {
                try {
                    if (typeof window === 'undefined') return null;
                    const privateKnowledge = window.__OPS_KNOWLEDGE__;
                    const privateEnergy = privateKnowledge && privateKnowledge.available === true ? privateKnowledge.energy : null;
                    const energy = privateEnergy || window.__OPS_PUBLIC_ENERGY__ || null;
                    return energy && Array.isArray(energy.days) && energy.days[0] ? energy.days[0] : null;
                } catch (_) { return null; }
            })();
            const diaryLabels = { physical: '精力', emotional: '情绪', focus: '专注' };
            ['physical', 'emotional', 'focus', 'meaning'].forEach(account => {
                const score = accountsData[account]?.score;
                const manual = typeof score === 'number' && Number.isFinite(score);
                const metric = diaryLabels[account] ? diaryDay?.metrics?.[diaryLabels[account]] : null;
                const hasDiary = metric && Number.isFinite(metric.score) && Number.isFinite(metric.scale) && metric.scale > 0;
                let displayScore = '—';
                if (manual) displayScore = score;
                else if (hasDiary) {
                    const value = Number.isInteger(metric.score) ? String(metric.score) : metric.score.toFixed(1);
                    displayScore = value + '/' + metric.scale;
                }
                const scoreEl = document.getElementById(account + 'Score');
                setText(account + 'Score', displayScore);
                if (scoreEl?.dataset) scoreEl.dataset.source = manual ? 'manual' : hasDiary ? 'diary' : 'none';
                setText(account + 'Progress', displayScore);
                const badge = document.getElementById(account + 'TrendBadge');
                if (badge) {
                    const dateLabel = diaryDay?.date ? String(diaryDay.date).slice(5).replace('-', '/') : '';
                    badge.textContent = manual ? '手动记录' : hasDiary ? ('日记参考' + (dateLabel ? ' · ' + dateLabel : '')) : '尚未记录';
                }
                updateProgressRing(account, manual ? score : null);
            });
            const streak = localStorage.getItem('vitaflow_streak') || '0';
            const completed = localStorage.getItem('vitaflow_completed') || '0';
            setText('streakDays', streak);
            setText('streakProgress', streak);
            setText('completedTasks', completed);
            setText('tasksProgress', completed);

            const scores = ['physical', 'emotional', 'focus', 'meaning']
                .map(account => accountsData[account].score)
                .filter(score => typeof score === 'number' && Number.isFinite(score));
            const avg = scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null;
            const displayAverage = avg == null ? '—' : avg;
            setText('avgScore', displayAverage);
            setText('avgProgress', displayAverage);
            updateProgressRing('avg', avg);
        }

        function renderAllTrendCharts() {
            const startInput = document.getElementById('trendStartDate');
            const endInput = document.getElementById('trendEndDate');
            const startDate = startInput ? startInput.value : '';
            const endDate = endInput ? endInput.value : '';

            const end = endDate ? parseLocalDate(endDate) : new Date();
            if (!end) {
                alert('请选择有效日期');
                return;
            }
            const start = startDate ? parseLocalDate(startDate) : new Date(end.getTime());
            if (!start) {
                alert('请选择有效日期');
                return;
            }
            if (!startDate) start.setDate(start.getDate() - 6);
            if (start > end) {
                alert('开始日期不能晚于结束日期');
                return;
            }

            const labels = [];
            const current = new Date(start);
            while (current <= end) {
                labels.push((current.getMonth() + 1) + '/' + current.getDate());
                current.setDate(current.getDate() + 1);
            }

            renderTrendChart('physicalTrendChart', '精力', getAccountDataForRange('physical', start, end), labels, '#2563eb');
            renderTrendChart('emotionalTrendChart', '情绪', getAccountDataForRange('emotional', start, end), labels, '#0ea5e9');
            renderTrendChart('focusTrendChart', '专注', getAccountDataForRange('focus', start, end), labels, '#10b981');
            renderTrendChart('meaningTrendChart', '推进', getAccountDataForRange('meaning', start, end), labels, '#6366f1');
        }

        function getAccountDataForRange(accountType, start, end) {
            const history = accountsData[accountType].history;
            const data = [];
            const current = new Date(start);

            while (current <= end) {
                const dateStr = formatLocalDate(current);
                const record = history.find(h => h.date === dateStr);
                const score = record?.score;
                data.push(typeof score === 'number' && Number.isFinite(score) ? score : null);
                current.setDate(current.getDate() + 1);
            }
            return data;
        }

        function renderTrendChart(canvasId, label, data, labels, color) {
            const canvas = document.getElementById(canvasId);
            if (!canvas) return;
            const ctx = canvas.getContext('2d');
            const emptyState = document.getElementById(canvasId + 'Empty');
            if (emptyState) emptyState.style.display = data.some(value => value !== null && value !== undefined) ? 'none' : 'block';
            const chartKey = canvasId.replace('Chart', '');
            if (window[chartKey]) window[chartKey].destroy();

            window[chartKey] = createVitaFlowChart(ctx, {
                type: 'line',
                data: {
                    labels: labels,
                    datasets: [{
                        label: label,
                        data: data,
                        borderColor: color,
                        borderWidth: 2,
                        backgroundColor: 'transparent',
                        tension: 0.3,
                        fill: false,
                        pointBackgroundColor: color,
                        pointRadius: 4,
                        pointBorderWidth: 1,
                        pointBorderColor: '#ffffff'
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { ticks: { color: '#5c6878', font: { size: 10 } }, grid: { color: 'rgba(148, 163, 184, 0.2)' } },
                        y: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' }, suggestedMin: 0, suggestedMax: 100 }
                    }
                }
            });
        }

        function initMainChart() {
            renderAllTrendCharts();
        }

        function renderAccountChart(account) {
            const canvas = document.getElementById(account + 'Chart');
            if (!canvas) return;
            const ctx = canvas.getContext('2d');
            if (accountCharts[account]) accountCharts[account].destroy();

            const history = (accountsData[account]?.history || []).slice(-7);
            const scores = history.map(item => typeof item.score === 'number' && Number.isFinite(item.score) ? item.score : null);
            const emptyState = document.getElementById(account + 'ChartEmpty');
            if (emptyState) emptyState.style.display = scores.some(score => score !== null) ? 'none' : 'block';
            const labels = history.map(h => {
                const d = new Date(h.date);
                return (d.getMonth() + 1) + '/' + d.getDate();
            });

            accountCharts[account] = createVitaFlowChart(ctx, {
                type: 'line',
                data: {
                    labels: labels,
                    datasets: [{
                        label: accountNames[account] + '得分',
                        data: scores,
                        borderColor: accountColors[account],
                        backgroundColor: accountColors[account] + '25',
                        tension: 0.3,
                        fill: true,
                        pointBackgroundColor: accountColors[account]
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' } },
                        y: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' }, suggestedMin: 0, suggestedMax: 100 }
                    }
                }
            });
        }

        function renderStreakChart() {
            const canvas = document.getElementById('streakChart');
            if (!canvas) return;
            if (streakChart) streakChart.destroy();
            const trend = getStreakTrend(getStoredStreakRecords());

            streakChart = createVitaFlowChart(canvas.getContext('2d'), {
                type: 'bar',
                data: {
                    labels: trend.labels,
                    datasets: [{
                        label: '打卡状态',
                        data: trend.values,
                        backgroundColor: 'rgba(217, 119, 6, 0.3)',
                        borderColor: '#d97706',
                        borderWidth: 2
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' } },
                        y: { ticks: { color: '#5c6878', stepSize: 1 }, grid: { color: 'rgba(148, 163, 184, 0.2)' }, suggestedMin: 0, suggestedMax: 1 }
                    }
                }
            });
        }

        function renderStreakHistory() {
            const listEl = document.getElementById('streakHistoryList');
            if (!listEl) return;
            const history = getStoredStreakRecords().slice().sort((a, b) => b.date.localeCompare(a.date));

            if (history.length === 0) {
                listEl.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 24px;">暂无打卡记录</div>';
                return;
            }

            listEl.innerHTML = history.map(item => `
                <div class="history-item">
                    <span class="history-date">${escapeHtml(item.date)}</span>
                    <span style="color: var(--streak); font-weight: 600;">已打卡</span>
                </div>
            `).join('');
        }

        function renderAllTasks() {
            const listEl = document.getElementById('allTasksList');
            if (!listEl) return;
            const todos = JSON.parse(localStorage.getItem('vitaflow_todos') || '[]');
            const list = Array.isArray(todos) ? todos : [];
            if (list.length === 0) {
                listEl.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 24px;">暂无待办记录</div>';
                return;
            }

            listEl.innerHTML = list.slice().reverse().map(todo => {
                const accountLabel = (todo.account && accountNames[todo.account]) ? accountNames[todo.account] : '未分类';
                const hasHappy = todo.happy !== null && todo.happy !== undefined && !(typeof todo.happy === 'string' && todo.happy.trim() === '') && Number.isFinite(Number(todo.happy));
                const happyText = hasHappy ? `<span class="todo-happy">状态 ${Number(todo.happy)}</span>` : '';
                return `
                <div class="history-item">
                    <div>
                        <span class="history-date">${escapeHtml(todo.date || '')}</span>
                        <span class="todo-account" style="margin-left: 8px;">${escapeHtml(accountLabel)}</span>
                    </div>
                    <div style="display: flex; align-items: center; gap: 10px;">
                        ${happyText}
                        <span style="${todo.completed ? 'text-decoration: line-through; color: var(--muted);' : 'color: var(--text);'}">${escapeHtml(todo.text)}</span>
                    </div>
                </div>
            `;
            }).join('');
        }

        function renderTasksDistribution() {
            const listEl = document.getElementById('tasksDistributionList');
            if (!listEl) return;
            let todos = [];
            try {
                const parsed = JSON.parse(localStorage.getItem('vitaflow_todos') || '[]');
                if (Array.isArray(parsed)) todos = parsed.filter(item => item && typeof item === 'object');
            } catch (_) {
                todos = [];
            }
            if (todos.length === 0) {
                listEl.innerHTML = '<li><span>暂无待办记录</span></li>';
                return;
            }
            const categories = [
                { key: 'physical', label: '精力' },
                { key: 'emotional', label: '情绪' },
                { key: 'focus', label: '专注' },
                { key: 'meaning', label: '推进' },
                { key: '__other__', label: '未分类' },
            ];
            listEl.innerHTML = categories.map(category => {
                const items = todos.filter(todo => {
                    const matched = category.key !== '__other__' && todo.account === category.key;
                    const isOther = category.key === '__other__' && !['physical', 'emotional', 'focus', 'meaning'].includes(todo.account);
                    return matched || isOther;
                });
                const done = items.filter(todo => todo.completed === true).length;
                return `<li><span>${category.label}：共 ${items.length} 项，已完成 ${done} 项，待完成 ${items.length - done} 项</span></li>`;
            }).join('');
        }

        function renderTasksChart() {
            const canvas = document.getElementById('tasksChart');
            if (!canvas) return;
            if (tasksChart) tasksChart.destroy();
            const todos = JSON.parse(localStorage.getItem('vitaflow_todos') || '[]');
            const trend = getCompletedTaskTrend(todos);

            tasksChart = createVitaFlowChart(canvas.getContext('2d'), {
                type: 'line',
                data: {
                    labels: trend.labels,
                    datasets: [{
                        label: '完成任务数',
                        data: trend.values,
                        borderColor: '#10b981',
                        backgroundColor: 'rgba(16, 185, 129, 0.15)',
                        tension: 0.3,
                        fill: true,
                        pointBackgroundColor: '#10b981'
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' } },
                        y: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' }, suggestedMin: 0 }
                    }
                }
            });
        }

        function renderAvgChart() {
            const canvas = document.getElementById('avgChart');
            if (!canvas) return;
            if (avgChart) avgChart.destroy();
            const trend = getAverageAccountTrend(accountsData);
            const emptyState = document.getElementById('avgChartEmpty');
            if (emptyState) emptyState.style.display = trend.values.some(value => value !== null) ? 'none' : 'block';

            avgChart = createVitaFlowChart(canvas.getContext('2d'), {
                type: 'line',
                data: {
                    labels: trend.labels,
                    datasets: [{
                        label: '平均得分',
                        data: trend.values,
                        borderColor: '#6366f1',
                        backgroundColor: 'rgba(99, 102, 241, 0.15)',
                        tension: 0.3,
                        fill: true,
                        pointBackgroundColor: '#6366f1'
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' } },
                        y: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' }, suggestedMin: 0, suggestedMax: 100 }
                    }
                }
            });
        }

        function renderCompareChart() {
            const canvas = document.getElementById('compareChart');
            if (!canvas) return;
            if (compareChart) compareChart.destroy();
            const palette = { physical: '#2563eb', emotional: '#0ea5e9', focus: '#10b981', meaning: '#6366f1' };
            const accounts = [
                ['physical', '精力'], ['emotional', '情绪'], ['focus', '专注'], ['meaning', '推进'],
            ].filter(([key]) => typeof accountsData[key].score === 'number' && Number.isFinite(accountsData[key].score));
            const emptyState = document.getElementById('compareChartEmpty');
            if (emptyState) emptyState.style.display = accounts.length ? 'none' : 'block';

            compareChart = createVitaFlowChart(canvas.getContext('2d'), {
                type: 'doughnut',
                data: {
                    labels: accounts.map(([, label]) => label),
                    datasets: [{
                        data: accounts.map(([key]) => accountsData[key].score),
                        backgroundColor: accounts.map(([key]) => palette[key]),
                        borderColor: '#ffffff',
                        borderWidth: 2
                    }]
                },
                options: {
                    responsive: true,
                    plugins: {
                        legend: {
                            position: 'bottom',
                            labels: { color: '#5c6878' }
                        }
                    }
                }
            });
        }

        function recordStreak() {
            const date = document.getElementById('streakDateInput').value || formatLocalDate();
            const selectedStreakDate = parseLocalDate(date);
            if (!selectedStreakDate) {
                alert('请选择有效日期');
                return;
            }
            const records = getStoredStreakRecords();
            if (records.some(record => record.date === date)) {
                alert('这一天已经打卡了');
                return;
            }
            const legacyCurrent = Math.max(0, Number.parseInt(localStorage.getItem('vitaflow_streak') || '0', 10) || 0);
            const legacyDays = Math.min(legacyCurrent, 3650);
            if (records.length === 0 && legacyDays > 0) {
                for (let offset = legacyDays; offset >= 1; offset--) {
                    const migratedDate = new Date(selectedStreakDate.getTime());
                    migratedDate.setDate(migratedDate.getDate() - offset);
                    records.push({ date: formatLocalDate(migratedDate), migrated: true });
                }
            }
            records.push({ date, created: new Date().toISOString() });
            records.sort((a, b) => a.date.localeCompare(b.date));
            localStorage.setItem('vitaflow_streak_records', JSON.stringify(records));
            const summary = getStreakSummary(records);
            localStorage.setItem('vitaflow_streak', String(summary.current));
            renderStreakHistory();
            renderStreakChart();
            renderStreakAnalysis();
            updateMainScores();
            alert('🔥 打卡成功！已连续打卡' + summary.current + '天！');
        }

        function getStoredStreakRecords() {
            try {
                const records = JSON.parse(localStorage.getItem('vitaflow_streak_records') || '[]');
                return Array.isArray(records) ? records : [];
            } catch (e) {
                console.warn('打卡记录读取失败:', e);
                return [];
            }
        }

        function renderStreakAnalysis() {
            const records = getStoredStreakRecords();
            const summary = getStreakSummary(records);
            const legacyCurrent = Number.parseInt(localStorage.getItem('vitaflow_streak') || '0', 10) || 0;
            const current = records.length > 0 ? summary.current : legacyCurrent;
            document.getElementById('streakProgress').textContent = current;
            document.getElementById('streakLongest').textContent = Math.max(summary.longest, current) + '天';
            document.getElementById('streakMonthRate').textContent = summary.monthRate + '%';
            document.getElementById('streakCommonTime').textContent = summary.commonTime;
        }

        function generateGoalSuggestions() {
            const goalInput = document.getElementById('goalInput');
            const goal = (goalInput?.value || '').trim();
            if (!goal) { alert('请输入要推进的主线目标'); return; }
            localStorage.setItem('vitaflow_goal', goal);

            const safeGoal = escapeHtml(goal);
            const suggestions = `
                <div class="suggestion-item">
                    <div class="suggestion-title">① 唯一目标对象</div>
                    <div class="suggestion-text">本轮只锁定「${safeGoal}」作为唯一主线目标，其它非紧急事项进入缓冲清单，不同时展开第 4 条 WIP。</div>
                </div>
                <div class="suggestion-item">
                    <div class="suggestion-title">② 最小 25 分钟交付单元</div>
                    <div class="suggestion-text">把「${safeGoal}」拆出一个 25 分钟内可完成并验证的最小产出（如写完一段脚本、跑通一个最小实验、整理一节提纲），先闭环再扩展。</div>
                </div>
                <div class="suggestion-item">
                    <div class="suggestion-title">③ 场景选择：图书馆 / 实验室</div>
                    <div class="suggestion-text">离开宿舍娱乐环境，到图书馆或实验室固定工位执行；开始前关闭即时通讯与无关网页，单时段只做这一件事。</div>
                </div>
                <div class="suggestion-item">
                    <div class="suggestion-title">④ 停机与验收边界</div>
                    <div class="suggestion-text">设定明确停机时间（不晚于 00:30 停机线）与验收标准（产物可展示、命令可复跑、结果可记录）；到点未闭环则记录阻塞并写入明日首件事。</div>
                </div>
            `;

            const container = document.getElementById('goalSuggestions');
            if (container) {
                container.innerHTML = suggestions;
                container.style.display = 'block';
            }
        }

        function openMediaDetail(type) {
            const pageEl = document.getElementById(type + 'Page');
            if (!pageEl) return;
            document.getElementById('mainPage').style.display = 'none';
            document.querySelectorAll('.detail-page').forEach(p => p.classList.remove('active'));
            pageEl.classList.add('active');
            switchMediaTab(type, 'list');

            if (type === 'writing') renderWritingDocs();
            else if (type === 'ideas') renderIdeasDocs();
            else if (type === 'pomodoro') renderPomodoroStats();
        }

        function switchMediaTab(media, tab) {
            const page = document.getElementById(media + 'Page');
            if (!page) return;
            page.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            page.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            const tabButtons = Array.from(page.querySelectorAll('.tab-btn'));
            const targetButton = tabButtons.find(btn => (btn.getAttribute('onclick') || '').includes("'" + tab + "'"));
            const currentEvent = typeof event === 'undefined' ? null : event;
            if (currentEvent?.target && typeof page.contains === 'function' && page.contains(currentEvent.target)) currentEvent.target.classList.add('active');
            else if (targetButton) targetButton.classList.add('active');
            const targetContent = document.getElementById(media + '-' + tab);
            if (targetContent) targetContent.classList.add('active');

            if (media === 'ideas') {
                if (tab === 'skills') renderSkillsList();
                else if (tab === 'vault') renderIdeaVault();
                else if (tab === 'list') renderIdeasDocs();
            } else if (media === 'writing' && tab === 'list') {
                renderWritingDocs();
            } else if (media === 'pomodoro' && tab === 'stats') {
                renderPomodoroStats();
            }
        }

        function initMediaStorage() {
            const listKeys = ['vitaflow_writing', 'vitaflow_ideas', 'vitaflow_pomodoro', 'vitaflow_reviews', 'vitaflow_skills'];
            listKeys.forEach(key => {
                if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([]));
            });
            if (typeof ensureIdeaVaultStorage === 'function') ensureIdeaVaultStorage();
            updateMediaCounts();
        }

        function updateMediaCounts() {
            const readList = key => {
                try {
                    const value = JSON.parse(localStorage.getItem(key) || '[]');
                    return Array.isArray(value) ? value : [];
                } catch (_) { return []; }
            };
            const writing = readList('vitaflow_writing');
            const ideas = readList('vitaflow_ideas');
            const skills = readList('vitaflow_skills');
            const reviews = readList('vitaflow_reviews');
            let ideaVaultCount = 0;
            try {
                const ideaVault = JSON.parse(localStorage.getItem('vitaflow_idea_vault') || '{"fragments":[]}');
                ideaVaultCount = Array.isArray(ideaVault.fragments) ? ideaVault.fragments.length : 0;
            } catch (_) {}

            const setText = (id, text) => {
                const el = document.getElementById(id);
                if (el) el.textContent = text;
            };
            setText('writingCount', writing.length + ' 个文档');
            setText('ideasCount', (ideas.length + ideaVaultCount) + ' 条想法');
            setText('reviewCount', reviews.length + ' 篇复盘');
            setText('skillsCount', skills.length + ' 篇笔记');
            updateDeepseekCount();
        }

        // VITAFLOW_MODULE: media-docs
        // VITAFLOW_MODULE: idea-vault
        // VITAFLOW_MODULE: media-planning
        // VITAFLOW_MODULE: wellness-tools
        function updateMeaningScore(input) {
            if (input) input.dataset.selected = 'true';
            const inputs = [1, 2, 3].map(index => document.getElementById('meaningQ' + index));
            const selected = inputs.map(element => element.dataset.selected === 'true');
            inputs.forEach((element, index) => {
                document.getElementById('meaningQ' + (index + 1) + 'Value').textContent = selected[index] ? element.value : '未选择';
            });
            if (!selected.every(Boolean)) {
                document.getElementById('meaningTotalScore').textContent = '待评估';
                document.getElementById('meaningInterpretation').textContent = '请选择三项后查看结果';
                return;
            }

            const total = inputs.reduce((sum, element) => sum + parseInt(element.value, 10), 0);
            document.getElementById('meaningTotalScore').textContent = total;
            document.getElementById('meaningInterpretation').textContent = getMeaningQuizInterpretation(total);
        }

        function getMeaningQuizInterpretation(total) {
            if (total >= 27) return '推进流畅';
            if (total >= 21) return '推进稳定';
            if (total >= 15) return '存在阻滞';
            return '需拆小起步';
        }

        function saveMeaningQuiz() {
            const inputs = [1, 2, 3].map(index => document.getElementById('meaningQ' + index));
            if (inputs.some(input => input.dataset.selected !== 'true')) {
                alert('请先选择三项评分，再保存自评。');
                return;
            }
            const q1 = parseInt(inputs[0].value, 10);
            const q2 = parseInt(inputs[1].value, 10);
            const q3 = parseInt(inputs[2].value, 10);
            const total = q1 + q2 + q3;

            const records = JSON.parse(localStorage.getItem('vitaflow_meaning_quiz') || '[]');
            records.unshift({ id: Date.now(), q1, q2, q3, total, date: new Date().toISOString() });
            localStorage.setItem('vitaflow_meaning_quiz', JSON.stringify(records));
            alert('主线推进自评已保存');
            renderMeaningQuizHistory();
            renderMeaningQuizChart();
            if (typeof renderMeaningQuizBoard === 'function' && document.getElementById('meaningQuizBoard')) renderMeaningQuizBoard();
            if (typeof renderMeaningQuizHistoryChart === 'function' && document.getElementById('meaningQuizHistoryChart')) renderMeaningQuizHistoryChart();
        }

        function renderMeaningQuizHistory() {
            const records = JSON.parse(localStorage.getItem('vitaflow_meaning_quiz') || '[]');
            const list = document.getElementById('meaningQuizHistoryList');
            if (!list) return;
            if (records.length === 0) {
                list.innerHTML = '<div style="text-align: center; color: var(--muted); font-size: 0.84rem; padding: 10px;">暂无自评记录</div>';
                return;
            }

            list.innerHTML = records.slice(0, 5).map(record => {
                const date = new Date(record.date);
                const dateStr = `${date.getMonth() + 1}/${date.getDate()}`;
                return `
                    <div onclick="showMeaningQuizDetail(${inlineHandlerArg(record.id)})" style="padding: 6px 8px; background: var(--surface-muted); border-radius: 10px; margin-bottom: 4px; cursor: pointer; display: flex; justify-content: space-between; align-items: center;">
                        <span style="font-size: 0.8rem; color: var(--text);">${dateStr}</span>
                        <span style="font-size: 0.86rem; font-weight: 600; color: var(--accent);">${escapeHtml(record.total)} 分</span>
                    </div>
                `;
            }).join('');
        }

        let meaningQuizChart = null;
        let meaningQuizHistoryChart = null;

        function renderMeaningQuizChart() {
            const records = JSON.parse(localStorage.getItem('vitaflow_meaning_quiz') || '[]');
            const ctx = document.getElementById('meaningQuizChart');
            if (!ctx) return;
            const sortedRecords = [...records].slice(0, 10).reverse();
            if (sortedRecords.length === 0) return;

            const labels = sortedRecords.map(r => {
                const date = new Date(r.date);
                return `${date.getMonth() + 1}/${date.getDate()}`;
            });
            if (meaningQuizChart) meaningQuizChart.destroy();

            meaningQuizChart = createVitaFlowChart(ctx, {
                type: 'line',
                data: {
                    labels,
                    datasets: [{
                        label: '推进自评',
                        data: sortedRecords.map(r => r.total),
                        borderColor: '#6366f1',
                        backgroundColor: 'rgba(99, 102, 241, 0.12)',
                        fill: true,
                        tension: 0.3,
                        pointRadius: 3,
                        pointBackgroundColor: '#6366f1'
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        y: { min: 0, max: 30, ticks: { stepSize: 10 } },
                        x: { ticks: { font: { size: 10 } } }
                    }
                }
            });
        }

        function renderMeaningQuizHistoryChart() {
            const records = JSON.parse(localStorage.getItem('vitaflow_meaning_quiz') || '[]');
            const ctx = document.getElementById('meaningQuizHistoryChart');
            if (!ctx) return;
            const sortedRecords = [...records].slice(0, 15).reverse();
            if (sortedRecords.length === 0) return;

            const labels = sortedRecords.map(r => {
                const date = new Date(r.date);
                return `${date.getMonth() + 1}/${date.getDate()}`;
            });
            if (meaningQuizHistoryChart) meaningQuizHistoryChart.destroy();

            meaningQuizHistoryChart = createVitaFlowChart(ctx, {
                type: 'line',
                data: {
                    labels,
                    datasets: [{
                        label: '推进自评总分',
                        data: sortedRecords.map(r => r.total),
                        borderColor: '#6366f1',
                        backgroundColor: 'rgba(99, 102, 241, 0.12)',
                        fill: false,
                        tension: 0.3,
                        pointRadius: 4,
                        pointBackgroundColor: '#6366f1',
                        borderWidth: 2
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        y: { min: 0, max: 30, ticks: { stepSize: 5, color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' } },
                        x: { ticks: { font: { size: 10 }, color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' } }
                    }
                }
            });
        }

        function readEditedQuizValues(record) {
            const labels = ['① 主线启动流畅度 (1-10):', '② 单块聚焦度 (1-10):', '③ 交付闭环感 (1-10):'];
            const next = [record.q1, record.q2, record.q3];
            for (let i = 0; i < 3; i++) {
                const input = prompt(labels[i], String(next[i]));
                if (input === null) return null;
                const value = Math.max(1, Math.min(10, parseInt(input, 10) || 1));
                next[i] = value;
            }
            return next;
        }

        function applyEditedQuizRecord(recordId, values, onDone) {
            const records = JSON.parse(localStorage.getItem('vitaflow_meaning_quiz') || '[]');
            const record = records.find(r => r.id === recordId);
            if (!record || !values) return;
            [record.q1, record.q2, record.q3] = values;
            record.total = record.q1 + record.q2 + record.q3;
            localStorage.setItem('vitaflow_meaning_quiz', JSON.stringify(records));
            renderMeaningQuizHistory();
            renderMeaningQuizChart();
            if (onDone) onDone();
        }

        function showMeaningQuizDetail(id) {
            const records = JSON.parse(localStorage.getItem('vitaflow_meaning_quiz') || '[]');
            const record = records.find(r => r.id === id);
            if (!record) return;
            applyEditedQuizRecord(id, readEditedQuizValues(record), null);
        }

        function editMeaningQuizRecord(id) {
            const records = JSON.parse(localStorage.getItem('vitaflow_meaning_quiz') || '[]');
            const record = records.find(r => r.id === id);
            if (!record) return;
            applyEditedQuizRecord(id, readEditedQuizValues(record), () => {
                renderMeaningQuizBoard();
                renderMeaningQuizHistoryChart();
            });
        }

        function renderMeaningQuizBoard() {
            const board = document.getElementById('meaningQuizBoard');
            if (!board) return;
            const records = JSON.parse(localStorage.getItem('vitaflow_meaning_quiz') || '[]');
            if (records.length === 0) {
                board.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 20px;">暂无自评记录</div>';
                return;
            }
            board.innerHTML = records.map(record => {
                const date = new Date(record.date);
                const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
                return `
                    <div style="padding: 14px; background: var(--surface-muted); border-radius: 10px; margin-bottom: 12px; border: 1px solid var(--border);">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px solid var(--border);">
                            <span style="font-weight: 600; color: var(--text); font-size: 0.88rem;">${dateStr}</span>
                            <button onclick="editMeaningQuizRecord(${inlineHandlerArg(record.id)})" style="background: var(--surface); color: var(--accent); border: 1px solid var(--border); border-radius: 10px; padding: 4px 12px; cursor: pointer; font-size: 0.8rem;">编辑</button>
                        </div>
                        <div style="text-align: center; margin-bottom: 10px;">
                            <span style="font-size: 1.8rem; font-weight: 700; color: var(--accent);">${escapeHtml(record.total)}</span><span style="color: var(--muted); font-size: 0.9rem;"> /30</span>
                            <div style="font-size: 0.88rem; color: var(--muted); margin-top: 2px;">${getMeaningQuizInterpretation(Number(record.total) || 0)}</div>
                        </div>
                        <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; text-align: center;">
                            <div style="padding: 8px; background: var(--surface); border-radius: 10px;"><div style="font-size: 0.76rem; color: var(--muted);">主线启动流畅度</div><div style="font-weight: 700; color: var(--text);">${escapeHtml(record.q1)}</div></div>
                            <div style="padding: 8px; background: var(--surface); border-radius: 10px;"><div style="font-size: 0.76rem; color: var(--muted);">单块聚焦度</div><div style="font-weight: 700; color: var(--text);">${escapeHtml(record.q2)}</div></div>
                            <div style="padding: 8px; background: var(--surface); border-radius: 10px;"><div style="font-size: 0.76rem; color: var(--muted);">交付闭环感</div><div style="font-weight: 700; color: var(--text);">${escapeHtml(record.q3)}</div></div>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function renderPomodoroGrid() {
            const grid = document.getElementById('pomodoroGrid');
            if (!grid) return;
            const records = JSON.parse(localStorage.getItem('vitaflow_pomodoro') || '[]');
            const today = new Date();
            let html = '';
            for (let i = 6; i >= 0; i--) {
                const d = new Date(today);
                d.setDate(d.getDate() - i);
                const dateStr = formatLocalDate(d);
                const dayRecords = records.filter(r => formatLocalDate(new Date(r.date)) === dateStr);
                const count = dayRecords.length;
                const totalTime = dayRecords.reduce((sum, r) => sum + (Number(r.duration) || 0), 0);
                const dayNames = ['日', '一', '二', '三', '四', '五', '六'];
                html += `
                    <div class="pomodoro-item">
                        <div class="pomodoro-day">周${dayNames[d.getDay()]}</div>
                        <div class="pomodoro-count">${count}</div>
                        <div class="pomodoro-time">${totalTime}分钟</div>
                    </div>
                `;
            }
            grid.innerHTML = html;
        }

        function renderPomodoroStats() {
            const records = JSON.parse(localStorage.getItem('vitaflow_pomodoro') || '[]');
            const totalCount = records.length;
            const totalTime = records.reduce((sum, r) => sum + (Number(r.duration) || 0), 0);
            const avgCount = totalCount > 0 ? (totalCount / 7).toFixed(1) : 0;
            const setText = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
            setText('pomodoroTotalCount', totalCount);
            setText('pomodoroTotalTime', totalTime);
            setText('pomodoroAvgCount', avgCount);
            setText('pomodoroBestStreak', Math.max(0, Math.floor(totalCount / 7)));
            renderPomodoroHistory();
            renderPomodoroChart();
        }

        function renderPomodoroChart() {
            const ctx = document.getElementById('pomodoroChart');
            if (!ctx) return;
            const records = JSON.parse(localStorage.getItem('vitaflow_pomodoro') || '[]');
            const labels = [];
            const data = [];
            for (let i = 6; i >= 0; i--) {
                const d = new Date();
                d.setDate(d.getDate() - i);
                const dateStr = formatLocalDate(d);
                labels.push((d.getMonth() + 1) + '/' + d.getDate());
                data.push(records.filter(r => formatLocalDate(new Date(r.date)) === dateStr).length);
            }
            if (window.pomodoroChartInstance) window.pomodoroChartInstance.destroy();
            window.pomodoroChartInstance = createVitaFlowChart(ctx, {
                type: 'bar',
                data: { labels, datasets: [{ label: '专注次数', data, backgroundColor: 'rgba(16, 185, 129, 0.3)', borderColor: '#10b981', borderWidth: 2 }] },
                options: { responsive: true, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' } }, y: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' }, suggestedMin: 0 } } }
            });
        }

        function renderPomodoroHistory() {
            const listEl = document.getElementById('pomodoroHistoryList');
            if (!listEl) return;
            const records = JSON.parse(localStorage.getItem('vitaflow_pomodoro') || '[]');
            if (records.length === 0) {
                listEl.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 24px;">暂无专注记录</div>';
                return;
            }
            listEl.innerHTML = records.slice(0, 20).map(r => `
                <div class="history-item">
                    <span class="history-date">${escapeHtml(new Date(r.date).toLocaleString())}</span>
                    <span style="color: var(--accent); font-weight: 600;">${escapeHtml(r.duration)} 分钟</span>
                </div>
            `).join('');
        }

        function addWeeklyReview() {
            const startDate = document.getElementById('reviewStartDate').value;
            const endDate = document.getElementById('reviewEndDate').value;
            if (!startDate || !endDate) { alert('请选择开始和结束日期'); return; }
            const reviews = JSON.parse(localStorage.getItem('vitaflow_reviews') || '[]');
            reviews.unshift({
                id: Date.now(),
                startDate,
                endDate,
                emotion: '',
                achievements: '',
                questions: '',
                nextDirection: '',
                created: new Date().toISOString()
            });
            localStorage.setItem('vitaflow_reviews', JSON.stringify(reviews));
            document.getElementById('reviewStartDate').value = '';
            document.getElementById('reviewEndDate').value = '';
            renderReviewList();
            updateMediaCounts();
        }

        function openReviewSection() {
            const reviewList = document.getElementById('reviewList');
            if (!reviewList) return;
            renderReviewList();
            updateMediaCounts();
            const details = typeof reviewList.closest === 'function' ? reviewList.closest('details') : null;
            if (details) details.open = true;
            if (typeof reviewList.scrollIntoView === 'function') reviewList.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }

        function renderReviewList() {
            const listEl = document.getElementById('reviewList');
            if (!listEl) return;
            const reviews = JSON.parse(localStorage.getItem('vitaflow_reviews') || '[]');
            if (reviews.length === 0) {
                listEl.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 24px;">暂无交付复盘，选择日期后点击「新建复盘周」</div>';
                return;
            }
            listEl.innerHTML = reviews.map((r, index) => `
                <div class="review-card" onclick="openReviewDetail(${inlineHandlerArg(r.id)})">
                    <div class="review-header">
                        <div class="review-title">每周交付复盘 #${reviews.length - index}</div>
                        <div class="review-dates">${escapeHtml(r.startDate)} 至 ${escapeHtml(r.endDate)}</div>
                    </div>
                    <div style="font-size: 0.84rem; color: var(--muted);">
                        ${r.emotion ? '已记录状态与节律' : '未记录状态与节律'} · ${r.achievements ? '已记录核心交付' : '未记录核心交付'}
                    </div>
                </div>
            `).join('');
        }

        function openReviewDetail(id) {
            const reviews = JSON.parse(localStorage.getItem('vitaflow_reviews') || '[]');
            const review = reviews.find(r => r.id === id);
            if (!review) return;
            document.getElementById('mainPage').style.display = 'none';
            document.querySelectorAll('.detail-page').forEach(p => p.classList.remove('active'));
            document.getElementById('reviewDetailPage').classList.add('active');
            document.getElementById('reviewDetailContent').innerHTML = `
                <div class="review-card">
                    <div class="review-header">
                        <div class="review-title">每周交付复盘</div>
                        <div class="review-dates">${escapeHtml(review.startDate)} 至 ${escapeHtml(review.endDate)}</div>
                    </div>
                    <div class="review-section">
                        <div class="review-section-title">本周状态与节律</div>
                        <textarea class="review-textarea" id="reviewEmotion" placeholder="记录本周作息、睡眠、专注度与实际耗时分布...">${escapeHtml(review.emotion)}</textarea>
                    </div>
                    <div class="review-section">
                        <div class="review-section-title">本周核心交付</div>
                        <textarea class="review-textarea" id="reviewAchievements" placeholder="记录本周论文、实验、代码或求职投递的实际产出...">${escapeHtml(review.achievements)}</textarea>
                    </div>
                    <div class="review-section">
                        <div class="review-section-title">阻塞点与待核实</div>
                        <textarea class="review-textarea" id="reviewQuestions" placeholder="哪些环节卡住？哪些假设或数据仍需核实？">${escapeHtml(review.questions)}</textarea>
                    </div>
                    <div class="review-section">
                        <div class="review-section-title">下周 WIP 排序</div>
                        <textarea class="review-textarea" id="reviewNext" placeholder="按优先级列出下周 WIP（不超过 3 件）与各自验收边界...">${escapeHtml(review.nextDirection)}</textarea>
                    </div>
                    <div style="margin-top: 18px; display: flex; gap: 10px;">
                        <button class="add-btn" onclick="saveReview(${inlineHandlerArg(review.id)})">保存复盘</button>
                        <button class="add-btn" style="background: var(--surface); color: #b91c1c; border-color: var(--border);" onclick="deleteReview(${inlineHandlerArg(review.id)})">删除复盘</button>
                    </div>
                </div>
            `;
        }

        function saveReview(id) {
            const reviews = JSON.parse(localStorage.getItem('vitaflow_reviews') || '[]');
            const index = reviews.findIndex(r => r.id === id);
            if (index >= 0) {
                reviews[index].emotion = document.getElementById('reviewEmotion').value;
                reviews[index].achievements = document.getElementById('reviewAchievements').value;
                reviews[index].questions = document.getElementById('reviewQuestions').value;
                reviews[index].nextDirection = document.getElementById('reviewNext').value;
                localStorage.setItem('vitaflow_reviews', JSON.stringify(reviews));
                alert('复盘已保存');
                goBack();
                renderReviewList();
                updateMediaCounts();
            }
        }

        function deleteReview(id) {
            if (!confirm('确定要删除这篇复盘吗？')) return;
            let reviews = JSON.parse(localStorage.getItem('vitaflow_reviews') || '[]');
            reviews = reviews.filter(r => r.id !== id);
            localStorage.setItem('vitaflow_reviews', JSON.stringify(reviews));
            goBack();
            renderReviewList();
            updateMediaCounts();
        }

        function renderEmotionBoard() {
            const board = document.getElementById('emotionBoard');
            if (!board) return;
            board.innerHTML = '';
            const happiness = JSON.parse(localStorage.getItem('vitaflow_happiness') || '{}');
            const yearEl = document.getElementById('emotionYear');
            const monthEl = document.getElementById('emotionMonth');
            const selectedYear = Number.parseInt(yearEl ? yearEl.value : '', 10);
            const selectedMonth = Number.parseInt(monthEl ? monthEl.value : '', 10);
            const year = Number.isInteger(selectedYear) ? selectedYear : new Date().getFullYear();
            const month = Number.isInteger(selectedMonth) ? selectedMonth : new Date().getMonth();

            const firstDay = new Date(year, month, 1).getDay();
            const daysInMonth = new Date(year, month + 1, 0).getDate();
            const todayStr = formatLocalDate(new Date());
            const describeScore = value => {
                const numeric = Number(value);
                if (numeric <= 2) return { label: '低落', color: 'var(--danger-text)', bg: 'rgba(220, 38, 38, 0.10)' };
                if (numeric <= 4) return { label: '偏低', color: 'var(--warn-text)', bg: 'rgba(234, 88, 12, 0.10)' };
                if (numeric <= 6) return { label: '平稳', color: 'var(--physical-text)', bg: 'rgba(37, 99, 235, 0.10)' };
                if (numeric <= 8) return { label: '良好', color: 'var(--emotional-text)', bg: 'rgba(14, 165, 233, 0.10)' };
                if (numeric <= 9) return { label: '积极', color: 'var(--focus-text)', bg: 'rgba(16, 185, 129, 0.10)' };
                return { label: '极佳', color: 'var(--success-text)', bg: 'rgba(16, 185, 129, 0.10)' };
            };

            let dayIndex = 0;
            for (let i = 0; i < 42; i++) {
                if (i < firstDay || dayIndex >= daysInMonth) {
                    board.innerHTML += '<div style="visibility: hidden;"></div>';
                } else {
                    const dayNum = dayIndex + 1;
                    const dateStr = formatLocalDate(new Date(year, month, dayNum));
                    const hasScore = Object.prototype.hasOwnProperty.call(happiness, dateStr) && happiness[dateStr] !== null && happiness[dateStr] !== '';
                    const status = hasScore ? describeScore(happiness[dateStr]) : null;
                    const isToday = dateStr === todayStr;
                    const bg = status ? status.bg : 'var(--surface-muted)';
                    const borderColor = isToday ? 'var(--accent)' : 'var(--border)';
                    const textColor = status ? status.color : 'var(--muted)';
                    const labelHtml = status ? status.label + ' ' + escapeHtml(happiness[dateStr]) : '—';
                    board.innerHTML += `
                        <div style="background: ${bg}; border-radius: 10px; padding: 8px 4px; text-align: center; border: 1px solid ${borderColor}; cursor: pointer;"
                             onclick="showEmojiSelector(${inlineHandlerArg(dateStr)}, ${dayNum}, this)" title="选择 ${dateStr} 情绪状态">
                            <div style="font-size: 0.72rem; color: var(--muted); margin-bottom: 2px;">${dayNum}</div>
                            <div style="font-size: 0.78rem; font-weight: 600; color: ${textColor}; white-space: nowrap;">${labelHtml}</div>
                        </div>
                    `;
                    dayIndex++;
                }
            }
            renderDefaultEmotionChart();
        }

        function showEmojiSelector(dateStr, day, element) {
            const options = [
                { score: 1, label: '低落', color: 'var(--danger-text)', bg: 'rgba(220, 38, 38, 0.10)' },
                { score: 3, label: '偏低', color: 'var(--warn-text)', bg: 'rgba(234, 88, 12, 0.10)' },
                { score: 5, label: '平稳', color: 'var(--physical-text)', bg: 'rgba(37, 99, 235, 0.10)' },
                { score: 7, label: '良好', color: 'var(--emotional-text)', bg: 'rgba(14, 165, 233, 0.10)' },
                { score: 9, label: '积极', color: 'var(--focus-text)', bg: 'rgba(16, 185, 129, 0.10)' },
                { score: 10, label: '极佳', color: 'var(--success-text)', bg: 'rgba(16, 185, 129, 0.10)' }
            ];

            const selector = document.createElement('div');
            selector.setAttribute('data-emotion-popup', '1');
            selector.style.cssText = 'position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); background: var(--surface, #fff); color: var(--text, #18202c); border: 1px solid var(--border, #dce2ea); border-radius: 14px; padding: 22px; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.2); z-index: 3000; width: min(380px, 90vw);';
            selector.innerHTML = `
                <div style="font-weight: 700; margin-bottom: 6px; text-align: center;">选择情绪状态分值</div>
                <div style="font-size: 0.8rem; color: var(--muted, #5c6878); margin-bottom: 14px; text-align: center;">${escapeHtml(dateStr)}</div>
                <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px;">
                    ${options.map(e => `<button onclick="setHappiness(${inlineHandlerArg(dateStr)}, ${e.score}, '', this)" style="padding: 10px 6px; font-size: 0.86rem; font-weight: 600; color: ${e.color}; border: 1px solid var(--border, #dce2ea); border-radius: 10px; background: ${e.bg}; cursor: pointer;">${e.label} ${e.score}</button>`).join('')}
                </div>
                <button onclick="this.closest('[data-emotion-popup]').remove()" style="width: 100%; margin-top: 14px; padding: 9px; border: 1px solid var(--border, #dce2ea); border-radius: 10px; background: transparent; color: var(--text, #18202c); cursor: pointer;">取消</button>
            `;
            document.body.appendChild(selector);
        }

        function setHappiness(dateStr, score, emoji, btn) {
            const happiness = JSON.parse(localStorage.getItem('vitaflow_happiness') || '{}');
            happiness[dateStr] = score;
            localStorage.setItem('vitaflow_happiness', JSON.stringify(happiness));
            const popup = btn && typeof btn.closest === 'function' ? btn.closest('[data-emotion-popup]') : (btn ? btn.parentElement?.parentElement : null);
            if (popup) popup.remove();
            renderEmotionBoard();
            renderDefaultEmotionChart();
            if (typeof renderCalendar === 'function') renderCalendar();
            if (typeof syncLocalDataNow === 'function') syncLocalDataNow('vitaflow_happiness');
        }

        function renderDefaultEmotionChart() {
            const happiness = JSON.parse(localStorage.getItem('vitaflow_happiness') || '{}');
            const labels = [];
            const data = [];

            for (let i = 6; i >= 0; i--) {
                const d = new Date();
                d.setDate(d.getDate() - i);
                const dateStr = formatLocalDate(d);
                labels.push((d.getMonth() + 1) + '/' + d.getDate());
                data.push(happiness[dateStr] ?? null);
            }
            renderEmotionChart(labels, data);
        }

        function renderEmotionChartWithRange() {
            const startDate = document.getElementById('emotionStartDate').value;
            const endDate = document.getElementById('emotionEndDate').value;
            if (!startDate || !endDate) {
                alert('请选择开始和结束日期');
                return;
            }
            const start = parseLocalDate(startDate);
            const end = parseLocalDate(endDate);
            if (start > end) {
                alert('开始日期不能晚于结束日期');
                return;
            }

            const happiness = JSON.parse(localStorage.getItem('vitaflow_happiness') || '{}');
            const labels = [];
            const data = [];
            const current = new Date(start);
            while (current <= end) {
                const dateStr = formatLocalDate(current);
                labels.push((current.getMonth() + 1) + '/' + current.getDate());
                data.push(happiness[dateStr] ?? null);
                current.setDate(current.getDate() + 1);
            }
            renderEmotionChart(labels, data);
        }

        function renderEmotionChart(labels, data) {
            const canvas = document.getElementById('emotionChart');
            if (!canvas) return;
            const ctx = canvas.getContext('2d');
            if (window.emotionChart) window.emotionChart.destroy();

            window.emotionChart = createVitaFlowChart(ctx, {
                type: 'line',
                data: {
                    labels: labels,
                    datasets: [{
                        label: '情绪状态分值',
                        data: data,
                        borderColor: '#0ea5e9',
                        borderWidth: 2,
                        backgroundColor: 'transparent',
                        tension: 0.3,
                        fill: false,
                        pointBackgroundColor: '#0ea5e9',
                        pointRadius: 4,
                        pointBorderWidth: 1,
                        pointBorderColor: '#ffffff'
                    }]
                },
                options: {
                    responsive: true,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { ticks: { color: '#5c6878', font: { size: 10 } }, grid: { color: 'rgba(148, 163, 184, 0.2)' } },
                        y: { ticks: { color: '#5c6878', stepSize: 2 }, grid: { color: 'rgba(148, 163, 184, 0.2)' }, min: 0, max: 10 }
                    }
                }
            });
        }

        function saveEmotionNotes() {
            const notesInput = document.getElementById('emotionNotes');
            const notes = notesInput.value.trim();
            if (!notes) {
                alert('请输入客观诱因记录');
                return;
            }
            const startDate = document.getElementById('emotionStartDate').value;
            const endDate = document.getElementById('emotionEndDate').value;
            const timeRange = startDate && endDate ? `${startDate} 至 ${endDate}` : '未指定区间';

            const emotionNotesList = JSON.parse(localStorage.getItem('vitaflow_emotion_notes') || '[]');
            emotionNotesList.unshift({ id: Date.now(), notes, timeRange, created: new Date().toISOString() });
            localStorage.setItem('vitaflow_emotion_notes', JSON.stringify(emotionNotesList));
            notesInput.value = '';
            renderEmotionNotesList();
            if (typeof syncLocalDataNow === 'function') syncLocalDataNow('vitaflow_emotion_notes');
        }

        function renderEmotionNotesList() {
            const el = document.getElementById('emotionNotesList');
            if (!el) return;
            const notesList = JSON.parse(localStorage.getItem('vitaflow_emotion_notes') || '[]');
            if (notesList.length === 0) {
                el.innerHTML = '<div style="text-align: center; color: var(--muted); font-size: 0.86rem;">暂无诱因记录</div>';
                return;
            }
            el.innerHTML = notesList.slice(0, 8).map(item => `
                <div style="background: var(--surface-muted); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px;">
                    <div style="font-size: 0.76rem; color: var(--accent); margin-bottom: 4px;">${escapeHtml(item.timeRange || '')}</div>
                    <div style="font-size: 0.88rem; color: var(--text); line-height: 1.55; white-space: pre-wrap;">${escapeHtml(item.notes)}</div>
                    <div style="font-size: 0.72rem; color: var(--muted); margin-top: 4px;">${escapeHtml(new Date(item.created).toLocaleString())}</div>
                </div>
            `).join('');
        }

        // 技术对话与排障沉淀模块
        let deepseekCurrentCategory = null;
        let deepseekCurrentPopup = null;

        function closeDeepseekPopup() {
            if (deepseekCurrentPopup) {
                deepseekCurrentPopup.remove();
                deepseekCurrentPopup = null;
            }
        }

        function openIdeasTab(tab) {
            document.getElementById('mainPage').style.display = 'none';
            document.querySelectorAll('.detail-page').forEach(p => p.classList.remove('active'));
            document.getElementById('ideasPage').classList.add('active');
            switchMediaTab('ideas', tab);
            if (tab === 'vault') renderIdeaVault();
            else if (tab === 'skills') renderSkillsList();
            else if (tab === 'list') renderIdeasDocs();
            updateMediaCounts();
        }

        function openDeepSeekDetail() {
            document.getElementById('mainPage').style.display = 'none';
            document.querySelectorAll('.detail-page').forEach(p => p.classList.remove('active'));
            document.getElementById('deepseekPage').classList.add('active');
            renderDeepSeekCategories();
            renderDeepSeekDocs();
            updateDeepseekCount();
        }

        function renderDeepSeekCategories() {
            const el = document.getElementById('deepseekCategories');
            if (!el) return;
            const categories = JSON.parse(localStorage.getItem('vitaflow_deepseek_categories') || '[]');
            const docs = JSON.parse(localStorage.getItem('vitaflow_deepseek_docs') || '[]');

            let html = `
                <div onclick="selectDeepseekCategory(null)" style="padding: 9px 10px; border-radius: 10px; cursor: pointer; margin-bottom: 6px; ${deepseekCurrentCategory === null ? 'background: var(--accent); color: var(--accent-contrast);' : 'background: var(--surface-muted); color: var(--text);'}">
                    全部文档 <span style="float: right; font-size: 0.8rem;">${docs.length}</span>
                </div>
            `;
            categories.forEach(cat => {
                const count = docs.filter(d => d.category === cat.id).length;
                const label = (cat.emoji ? escapeHtml(cat.emoji) + ' ' : '') + escapeHtml(cat.name);
                html += `
                    <div onclick="selectDeepseekCategory(${inlineHandlerArg(cat.id)})" style="padding: 9px 10px; border-radius: 10px; cursor: pointer; margin-bottom: 6px; ${deepseekCurrentCategory === cat.id ? 'background: var(--accent); color: var(--accent-contrast);' : 'background: var(--surface-muted); color: var(--text);'}">
                        <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                            <span>${label}</span>
                            <div style="display: flex; gap: 6px; align-items: center;">
                                <span style="font-size: 0.8rem;">${count}</span>
                                <button onclick="event.stopPropagation(); deleteDeepseekCategory(${inlineHandlerArg(cat.id)})" style="background: none; border: none; color: inherit; cursor: pointer; opacity: 0.8; padding: 0 3px;" title="删除分类">×</button>
                            </div>
                        </div>
                    </div>
                `;
            });
            el.innerHTML = html;
        }

        function selectDeepseekCategory(catId) {
            deepseekCurrentCategory = catId;
            const categories = JSON.parse(localStorage.getItem('vitaflow_deepseek_categories') || '[]');
            const titleEl = document.getElementById('deepseekCurrentTitle');
            if (titleEl) {
                const cat = catId === null ? null : categories.find(c => c.id === catId);
                titleEl.textContent = cat ? cat.name : '全部文档';
            }
            renderDeepSeekCategories();
            renderDeepSeekDocs();
        }

        function addDeepSeekCategory() {
            const name = prompt('请输入分类名称（如：CUDA 排障、Prompt 模板、模型选型）：');
            if (!name || !name.trim()) return;
            const categories = JSON.parse(localStorage.getItem('vitaflow_deepseek_categories') || '[]');
            categories.push({ id: Date.now().toString(), name: name.trim(), emoji: '' });
            localStorage.setItem('vitaflow_deepseek_categories', JSON.stringify(categories));
            renderDeepSeekCategories();
        }

        function deleteDeepseekCategory(catId) {
            const categories = JSON.parse(localStorage.getItem('vitaflow_deepseek_categories') || '[]');
            const categoryIndex = categories.findIndex(c => c.id === catId);
            if (categoryIndex < 0) return;
            if (!confirm('确定要删除这个分类吗？文档不会被删除，只是移出该分类。')) return;

            const docs = JSON.parse(localStorage.getItem('vitaflow_deepseek_docs') || '[]');
            docs.forEach(doc => {
                if (doc.category === catId) doc.category = null;
            });
            categories.splice(categoryIndex, 1);
            localStorage.setItem('vitaflow_deepseek_categories', JSON.stringify(categories));
            localStorage.setItem('vitaflow_deepseek_docs', JSON.stringify(docs));

            if (deepseekCurrentCategory === catId) {
                deepseekCurrentCategory = null;
                const titleEl = document.getElementById('deepseekCurrentTitle');
                if (titleEl) titleEl.textContent = '全部文档';
            }
            renderDeepSeekCategories();
            renderDeepSeekDocs();
        }

        function renderDeepSeekDocs(searchTerm = '') {
            const el = document.getElementById('deepseekDocs');
            if (!el) return;
            let docs = JSON.parse(localStorage.getItem('vitaflow_deepseek_docs') || '[]');
            if (deepseekCurrentCategory !== null) docs = docs.filter(d => d.category === deepseekCurrentCategory);
            if (searchTerm) {
                const term = searchTerm.toLowerCase();
                docs = docs.filter(d => (d.title || '').toLowerCase().includes(term) || (d.content || '').toLowerCase().includes(term));
            }
            docs.sort((a, b) => new Date(b.date) - new Date(a.date));
            const categories = JSON.parse(localStorage.getItem('vitaflow_deepseek_categories') || '[]');

            if (docs.length === 0) {
                el.innerHTML = '<div style="color: var(--muted); padding: 28px; grid-column: 1 / -1; text-align: center;">暂无沉淀文档，点击「新建沉淀」记录关键对话或排障结论。</div>';
                return;
            }
            el.innerHTML = docs.map(doc => {
                const cat = categories.find(c => c.id === doc.category);
                const date = new Date(doc.date);
                const dateStr = isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
                const content = String(doc.content || '');
                const preview = content.slice(0, 90) + (content.length > 90 ? '...' : '');
                return `
                    <div class="doc-card" onclick="openDeepseekDocDetail(${inlineHandlerArg(doc.id)})" style="margin-bottom: 0;">
                        <div class="doc-title"><span>${escapeHtml(doc.title)}</span></div>
                        <div class="doc-preview" style="white-space: pre-wrap;">${escapeHtml(preview)}</div>
                        <div class="doc-meta" style="display: flex; justify-content: space-between; gap: 8px;">
                            <span>${dateStr}</span>
                            ${cat ? `<span style="color: var(--accent);">${escapeHtml(cat.name)}</span>` : ''}
                        </div>
                    </div>
                `;
            }).join('');
        }

        function openDeepSeekEditor(docId = null) {
            closeDeepseekPopup();
            const docs = JSON.parse(localStorage.getItem('vitaflow_deepseek_docs') || '[]');
            const categories = JSON.parse(localStorage.getItem('vitaflow_deepseek_categories') || '[]');
            const doc = docId ? docs.find(d => d.id === docId) : null;

            deepseekCurrentPopup = document.createElement('div');
            deepseekCurrentPopup.style.cssText = 'position: fixed; inset: 0; background: rgba(15, 23, 42, 0.5); z-index: 3000;';
            deepseekCurrentPopup.innerHTML = `
                <div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); background: var(--surface, #fff); border: 1px solid var(--border, #dce2ea); border-radius: 14px; padding: 22px; max-width: 700px; width: 92%; max-height: 90vh; overflow-y: auto; color: var(--text, #18202c);">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
                        <div style="font-weight: 700; font-size: 1.1rem;">${doc ? '编辑沉淀' : '新建沉淀'}</div>
                        <button onclick="closeDeepseekPopup()" style="background: none; border: none; font-size: 1.4rem; cursor: pointer; color: var(--muted, #5c6878);">×</button>
                    </div>
                    <div style="margin-bottom: 12px;">
                        <label class="form-label">标题</label>
                        <input type="text" class="form-input" id="deepseekDocTitle" placeholder="如：CUDA OOM 排障记录 / 模型选型对比结论" style="width: 100%;" value="${doc ? escapeHtml(doc.title) : ''}">
                    </div>
                    <div style="margin-bottom: 12px;">
                        <label class="form-label">归类（可选）</label>
                        <select class="form-select" id="deepseekDocCategory" style="width: 100%;">
                            <option value="">不归类</option>
                            ${categories.map(cat => `<option value="${escapeHtml(cat.id)}" ${doc && doc.category === cat.id ? 'selected' : ''}>${escapeHtml(cat.name)}</option>`).join('')}
                        </select>
                    </div>
                    <div style="margin-bottom: 16px;">
                        <label class="form-label">内容</label>
                        <textarea class="text-editor" id="deepseekDocContent" placeholder="记录关键 Prompt、报错栈、根因分析、模型对比数据与最终结论..." style="width: 100%; height: 280px;">${doc ? escapeHtml(doc.content) : ''}</textarea>
                    </div>
                    <div style="display: flex; gap: 10px;">
                        <button class="add-btn" onclick="saveDeepseekDoc(${inlineHandlerArg(docId)})">保存</button>
                        <button class="add-btn" style="background: var(--surface-muted); color: var(--text); border-color: var(--border);" onclick="closeDeepseekPopup()">取消</button>
                    </div>
                </div>
            `;
            document.body.appendChild(deepseekCurrentPopup);
        }

        function saveDeepseekDoc(docId) {
            const title = document.getElementById('deepseekDocTitle').value.trim();
            const content = document.getElementById('deepseekDocContent').value.trim();
            const category = document.getElementById('deepseekDocCategory').value;
            if (!title || !content) {
                alert('请填写标题和内容。');
                return;
            }

            const docs = JSON.parse(localStorage.getItem('vitaflow_deepseek_docs') || '[]');
            if (docId && docId !== 'null') {
                const index = docs.findIndex(d => d.id === docId);
                if (index >= 0) {
                    docs[index] = { ...docs[index], title, content, category: category || null, date: new Date().toISOString() };
                }
            } else {
                docs.push({ id: Date.now().toString(), title, content, category: category || null, date: new Date().toISOString() });
            }

            localStorage.setItem('vitaflow_deepseek_docs', JSON.stringify(docs));
            closeDeepseekPopup();
            renderDeepSeekDocs();
            renderDeepSeekCategories();
            updateDeepseekCount();
        }

        function openDeepseekDocDetail(docId) {
            closeDeepseekPopup();
            const docs = JSON.parse(localStorage.getItem('vitaflow_deepseek_docs') || '[]');
            const categories = JSON.parse(localStorage.getItem('vitaflow_deepseek_categories') || '[]');
            const doc = docs.find(d => d.id === docId);
            if (!doc) return;
            const cat = categories.find(c => c.id === doc.category);
            const date = new Date(doc.date);
            const dateStr = isNaN(date.getTime()) ? '' : date.toLocaleString();

            deepseekCurrentPopup = document.createElement('div');
            deepseekCurrentPopup.style.cssText = 'position: fixed; inset: 0; background: rgba(15, 23, 42, 0.5); z-index: 3000;';
            deepseekCurrentPopup.innerHTML = `
                <div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); background: var(--surface, #fff); border: 1px solid var(--border, #dce2ea); border-radius: 14px; padding: 22px; max-width: 720px; width: 92%; max-height: 88vh; overflow-y: auto; color: var(--text, #18202c);">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                        <div style="font-weight: 700; font-size: 1.1rem;">${escapeHtml(doc.title)}</div>
                        <button onclick="closeDeepseekPopup()" style="background: none; border: none; font-size: 1.4rem; cursor: pointer; color: var(--muted, #5c6878);">×</button>
                    </div>
                    <div style="display: flex; gap: 10px; font-size: 0.8rem; color: var(--muted, #5c6878); margin-bottom: 14px;">
                        <span>${dateStr}</span>
                        ${cat ? `<span style="color: var(--accent);">${escapeHtml(cat.name)}</span>` : ''}
                    </div>
                    <div style="background: var(--surface-muted, #f0f3f7); padding: 14px; border-radius: 10px; line-height: 1.7; white-space: pre-wrap; margin-bottom: 16px;">${escapeHtml(doc.content)}</div>
                    <div style="display: flex; gap: 10px; flex-wrap: wrap;">
                        <button class="add-btn" onclick="closeDeepseekPopup(); openDeepSeekEditor(${inlineHandlerArg(doc.id)})">编辑</button>
                        <button class="add-btn" style="background: var(--surface); color: #b91c1c; border-color: var(--border);" onclick="deleteDeepseekDoc(${inlineHandlerArg(doc.id)})">删除</button>
                        <button class="add-btn" style="background: var(--surface-muted); color: var(--text); border-color: var(--border);" onclick="closeDeepseekPopup()">关闭</button>
                    </div>
                </div>
            `;
            document.body.appendChild(deepseekCurrentPopup);
        }

        function deleteDeepseekDoc(docId) {
            if (!confirm('确定要删除这条沉淀文档吗？')) return;
            let docs = JSON.parse(localStorage.getItem('vitaflow_deepseek_docs') || '[]');
            docs = docs.filter(d => d.id !== docId);
            localStorage.setItem('vitaflow_deepseek_docs', JSON.stringify(docs));
            closeDeepseekPopup();
            renderDeepSeekDocs();
            renderDeepSeekCategories();
            updateDeepseekCount();
        }

        function searchDeepSeekDocs() {
            const input = document.getElementById('deepseekSearch');
            renderDeepSeekDocs(input ? input.value.trim() : '');
        }

        function updateDeepseekCount() {
            const el = document.getElementById('deepseekCount');
            if (!el) return;
            const docs = JSON.parse(localStorage.getItem('vitaflow_deepseek_docs') || '[]');
            el.textContent = (Array.isArray(docs) ? docs.length : 0) + ' 个文档';
        }

        // ============================================
        // VITAFLOW_MODULE: sync-and-backup
        function refreshVisibleData() {
            try {
                updateMainScores();
                renderCalendar();
                renderTodoList();
                renderTodoKanban();
                renderTasksDistribution();
                renderEmotionBoard();
                renderPomodoroGrid();
                renderReviewList();
                renderEmotionNotesList();
                updateMediaCounts();
                updateDeepseekCount();

                const activePage = document.querySelector('.detail-page.active');
                if (!activePage) return;
                if (activePage.id === 'deepseekPage') { renderDeepSeekCategories(); renderDeepSeekDocs(searchInputValue()); }
                if (activePage.id === 'ideasPage') {
                    const skillsTab = document.getElementById('ideas-skills');
                    const listTab = document.getElementById('ideas-list');
                    if (skillsTab && skillsTab.classList.contains('active')) renderSkillsList();
                    else if (listTab && listTab.classList.contains('active')) renderIdeasDocs();
                    else renderIdeaVault();
                }
                if (activePage.id === 'writingPage') renderWritingDocs();
                if (activePage.id === 'streakPage') { renderStreakHistory(); renderStreakChart(); renderStreakAnalysis(); }
                if (activePage.id === 'tasksPage') { renderAllTasks(); renderTasksDistribution(); }
                if (['physicalPage', 'emotionalPage', 'focusPage', 'meaningPage'].includes(activePage.id)) {
                    const key = activePage.id.replace('Page', '');
                    renderAccountChart(key);
                    renderHistory(key);
                }
            } catch (e) {
                console.warn('刷新可见数据失败:', e);
            }
        }

        function searchInputValue() {
            const input = document.getElementById('deepseekSearch');
            return input ? input.value.trim() : '';
        }

        // 读取当前 HTML 的源码字符串
        async function getCurrentHtmlSource() {
            const response = await fetch(window.location.href);
            if (!response.ok) throw new Error('无法读取自身源码 (HTTP ' + response.status + ')');
            return await response.text();
        }

        // 把数据注入到 HTML 源码中（替换占位符）
        function injectDataIntoHtml(html, data) {
            const safe = JSON.stringify(data)
                .replace(/</g, '\\u003c')
                .replace(/\u2028/g, '\\u2028')
                .replace(/\u2029/g, '\\u2029');
            // 构造新的注入块
            const block = '<script>window.EMBEDDED_DATA = ' + safe + ';<\/script>';
            // 先移除老的占位符
            const placeholder = /<script>\s*\/\*\s*__EMBEDDED_DATA_PLACEHOLDER__\s*\*\/\s*<\/script>/;
            if (placeholder.test(html)) {
                html = html.replace(placeholder, block);
            } else {
                // 移除老的 EMBEDDED_DATA 赋值块
                html = html.replace(/<script>window\.EMBEDDED_DATA\s*=\s*\{[\s\S]*?\};?<\/script>/, '');
                // 找到 EMBEDDED_DATA_PLACEHOLDER 注释位置插入
                const marker = /<!--\s*EMBEDDED_DATA_PLACEHOLDER[\s\S]*?-->/;
                if (marker.test(html)) {
                    html = html.replace(marker, '<!-- EMBEDDED_DATA_PLACEHOLDER: 自动注入 -->\n    ' + block);
                } else {
                    // 兜底：在 </head> 前插入
                    html = html.replace('</head>', '    ' + block + '\n</head>');
                }
            }
            return html;
        }

        // 从另一个 HTML 文件中导入数据
        function importFromHtmlFile() {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.html,text/html';
            input.onchange = async (e) => {
                const file = e.target.files[0];
                if (!file) return;
                try {
                    const text = await file.text();
                    const match = text.match(/window\.EMBEDDED_DATA\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
                    if (!match) {
                        alert('❌ 这个 HTML 文件里没有找到嵌入的数据。\n\n请确认你打开的是从本系统导出的"带数据"版本。');
                        return;
                    }
                    const data = JSON.parse(match[1]);
                    const keys = Object.keys(normalizeBackupData(data));
                    if (keys.length === 0) {
                        alert('⚠️ 这个文件里的数据是空的。');
                        return;
                    }
                    if (!confirm('将导入 ' + keys.length + ' 项数据并覆盖当前数据，确定继续吗？')) return;
                    const count = restoreBackupData(data);
                    alert('✅ 已导入 ' + count + ' 项数据！\n\n即将刷新页面...');
                    setTimeout(() => location.reload(), 800);
                } catch (err) {
                    alert('导入失败：' + err.message);
                }
            };
            input.click();
        }

        // 从 JSON 备份导入数据
        function importFromJsonFile() {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.json,application/json';
            input.onchange = async (e) => {
                const file = e.target.files[0];
                if (!file) return;
                try {
                    const data = JSON.parse(await file.text());
                    const keys = Object.keys(normalizeBackupData(data));
                    if (keys.length === 0) {
                        alert('⚠️ 这个 JSON 文件里没有找到可导入的数据。');
                        return;
                    }
                    if (!confirm('将导入 ' + keys.length + ' 项 JSON 数据并覆盖当前数据，确定继续吗？')) return;
                    const count = restoreBackupData(data);
                    alert('✅ 已导入 ' + count + ' 项 JSON 数据！\n\n即将刷新页面...');
                    setTimeout(() => location.reload(), 800);
                } catch (err) {
                    alert('导入 JSON 失败：' + err.message);
                }
            };
            input.click();
        }

        // 导出 JSON 文件，适合手机/平板/电脑之间手动同步
        function exportJsonFile() {
            const btn = document.getElementById('exportJsonBtn');
            if (btn) { btn.disabled = true; btn.textContent = '⏳ 正在导出...'; }
            try {
                const data = getAllData();
                const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                const ts = formatLocalDate();
                a.download = 'my-schedule_' + ts + '.json';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
                updateSaveStatus('✅ 已导出 JSON ' + ts);
            } catch (e) {
                alert('❌ 导出 JSON 失败：' + e.message);
                updateSaveStatus('❌ JSON 导出失败');
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = '📤 导出 JSON'; }
            }
        }

        // 方法 A：导出新的 HTML 文件（含数据）
        async function exportHtmlWithData() {
            const btn = document.getElementById('exportHtmlBtn');
            if (btn) { btn.disabled = true; btn.textContent = '⏳ 正在打包...'; }
            try {
                const data = getAllData();
                const html = await getCurrentHtmlSource();
                const newHtml = injectDataIntoHtml(html, data);
                const blob = new Blob([newHtml], {type: 'text/html;charset=utf-8'});
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                const ts = formatLocalDate();
                a.download = 'schedule-system_' + ts + '_with-data.html';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
                updateSaveStatus('✅ 已导出带数据的 HTML ' + ts);
                alert('✅ 导出成功！\n\n文件名：schedule-system_' + ts + '_with-data.html\n\n使用方法：\n1. 打开下载的文件\n2. 你的所有数据会自动恢复\n3. 可以把这个文件拷到任何设备/给任何人用');
            } catch (e) {
                alert('❌ 导出失败：' + e.message + '\n\n可能原因：通过 file:// 打开的页面有时无法读取自身源码。\n请尝试用"💾 直接保存到原文件"按钮。');
                updateSaveStatus('❌ 导出失败');
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = '📤 导出当前 HTML（含数据）'; }
            }
        }

        // 方法 B：直接保存到原 HTML 文件（File System Access API）
        async function saveToOriginalFile(silent) {
            if (!window.showSaveFilePicker) {
                if (!silent) alert('⚠️ 你的浏览器不支持"直接保存到原文件"功能。\n\n请改用"📤 导出当前 HTML"功能。\n（推荐使用 Edge 或 Chrome 浏览器）');
                return false;
            }
            if (isSaving) return false;
            isSaving = true;
            const btn = document.getElementById('saveFileBtn');
            if (btn && !silent) { btn.disabled = true; btn.textContent = '⏳ 保存中...'; }
            try {
                // 第一次需要用户选文件并授权
                if (!fileHandle) {
                    fileHandle = await window.showSaveFilePicker({
                        suggestedName: 'schedule-system-2.0.html',
                        types: [{ description: 'HTML 文件', accept: { 'text/html': ['.html'] } }]
                    });
                    // 保存句柄到 IndexedDB 以便下次自动恢复
                    try { await saveHandleToIDB(fileHandle); } catch (e) {}
                }
                // 检查权限
                if (fileHandle.queryPermission) {
                    const perm = await fileHandle.queryPermission({ mode: 'readwrite' });
                    if (perm !== 'granted') {
                        const req = await fileHandle.requestPermission({ mode: 'readwrite' });
                        if (req !== 'granted') throw new Error('用户未授权');
                    }
                }
                const data = getAllData();
                const html = await getCurrentHtmlSource();
                const newHtml = injectDataIntoHtml(html, data);
                const writable = await fileHandle.createWritable();
                await writable.write(newHtml);
                await writable.close();
                lastSavedDataSnapshot = JSON.stringify(data);
                updateSaveStatus('✅ 已保存到原文件 ' + new Date().toLocaleTimeString('zh-CN'));
                return true;
            } catch (e) {
                if (e.name === 'AbortError') {
                    updateSaveStatus('保存已取消');
                } else if (!silent) {
                    alert('❌ 保存失败：' + e.message);
                    updateSaveStatus('❌ 保存失败');
                }
                fileHandle = null;
                return false;
            } finally {
                isSaving = false;
                if (btn && !silent) { btn.disabled = false; btn.textContent = '💾 直接保存到原文件'; }
            }
        }

        // 方法 C：直接保存到 JSON 文件（File System Access API）
        async function saveToJsonFile(silent) {
            if (!window.showSaveFilePicker) {
                if (!silent) alert('⚠️ 你的浏览器不支持"直接保存到 JSON"功能。\n\n请改用"📤 导出 JSON"，再把下载的 JSON 发到其他设备。\n（桌面 Edge/Chrome 支持直接覆盖保存）');
                return false;
            }
            if (isSavingJson) return false;
            isSavingJson = true;
            const btn = document.getElementById('saveJsonBtn');
            if (btn && !silent) { btn.disabled = true; btn.textContent = '⏳ 保存中...'; }
            try {
                if (!jsonFileHandle) {
                    jsonFileHandle = await window.showSaveFilePicker({
                        suggestedName: 'my-schedule.json',
                        types: [{ description: 'JSON 文件', accept: { 'application/json': ['.json'] } }]
                    });
                    try { await saveHandleToIDB(jsonFileHandle, 'jsonHandle'); } catch (e) {}
                }
                if (jsonFileHandle.queryPermission) {
                    const perm = await jsonFileHandle.queryPermission({ mode: 'readwrite' });
                    if (perm !== 'granted') {
                        const req = await jsonFileHandle.requestPermission({ mode: 'readwrite' });
                        if (req !== 'granted') throw new Error('用户未授权');
                    }
                }
                const data = getAllData();
                const writable = await jsonFileHandle.createWritable();
                await writable.write(JSON.stringify(data, null, 2));
                await writable.close();
                lastSavedJsonDataSnapshot = JSON.stringify(data);
                updateSaveStatus('✅ 已保存到 JSON ' + new Date().toLocaleTimeString('zh-CN'));
                return true;
            } catch (e) {
                if (e.name === 'AbortError') {
                    updateSaveStatus('JSON 保存已取消');
                } else if (!silent) {
                    alert('❌ 保存 JSON 失败：' + e.message);
                    updateSaveStatus('❌ JSON 保存失败');
                }
                jsonFileHandle = null;
                return false;
            } finally {
                isSavingJson = false;
                if (btn && !silent) { btn.disabled = false; btn.textContent = '💾 保存到 JSON'; }
            }
        }

        // IndexedDB 持久化 file handle
        function openHandleDB() {
            return new Promise((resolve, reject) => {
                const req = indexedDB.open('vitaflow-handles', 1);
                req.onupgradeneeded = () => { try { req.result.createObjectStore('handles'); } catch (e) {} };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }
        async function saveHandleToIDB(handle, key = 'htmlHandle') {
            try {
                const db = await openHandleDB();
                const tx = db.transaction('handles', 'readwrite');
                tx.objectStore('handles').put(handle, key);
            } catch (e) {}
        }
        async function getHandleFromIDB(key = 'htmlHandle') {
            try {
                const db = await openHandleDB();
                return await new Promise((resolve) => {
                    try {
                        const tx = db.transaction('handles', 'readonly');
                        const req = tx.objectStore('handles').get(key);
                        req.onsuccess = () => resolve(req.result || null);
                        req.onerror = () => resolve(null);
                    } catch (e) { resolve(null); }
                });
            } catch (e) { return null; }
        }

        // 自动保存
        function startAutoSave() {
            setInterval(async () => {
                if (!autoSaveEnabled) return;
                if (!fileHandle && !jsonFileHandle) return;
                const current = JSON.stringify(getAllData());
                if (fileHandle && current !== lastSavedDataSnapshot) {
                    updateSaveStatus('🔄 检测到变化，自动保存中...');
                    await saveToOriginalFile(true);
                }
                if (jsonFileHandle && current !== lastSavedJsonDataSnapshot) {
                    updateSaveStatus('🔄 检测到变化，自动保存 JSON 中...');
                    await saveToJsonFile(true);
                }
            }, 60000);
        }
        function toggleAutoSave() {
            autoSaveEnabled = !autoSaveEnabled;
            const btn = document.getElementById('autoSaveToggle');
            if (btn) btn.textContent = autoSaveEnabled ? '⏰ 自动保存: 开' : '⏰ 自动保存: 关';
            updateSaveStatus(autoSaveEnabled ? '自动保存已开启（需先绑定 HTML 或 JSON 文件）' : '自动保存已关闭');
        }
        function updateSaveStatus(msg) {
            const el = document.getElementById('saveStatus');
            if (el) {
                el.textContent = msg;
                el.style.opacity = '1';
                clearTimeout(el._t);
                el._t = setTimeout(() => { el.style.opacity = '0.4'; }, 4000);
            }
        }

        // 初始化保存系统：尝试恢复 file handle
        async function initSaveSystem() {
            try {
                const h = await getHandleFromIDB();
                if (h) {
                    fileHandle = h;
                    if (h.queryPermission) {
                        const p = await h.queryPermission({ mode: 'readwrite' });
                        if (p === 'granted') {
                            updateSaveStatus('📁 已绑定原文件，可随时保存');
                        } else {
                            updateSaveStatus('📁 检测到原文件，请点击"💾 直接保存"重新授权');
                        }
                    }
                }
                const j = await getHandleFromIDB('jsonHandle');
                if (j) {
                    jsonFileHandle = j;
                    lastSavedJsonDataSnapshot = JSON.stringify(getAllData());
                    if (j.queryPermission) {
                        const p = await j.queryPermission({ mode: 'readwrite' });
                        if (p === 'granted') {
                            updateSaveStatus('📁 已绑定 JSON，可自动保存');
                        } else {
                            updateSaveStatus('📁 检测到 JSON 文件，请点击"💾 保存到 JSON"重新授权');
                        }
                    }
                }
            } catch (e) {}
        }

        // VITAFLOW_MODULE: boot
        // VITAFLOW_MODULE: ops-hub-embed
