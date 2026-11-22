const panel = document.getElementById('archiveWorkPanel');
if (panel && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) init(panel);

function init(panel) {
  const el = (name) => document.getElementById(`archiveWork${name}`);
  const title = el('Title');
  const text = el('Text');
  const deliver = el('Deliver');
  const save = el('Save');
  const refresh = el('Refresh');
  const send = el('Send');
  const list = el('List');
  const status = el('Status');
  const api = '/api/archive-work';
  let draft;
  let selected;
  let busy = false;

  async function request(id, payload) {
    const url = id ? `${api}/${encodeURIComponent(id)}` : api;
    const options = payload ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    } : {};
    const response = await fetch(url, { ...options, credentials: 'same-origin' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `请求失败（${response.status}）`);
    return result;
  }

  function show(item) {
    selected = item;
    el('Detail').hidden = false;
    el('Content').textContent = item.text;
    el('Digest').textContent = `SHA-256 ${item.sha256} · ${item.bytes} 字节`;
    el('Receipt').textContent = item.receipt
      ? `已投递到本机收件箱 · ${new Date(item.receipt.deliveredAt).toLocaleString()}`
      : '未投递';
    send.hidden = Boolean(item.receipt);
  }

  async function loadList() {
    const { items } = await request();
    const rows = items.map((item) => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ghost';
      button.textContent = item.title;
      button.addEventListener('click', () => run(async () => show(await request(item.id))));
      row.append(button, item.receipt ? ' · 已投递' : ' · 未投递');
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement('li');
      empty.textContent = '还没有归档';
      rows.push(empty);
    }
    list.replaceChildren(...rows);
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    for (const control of [title, text, deliver, save, refresh, send]) control.disabled = true;
    status.textContent = '处理中…';
    try {
      status.textContent = await action() || '';
    } catch (e) {
      status.textContent = e.message || '归档操作失败';
    } finally {
      busy = false;
      for (const control of [title, text, deliver, save, refresh, send]) control.disabled = false;
    }
  }

  save.addEventListener('click', () => run(async () => {
    const next = { title: title.value.trim(), text: text.value, deliver: deliver.checked };
    if (!next.title || !next.text.trim()) throw new Error('请填写标题和正文');
    if (!draft || draft.title !== next.title || draft.text !== next.text) {
      draft = { id: crypto.randomUUID(), ...next };
    }
    // 保留编号到服务端确认。网络中断后重试同一份内容不会生成副本。
    const item = await request(null, { ...draft, deliver: next.deliver });
    title.value = '';
    text.value = '';
    deliver.checked = false;
    draft = undefined;
    show({ ...item, text: next.text });
    const note = item.receipt ? '已归档并投递' : '已保存归档';
    try { await loadList(); } catch { return `${note}，列表刷新失败`; }
    return note;
  }));

  send.addEventListener('click', () => run(async () => {
    if (!selected || selected.receipt) return;
    const { id, title, text } = selected;
    const item = await request(null, { id, title, text, deliver: true });
    show({ ...item, text });
    try { await loadList(); } catch { return '已投递，列表刷新失败'; }
    return '已投递到本机收件箱';
  }));
  refresh.addEventListener('click', () => run(loadList));
  const settings = panel.closest('dialog');
  const onOpen = new MutationObserver(() => {
    if (settings.open) void run(loadList);
  });
  onOpen.observe(settings, { attributes: true, attributeFilter: ['open'] });
  panel.hidden = false;
  if (settings.open) void run(loadList);
}
