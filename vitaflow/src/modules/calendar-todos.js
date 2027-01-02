        function renderCalendar() {
            const calendarEl = document.getElementById('calendar');
            if (!calendarEl) return;
            calendarEl.innerHTML = '';

            const firstDay = new Date(currentYear, currentMonth, 1).getDay();
            const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
            const happiness = JSON.parse(localStorage.getItem('vitaflow_happiness') || '{}');

            const monthLabel = document.getElementById('currentMonth');
            if (monthLabel) monthLabel.textContent = currentYear + '年' + (currentMonth + 1) + '月';

            const todoInput = document.getElementById('todoInput');
            if (todoInput) {
                const todayStr = formatLocalDate(new Date());
                todoInput.placeholder = selectedDate === todayStr
                    ? '输入今日待办...'
                    : '输入 ' + selectedDate.slice(5).replace('-', '/') + ' 待办...';
            }

            for (let i = 0; i < firstDay; i++) {
                const empty = document.createElement('div');
                empty.className = 'cal-day';
                empty.style.visibility = 'hidden';
                calendarEl.appendChild(empty);
            }

            for (let day = 1; day <= daysInMonth; day++) {
                const dateStr = formatLocalDate(new Date(currentYear, currentMonth, day));
                const dayEl = document.createElement('div');
                dayEl.className = 'cal-day' + (dateStr === selectedDate ? ' selected' : '');
                dayEl.innerHTML = String(day);
                if (Object.prototype.hasOwnProperty.call(happiness, dateStr) && happiness[dateStr] !== null) {
                    const safeValue = String(happiness[dateStr]).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
                    dayEl.innerHTML += '<div class="cal-status-dot" title="状态分: ' + safeValue + '"></div>';
                }
                dayEl.onclick = () => selectDate(dateStr, day);
                calendarEl.appendChild(dayEl);
            }
        }

        function changeMonth(delta) {
            currentMonth += delta;
            if (currentMonth > 11) {
                currentMonth = 0;
                currentYear++;
            } else if (currentMonth < 0) {
                currentMonth = 11;
                currentYear--;
            }
            if (currentYear > 2030) { currentYear = 2030; currentMonth = 11; }
            if (currentYear < 2026) { currentYear = 2026; currentMonth = 0; }
            renderCalendar();
        }

        function selectDate(dateStr, day) {
            selectedDate = dateStr;
            renderCalendar();
            renderTodoList();
        }

        function getTodoAccountLabel(account) {
            return (account && typeof accountNames === 'object' && accountNames[account]) ? accountNames[account] : '未分类';
        }

        function formatTodoStatusBadge(todo) {
            if (todo.happy === null || todo.happy === undefined || (typeof todo.happy === 'string' && todo.happy.trim() === '')) return '';
            const value = Number(todo.happy);
            if (!Number.isFinite(value)) return '';
            return '<span class="todo-happy">状态 ' + value + '</span>';
        }

        function renderTodoList() {
            const todos = JSON.parse(localStorage.getItem('vitaflow_todos') || '[]');
            const filtered = (Array.isArray(todos) ? todos : []).filter(t => t && t.date === selectedDate);
            const todoListEl = document.getElementById('todoList');
            if (!todoListEl) return;

            if (filtered.length === 0) {
                todoListEl.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 28px;">当日暂无待办，可在上方添加</div>';
                return;
            }

            todoListEl.innerHTML = filtered.map(todo => `
                <div class="todo-item">
                    <div class="todo-left">
                        <input type="checkbox" class="todo-check" ${todo.completed ? 'checked' : ''} onchange="toggleTodo(${inlineHandlerArg(todo.id)})">
                        <span class="todo-text ${todo.completed ? 'completed' : ''}">${escapeHtml(todo.text)}</span>
                    </div>
                    <div style="display: flex; align-items: center; flex-shrink: 0;">
                        <span class="todo-account">${escapeHtml(getTodoAccountLabel(todo.account))}</span>
                        ${formatTodoStatusBadge(todo)}
                        <button class="delete-btn" onclick="deleteTodo(${inlineHandlerArg(todo.id)})" title="删除"><i class="fas fa-times"></i></button>
                    </div>
                </div>
            `).join('');
        }

        function selectAddAccount(account) {
            selectedAddAccount = account;
            document.querySelectorAll('.account-add-btn').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.account === account);
            });
        }

        function addTodo() {
            const input = document.getElementById('todoInput');
            if (!input) return;
            const text = input.value.trim();
            if (!text) return;
            const happyEl = document.getElementById('happySelect');
            const parsedHappy = happyEl ? parseInt(happyEl.value, 10) : null;
            const happy = Number.isFinite(parsedHappy) ? parsedHappy : null;

            const todos = JSON.parse(localStorage.getItem('vitaflow_todos') || '[]');
            const list = Array.isArray(todos) ? todos : [];
            list.push({ id: Date.now(), text, account: selectedAddAccount, happy, date: selectedDate, completed: false });
            localStorage.setItem('vitaflow_todos', JSON.stringify(list));
            input.value = '';
            renderTodoList();
            renderTodoKanban();
            if (typeof renderTasksDistribution === 'function') renderTasksDistribution();
            syncLocalDataNow('vitaflow_todos');
        }

        function toggleTodo(id) {
            const todos = JSON.parse(localStorage.getItem('vitaflow_todos') || '[]');
            const list = Array.isArray(todos) ? todos : [];
            const todo = list.find(t => t && t.id === id);
            if (todo) {
                todo.completed = !todo.completed;
                const currentCompleted = parseInt(localStorage.getItem('vitaflow_completed') || '0', 10) || 0;
                const completed = todo.completed ? currentCompleted + 1 : Math.max(0, currentCompleted - 1);
                localStorage.setItem('vitaflow_completed', completed);
                const completedEl = document.getElementById('completedTasks');
                if (completedEl) completedEl.textContent = completed;
                localStorage.setItem('vitaflow_todos', JSON.stringify(list));
                renderTodoList();
                renderTodoKanban();
                if (typeof renderTasksDistribution === 'function') renderTasksDistribution();
                syncLocalDataNow('vitaflow_todos');
            }
        }

        function deleteTodo(id) {
            let todos = JSON.parse(localStorage.getItem('vitaflow_todos') || '[]');
            todos = (Array.isArray(todos) ? todos : []).filter(t => t && t.id !== id);
            localStorage.setItem('vitaflow_todos', JSON.stringify(todos));
            renderTodoList();
            renderTodoKanban();
            if (typeof renderTasksDistribution === 'function') renderTasksDistribution();
            syncLocalDataNow('vitaflow_todos');
        }

        function renderTodoKanban() {
            const todos = JSON.parse(localStorage.getItem('vitaflow_todos') || '[]');
            const list = Array.isArray(todos) ? todos : [];
            const pending = list.filter(t => t && !t.completed);
            const completed = list.filter(t => t && t.completed);

            const pendingEl = document.getElementById('todoKanbanPending');
            const completedEl = document.getElementById('todoKanbanCompleted');
            const pendingCount = document.getElementById('todoPendingCount');
            const completedCount = document.getElementById('todoCompletedCount');
            if (pendingCount) pendingCount.textContent = pending.length;
            if (completedCount) completedCount.textContent = completed.length;

            const renderCard = (todo, isDone) => `
                <div style="background: var(--surface); border-radius: 10px; padding: 12px 14px; margin-bottom: 10px; border: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; gap: 10px;">
                    <div style="flex: 1; min-width: 0;">
                        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
                            <input type="checkbox" ${isDone ? 'checked' : ''} onchange="toggleTodo(${inlineHandlerArg(todo.id)})" style="width: 16px; height: 16px; accent-color: var(--accent);">
                            <span style="color: var(--text); font-size: 0.92rem; ${isDone ? 'text-decoration: line-through; color: var(--muted);' : ''} overflow-wrap: anywhere;">${escapeHtml(todo.text)}</span>
                        </div>
                        <div style="display: flex; gap: 8px; align-items: center; font-size: 0.78rem; color: var(--muted); flex-wrap: wrap;">
                            <span class="todo-account" style="margin-right: 0;">${escapeHtml(getTodoAccountLabel(todo.account))}</span>
                            ${formatTodoStatusBadge(todo)}
                            <span>${escapeHtml(todo.date || '')}</span>
                        </div>
                    </div>
                    <button class="delete-btn" onclick="deleteTodo(${inlineHandlerArg(todo.id)})" title="删除" style="padding: 4px;">
                        <i class="fas fa-trash-alt"></i>
                    </button>
                </div>
            `;

            if (pendingEl) {
                pendingEl.innerHTML = pending.length === 0
                    ? '<div style="text-align: center; color: var(--muted); padding: 24px;">暂无未完成待办</div>'
                    : pending.map(todo => renderCard(todo, false)).join('');
            }
            if (completedEl) {
                completedEl.innerHTML = completed.length === 0
                    ? '<div style="text-align: center; color: var(--muted); padding: 24px;">暂无已完成待办</div>'
                    : completed.map(todo => renderCard(todo, true)).join('');
            }
        }
