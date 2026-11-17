import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

/** 设置抽屉：模型 / 人设 / 底线。 */
export default function Settings({ onClose, onModelChange }) {
  const [tab, setTab] = useState('model');
  const [models, setModels] = useState({ endpoints: [], current: '' });
  const [form, setForm] = useState({ name: '', provider: 'openai', baseURL: '', model: '', apiKey: '' });
  const [persona, setPersona] = useState('');
  const [rules, setRules] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    (async () => {
      try {
        setModels(await api.models());
        const s = await api.settings();
        setPersona(s.persona || '');
        setRules(s.rules || '');
      } catch (e) {
        setMsg('读取失败：' + e.message);
      }
    })();
  }, []);

  const saveModel = async () => {
    setMsg('');
    try {
      await api.saveModel(form);
      const m = await api.models();
      setModels(m);
      setForm({ name: '', provider: 'openai', baseURL: '', model: '', apiKey: '' });
      setMsg('已保存');
      const cur = (m.endpoints || []).find((e) => e.id === m.current);
      if (cur) onModelChange?.(cur.model);
    } catch (e) {
      setMsg('保存失败：' + e.message);
    }
  };

  const test = async () => {
    setMsg('测试中…');
    try {
      const r = await api.testModel();
      setMsg(r.ok ? `连通 ✓ ${r.detail?.ms ?? ''}ms` : '不通：' + (r.detail?.error || '未知'));
    } catch (e) {
      setMsg('测试失败：' + e.message);
    }
  };

  return (
    <div className="drawer">
      <div className="drawer-head">
        <b style={{ flex: 1 }}>设置</b>
        <button onClick={onClose}>关闭</button>
      </div>

      <div className="drawer-body">
        <div className="row">
          <button onClick={() => setTab('model')} style={tab === 'model' ? { borderColor: 'var(--accent)' } : {}}>
            模型
          </button>
          <button onClick={() => setTab('persona')} style={tab === 'persona' ? { borderColor: 'var(--accent)' } : {}}>
            人设
          </button>
          <button onClick={() => setTab('rules')} style={tab === 'rules' ? { borderColor: 'var(--accent)' } : {}}>
            底线
          </button>
        </div>

        {msg && <div className="sysnote">{msg}</div>}

        {tab === 'model' && (
          <>
            <div className="field">
              <label>已保存的端点</label>
              {(models.endpoints || []).length === 0 && <div style={{ color: 'var(--dim)', fontSize: 12 }}>还没有</div>}
              {(models.endpoints || []).map((e) => (
                <div
                  key={e.id}
                  className="row"
                  style={{ alignItems: 'center', padding: '4px 0', cursor: 'pointer' }}
                  onClick={async () => {
                    await api.selectModel(e.id);
                    const m = await api.models();
                    setModels(m);
                    onModelChange?.(e.model);
                  }}
                >
                  <span style={{ flex: 1, fontSize: 13 }}>
                    {e.id === models.current ? '● ' : '○ '}
                    {e.name} <span style={{ color: 'var(--dim)' }}>{e.model}</span>
                  </span>
                </div>
              ))}
            </div>

            <div className="field">
              <label>名称</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="随便起" />
            </div>
            <div className="field">
              <label>类型</label>
              <select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
                <option value="openai">OpenAI 兼容</option>
                <option value="anthropic">Anthropic</option>
                <option value="gemini">Gemini</option>
              </select>
            </div>
            <div className="field">
              <label>接口地址</label>
              <input
                value={form.baseURL}
                onChange={(e) => setForm({ ...form, baseURL: e.target.value })}
                placeholder="https://api.deepseek.com"
              />
            </div>
            <div className="field">
              <label>模型名</label>
              <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="deepseek-chat" />
            </div>
            <div className="field">
              <label>API Key</label>
              <input
                type="password"
                value={form.apiKey}
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                placeholder="sk-..."
              />
            </div>
            <div className="row">
              <button onClick={saveModel}>保存</button>
              <button onClick={test}>测连通</button>
            </div>
          </>
        )}

        {tab === 'persona' && (
          <>
            <div className="field">
              <label>人设卡（直接改，改完保存）</label>
              <textarea value={persona} onChange={(e) => setPersona(e.target.value)} style={{ minHeight: 320 }} />
            </div>
            <button
              onClick={async () => {
                await api.savePersona(persona);
                setMsg('人设已保存');
              }}
            >
              保存人设
            </button>
          </>
        )}

        {tab === 'rules' && (
          <>
            <div className="field">
              <label>底线 / 安全词</label>
              <textarea value={rules} onChange={(e) => setRules(e.target.value)} style={{ minHeight: 320 }} />
            </div>
            <button
              onClick={async () => {
                await api.saveRules(rules);
                setMsg('底线已保存');
              }}
            >
              保存底线
            </button>
          </>
        )}
      </div>
    </div>
  );
}
