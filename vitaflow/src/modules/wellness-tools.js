        function startPomodoro() {
            if (pomodoroInterval) {
                alert('当前已有进行中的番茄钟，请先完成或停止。');
                return;
            }
            pomodoroTimeLeft = 25 * 60;
            document.getElementById('pomodoroTimer').style.display = 'block';
            document.getElementById('startPomodoroBtn').style.display = 'none';
            document.getElementById('stopPomodoroBtn').style.display = 'inline-block';
            updateTimerDisplay();
            pomodoroInterval = setInterval(() => {
                pomodoroTimeLeft--;
                updateTimerDisplay();
                if (pomodoroTimeLeft <= 0) {
                    clearInterval(pomodoroInterval);
                    pomodoroInterval = null;
                    completePomodoro();
                }
            }, 1000);
        }

        function updateTimerDisplay() {
            const minutes = Math.floor(pomodoroTimeLeft / 60);
            const seconds = pomodoroTimeLeft % 60;
            document.getElementById('timerDisplay').textContent = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        }

        function stopPomodoro() {
            if (pomodoroInterval) {
                clearInterval(pomodoroInterval);
                pomodoroInterval = null;
                const elapsed = 25 * 60 - pomodoroTimeLeft;
                if (elapsed >= 60) {
                    const records = JSON.parse(localStorage.getItem('vitaflow_pomodoro') || '[]');
                    records.unshift({ date: new Date().toISOString(), duration: Math.floor(elapsed / 60) });
                    localStorage.setItem('vitaflow_pomodoro', JSON.stringify(records));
                    alert('已记录 ' + Math.floor(elapsed / 60) + ' 分钟专注');
                    renderPomodoroGrid();
                    if (typeof renderPomodoroStats === 'function' && document.getElementById('pomodoroPage')?.classList.contains('active')) renderPomodoroStats();
                }
            }
            document.getElementById('pomodoroTimer').style.display = 'none';
            document.getElementById('startPomodoroBtn').style.display = 'inline-block';
            document.getElementById('stopPomodoroBtn').style.display = 'none';
        }

        function completePomodoro() {
            const records = JSON.parse(localStorage.getItem('vitaflow_pomodoro') || '[]');
            records.unshift({ date: new Date().toISOString(), duration: 25 });
            localStorage.setItem('vitaflow_pomodoro', JSON.stringify(records));
            alert('25 分钟专注完成，建议休息 5 分钟。');
            document.getElementById('pomodoroTimer').style.display = 'none';
            document.getElementById('startPomodoroBtn').style.display = 'inline-block';
            document.getElementById('stopPomodoroBtn').style.display = 'none';
            renderPomodoroGrid();
        }

        let switchInterval = null;
        let switchTimeLeft = 90 * 60;

        function startSwitchTimer() {
            if (switchInterval) {
                alert('90 分钟计时正在进行中，请先停止当前计时。');
                return;
            }
            switchTimeLeft = 90 * 60;
            document.getElementById('switchStatus').textContent = '深度执行中...';
            updateSwitchDisplay();

            switchInterval = setInterval(() => {
                switchTimeLeft--;
                updateSwitchDisplay();

                if (switchTimeLeft <= 0) {
                    clearInterval(switchInterval);
                    switchInterval = null;
                    document.getElementById('switchStatus').textContent = '请切场景 / 离座起身休息 5 分钟';
                    alert('90 分钟执行块结束，请切场景 / 离座起身休息 5 分钟。');
                }
            }, 1000);
        }

        function updateSwitchDisplay() {
            const minutes = Math.floor(switchTimeLeft / 60);
            const seconds = switchTimeLeft % 60;
            document.getElementById('switchTimer').textContent = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        }

        function stopSwitchTimer() {
            if (switchInterval) {
                clearInterval(switchInterval);
                switchInterval = null;
            }
            document.getElementById('switchStatus').textContent = '已停止';
        }

        function toggleFocusLock() {
            const status = document.getElementById('focusLockStatus');
            if (!status) return;
            if (status.textContent === '已锁定') {
                status.textContent = '未锁定';
                status.style.color = '';
                alert('专注锁定已解除。');
            } else {
                status.textContent = '已锁定';
                status.style.color = 'var(--accent)';
                alert('专注锁定已开启：当前时段只推进一件主线任务。');
            }
        }

        function saveReflection() {
            const challenge = document.getElementById('reflectionChallenge').value;
            const gain = document.getElementById('reflectionGain').value;
            const weak = document.getElementById('reflectionWeak').value;
            const tomorrow = document.getElementById('reflectionTomorrow').value;

            if (challenge || gain || weak || tomorrow) {
                const records = JSON.parse(localStorage.getItem('vitaflow_reflection') || '[]');
                records.unshift({
                    id: Date.now(),
                    challenge,
                    gain,
                    weak,
                    tomorrow,
                    date: new Date().toISOString()
                });
                localStorage.setItem('vitaflow_reflection', JSON.stringify(records));
                alert('复盘已保存');
                ['reflectionChallenge', 'reflectionGain', 'reflectionWeak', 'reflectionTomorrow'].forEach(id => {
                    document.getElementById(id).value = '';
                });
                renderReflectionHistory();
                renderFocusReflectionBoard();
            } else {
                alert('请至少填写一项复盘内容');
            }
        }

        function renderReflectionHistory() {
            const list = document.getElementById('reflectionHistoryList');
            if (!list) return;
            const records = JSON.parse(localStorage.getItem('vitaflow_reflection') || '[]');
            if (records.length === 0) {
                list.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 12px;">暂无复盘记录</div>';
                return;
            }

            list.innerHTML = records.slice(0, 6).map(record => {
                const date = new Date(record.date);
                const dateStr = `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
                return `
                    <div onclick="showReflectionDetail(${inlineHandlerArg(record.id)})" style="padding: 8px 10px; background: var(--surface-muted); border-radius: 10px; margin-bottom: 6px; cursor: pointer;">
                        <div style="font-size: 0.82rem; color: var(--text); font-weight: 600;">${dateStr}</div>
                        ${record.challenge ? `<div style="font-size: 0.8rem; color: var(--muted); margin-top: 2px;">问题：${escapeHtml(record.challenge.slice(0, 28))}</div>` : ''}
                    </div>
                `;
            }).join('');
        }

        function showReflectionDetail(id) {
            const records = JSON.parse(localStorage.getItem('vitaflow_reflection') || '[]');
            const record = records.find(r => r.id === id);
            if (record) {
                const newChallenge = prompt('核心问题:', record.challenge || '');
                if (newChallenge !== null) {
                    const newGain = prompt('今日产出:', record.gain || '');
                    if (newGain !== null) {
                        const newWeak = prompt('阻塞与缺口:', record.weak || '');
                        if (newWeak !== null) {
                            const newTomorrow = prompt('明日首件事:', record.tomorrow || '');
                            if (newTomorrow !== null) {
                                record.challenge = newChallenge;
                                record.gain = newGain;
                                record.weak = newWeak;
                                record.tomorrow = newTomorrow;
                                localStorage.setItem('vitaflow_reflection', JSON.stringify(records));
                                renderReflectionHistory();
                                renderFocusReflectionBoard();
                            }
                        }
                    }
                }
            }
        }

        function renderFocusReflectionBoard() {
            const board = document.getElementById('focusReflectionBoard');
            if (!board) return;
            const records = JSON.parse(localStorage.getItem('vitaflow_reflection') || '[]');
            if (records.length === 0) {
                board.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 20px;">暂无复盘记录</div>';
                return;
            }
            const fields = [
                ['challenge', '核心问题'],
                ['gain', '今日产出'],
                ['weak', '阻塞与缺口'],
                ['tomorrow', '明日首件事'],
            ];
            board.innerHTML = records.map(record => {
                const date = new Date(record.date);
                const dateStr = `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
                return `
                    <div style="padding: 14px; background: var(--surface-muted); border-radius: 10px; margin-bottom: 12px; border: 1px solid var(--border);">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                            <span style="font-weight: 600; color: var(--text); font-size: 0.88rem;">${dateStr}</span>
                            <button onclick="showReflectionDetail(${inlineHandlerArg(record.id)})" style="background: var(--surface); border: 1px solid var(--border); color: var(--accent); border-radius: 10px; padding: 4px 10px; cursor: pointer; font-size: 0.78rem;">编辑</button>
                        </div>
                        ${fields.map(([key, label]) => `
                            <div style="margin-bottom: 8px;">
                                <div style="font-size: 0.82rem; font-weight: 600; color: var(--accent); margin-bottom: 3px;">${label}</div>
                                <div style="font-size: 0.86rem; color: var(--text); white-space: pre-wrap;">${escapeHtml(record[key]) || '<span style="color: var(--muted);">未填写</span>'}</div>
                            </div>
                        `).join('')}
                    </div>
                `;
            }).join('');
        }
