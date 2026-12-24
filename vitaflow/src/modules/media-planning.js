        function normalizeSkillImages(item) {
            return Array.isArray(item.images) ? item.images : [];
        }

        function addSkillItem() {
            const skillsList = JSON.parse(localStorage.getItem('vitaflow_skills') || '[]');
            const newItem = {
                id: Date.now(),
                name: '',
                category: '',
                progress: 0,
                resources: `【参考资料与文档】
1. 官方文档 / 论文链接：
   -

2. 工具链版本与依赖约束：
   -

3. 关键环境配置：
   - `,
                notes: `【实验方法与验证记录】
1. 问题定义与边界：
   -

2. 最小复现 / 实验步骤：
   -

3. 踩坑与根因记录：
   -

4. 已验证结论与适用条件：
   -

5. 下一步验证：
   -`,
                images: [],
                created: new Date().toISOString()
            };
            skillsList.unshift(newItem);
            localStorage.setItem('vitaflow_skills', JSON.stringify(skillsList));
            renderSkillsList();
            openSkillDetail(newItem.id);
            updateMediaCounts();
        }

        function ensureSkillsListContainer() {
            const container = document.getElementById('ideas-skills');
            if (!container) return null;
            let el = document.getElementById('skillsList');
            if (!el) {
                container.innerHTML = `
            <div style="margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
                <span style="color: var(--muted); font-size: 0.88rem;">技术栈笔记、实验方法与踩坑方法沉淀（存储于 vitaflow_skills）</span>
                <button class="add-btn" onclick="addSkillItem()">+ 新建技术笔记</button>
            </div>
            <div id="skillsList"></div>
                `;
                el = document.getElementById('skillsList');
            }
            return el;
        }

        function renderSkillsList() {
            const el = ensureSkillsListContainer();
            if (!el) return;
            const list = JSON.parse(localStorage.getItem('vitaflow_skills') || '[]');
            if (list.length === 0) {
                el.innerHTML = '<div style="text-align: center; color: var(--muted); padding: 28px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px;">暂无技术笔记，可记录工具链配置、实验方法或排障步骤。</div>';
                return;
            }
            el.innerHTML = list.map(item => {
                const progress = Math.max(0, Math.min(100, Number(item.progress) || 0));
                const images = normalizeSkillImages(item);
                const createdDate = item.created ? new Date(item.created) : null;
                const createdLabel = createdDate && Number.isFinite(createdDate.getTime()) ? createdDate.toLocaleDateString() : '';
                return `
                <div class="doc-card" onclick="openSkillDetail(${inlineHandlerArg(item.id)})">
                    <div class="doc-title"><span>${escapeHtml(item.name) || '未命名技术笔记'}</span></div>
                    <div style="display: flex; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; align-items: center;">
                        ${item.category ? `<span class="todo-account" style="margin-right: 0;">${escapeHtml(item.category)}</span>` : ''}
                        <span style="font-size: 0.78rem; color: var(--muted);">掌握度: ${progress}%</span>
                        ${images.length > 0 ? `<span style="font-size: 0.78rem; color: var(--muted);">附件图 ${images.length}</span>` : ''}
                    </div>
                    <div style="height: 6px; background: var(--surface-muted); border-radius: 10px; overflow: hidden; margin-bottom: 8px;">
                        <div style="height: 100%; background: var(--accent); width: ${progress}%;"></div>
                    </div>
                    <div class="doc-preview">${escapeHtml(item.notes) || '暂无笔记正文'}</div>
                    <div class="doc-meta">${createdLabel}</div>
                </div>
            `;
            }).join('');
        }

        function openSkillDetail(id) {
            const list = JSON.parse(localStorage.getItem('vitaflow_skills') || '[]');
            const item = list.find(i => i.id === id);
            const container = document.getElementById('ideas-skills');
            if (!item || !container) return;
            const progress = Math.max(0, Math.min(100, Number(item.progress) || 0));
            const images = normalizeSkillImages(item);

            container.innerHTML = `
                <div class="record-form">
                    <div class="form-group">
                        <label class="form-label">技术笔记 / 实验方法名称</label>
                        <input type="text" class="form-input" id="skillName" value="${escapeHtml(item.name)}">
                    </div>
                    <div class="form-group">
                        <label class="form-label">领域标签</label>
                        <input type="text" class="form-input" id="skillCategory" value="${escapeHtml(item.category)}" placeholder="如：CUDA、PyTorch、LaTeX、部署排障">
                    </div>
                    <div class="form-group">
                        <label class="form-label">掌握度</label>
                        <input type="range" class="form-range" id="skillProgress" min="0" max="100" value="${progress}" oninput="document.getElementById('skillProgressValue').textContent = this.value + '%'">
                        <div style="text-align: center; font-size: 1.1rem; font-weight: 700; color: var(--accent);" id="skillProgressValue">${progress}%</div>
                    </div>
                    <div class="form-group">
                        <label class="form-label">参考资料与工具链</label>
                        <textarea class="text-editor" id="skillResources">${escapeHtml(item.resources)}</textarea>
                    </div>
                    <div class="form-group">
                        <label class="form-label">方法步骤与实验结论</label>
                        <textarea class="text-editor" id="skillNotes" style="min-height: 260px;">${escapeHtml(item.notes)}</textarea>
                    </div>
                    <div class="form-group">
                        <label class="form-label">截图附件</label>
                        <input type="file" id="skillImageInput" accept="image/*" multiple style="display: none;">
                        <button class="add-btn" style="background: var(--surface-muted); color: var(--accent);" onclick="document.getElementById('skillImageInput').click()">选择截图</button>
                        <div id="skillImagesPreview" style="margin-top: 12px; display: flex; flex-wrap: wrap; gap: 8px;">
                            ${images.map((img, idx) => `<div style="position: relative; width: 80px; height: 80px;"><img src="${escapeHtml(img)}" style="width: 80px; height: 80px; object-fit: cover; border-radius: 10px;" alt="笔记截图"><button class="delete-btn" style="position: absolute; top: -6px; right: -6px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 0 5px;" onclick="event.stopPropagation(); removeSkillImage(${inlineHandlerArg(id)}, ${idx})" title="移除图片">×</button></div>`).join('')}
                        </div>
                    </div>
                    <div style="display: flex; gap: 10px; margin-top: 14px; flex-wrap: wrap;">
                        <button class="add-btn" onclick="saveSkill(${inlineHandlerArg(id)})">保存笔记</button>
                        <button class="add-btn" style="background: var(--surface-muted); color: var(--text); border-color: var(--border);" onclick="renderSkillsList()">返回列表</button>
                    </div>
                </div>
            `;

            document.getElementById('skillImageInput').addEventListener('change', function(e) {
                const files = Array.from(e.target.files || []);
                files.forEach(file => {
                    const reader = new FileReader();
                    reader.onload = function(event) {
                        const currentList = JSON.parse(localStorage.getItem('vitaflow_skills') || '[]');
                        const current = currentList.find(i => i.id === id);
                        if (current) {
                            if (!Array.isArray(current.images)) current.images = [];
                            current.images.push(event.target.result);
                            localStorage.setItem('vitaflow_skills', JSON.stringify(currentList));
                            openSkillDetail(id);
                        }
                    };
                    reader.readAsDataURL(file);
                });
            });
        }

        function removeSkillImage(itemId, imgIndex) {
            const list = JSON.parse(localStorage.getItem('vitaflow_skills') || '[]');
            const item = list.find(i => i.id === itemId);
            if (item && Array.isArray(item.images) && imgIndex >= 0 && imgIndex < item.images.length) {
                item.images.splice(imgIndex, 1);
                localStorage.setItem('vitaflow_skills', JSON.stringify(list));
                openSkillDetail(itemId);
            }
        }

        function saveSkill(id) {
            const list = JSON.parse(localStorage.getItem('vitaflow_skills') || '[]');
            const index = list.findIndex(i => i.id === id);
            if (index >= 0) {
                list[index].name = document.getElementById('skillName').value.trim();
                list[index].category = document.getElementById('skillCategory').value.trim();
                list[index].progress = parseInt(document.getElementById('skillProgress').value, 10) || 0;
                list[index].resources = document.getElementById('skillResources').value;
                list[index].notes = document.getElementById('skillNotes').value;
                localStorage.setItem('vitaflow_skills', JSON.stringify(list));
                alert('技术笔记已保存');
                ensureSkillsListContainer();
                renderSkillsList();
                updateMediaCounts();
            }
        }

        let pomodoroInterval = null;
        let pomodoroTimeLeft = 0;
