// Servant-side support chat (used by the floating widget and the full support page).
import { html, mount, $, api, icon, getSocket, toastError, supportBadge, ago, empty, withLoading } from './core.js';

export class SupportClient {
  constructor(root, { compact = false, onUnread } = {}) {
    this.root = root;
    this.compact = compact;
    this.onUnread = onUnread;
    this.current = null;
    this.init();
  }

  async init() {
    try {
      this.socket = await getSocket();
      this.socket.on('support:message', (m) => {
        if (this.current && String(m.conversationId) === String(this.current)) this.appendMessage(m);
      });
      this.socket.on('support:typing', (t) => {
        if (this.current && String(t.conversationId) === String(this.current) && t.staff) this.showTyping();
      });
      this.socket.on('support:status', (s) => {
        if (this.current && String(s.conversationId) === String(this.current)) {
          const b = this.root.querySelector('[data-status]');
          if (b) b.innerHTML = supportBadge(s.status).s;
        }
      });
      this.socket.on('connect', () => { if (this.current) this.socket.emit('conv:join', this.current); });
    } catch { /* realtime optional – REST still works */ }
    this.list();
  }

  async list() {
    if (this.current && this.socket) this.socket.emit('conv:leave', this.current);
    this.current = null;
    mount(this.root, html`<div class="loader"></div>`);
    let convs = [];
    try { convs = await api.get('/api/support/conversations'); } catch (e) { toastError(e); }
    this.onUnread?.(convs.reduce((s, c) => s + (c.unreadForServant || 0), 0));
    mount(this.root, html`
      <div style="padding:14px;border-bottom:1px solid var(--line-2);background:#fff">
        <button class="btn btn-primary btn-block" data-new>${icon('plus')} محادثة جديدة</button>
      </div>
      ${convs.length ? convs.map((c) => html`<div class="conv-item" data-open="${c._id}" tabindex="0" role="button">
          <div class="row-between"><b>${c.subject}</b>${supportBadge(c.status)}</div>
          <div class="row-between small muted"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:70%">${c.lastMessagePreview}</span>
            <span class="row" style="gap:6px">${c.unreadForServant ? html`<span class="badge danger plain">${c.unreadForServant}</span>` : ''}<span class="tiny">${ago(c.lastMessageAt)}</span></span></div>
        </div>`)
        : empty('لا توجد محادثات', 'ابدأ محادثة وسيرد عليك فريق الدعم في أقرب وقت', 'chat')}`);
    this.root.onclick = (e) => {
      if (e.target.closest('[data-new]')) return this.newForm();
      const o = e.target.closest('[data-open]');
      if (o) this.open(o.dataset.open);
    };
    this.root.onkeydown = (e) => { const o = e.target.closest('[data-open]'); if (o && e.key === 'Enter') this.open(o.dataset.open); };
  }

  newForm() {
    mount(this.root, html`<form class="stack" style="padding:16px" id="sp-new">
      <button type="button" class="btn btn-ghost btn-sm" data-back>${icon('arrow')} رجوع</button>
      <div class="field"><label>الموضوع</label><input class="input" name="subject" maxlength="140" required placeholder="مثال: استفسار عن دفع الطلب"></div>
      <div class="field"><label>رسالتك</label><textarea class="input" name="body" rows="5" required></textarea></div>
      <button class="btn btn-primary btn-block" type="submit">${icon('send')} إرسال</button>
    </form>`);
    this.root.onclick = (e) => { if (e.target.closest('[data-back]')) this.list(); };
    $('#sp-new', this.root).addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      withLoading(f.querySelector('[type=submit]'), async () => {
        try {
          const c = await api.post('/api/support/conversations', { subject: f.subject.value, body: f.body.value });
          this.open(c._id);
        } catch (err) { toastError(err); }
      });
    });
  }

  async open(id) {
    this.current = id;
    mount(this.root, html`<div class="loader"></div>`);
    let data;
    try { data = await api.get(`/api/support/conversations/${id}`); } catch (e) { toastError(e); return this.list(); }
    this.socket?.emit('conv:join', id);
    api.post(`/api/support/conversations/${id}/read`).catch(() => {});
    const c = data.conversation;
    const closed = c.status === 'closed';
    this.root.innerHTML = html`<div style="display:flex;flex-direction:column;height:100%">
      <div class="row-between" style="padding:10px 14px;background:#fff;border-bottom:1px solid var(--line-2)">
        <button class="btn btn-ghost btn-sm" data-back>${icon('arrow')} المحادثات</button>
        <span data-status>${supportBadge(c.status)}</span></div>
      <div style="padding:8px 14px 0;font-weight:700">${c.subject}</div>
      <div class="messages" id="msgs" style="flex:1;overflow-y:auto"></div>
      <div class="typing" id="typing"></div>
      ${closed ? html`<div class="panel-note" style="margin:10px">هذه المحادثة مغلقة. ابدأ محادثة جديدة إذا احتجت مساعدة.</div>`
        : html`<form class="composer" id="composer"><textarea class="input" name="body" rows="1" placeholder="اكتب رسالتك…" aria-label="رسالة"></textarea>
        <button class="btn btn-primary btn-icon" type="submit" aria-label="إرسال">${icon('send')}</button></form>`}
    </div>`.s;
    this.msgs = $('#msgs', this.root);
    data.messages.forEach((m) => this.appendMessage(m, false));
    this.scroll();
    this.root.onclick = (e) => { if (e.target.closest('[data-back]')) this.list(); };
    const form = $('#composer', this.root);
    if (form) {
      const ta = form.body;
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
      ta.addEventListener('input', () => { this.socket?.emit('conv:typing', id); });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = ta.value.trim();
        if (!body) return;
        ta.value = '';
        try { await api.post(`/api/support/conversations/${id}/messages`, { body }); } catch (err) { ta.value = body; toastError(err); }
      });
    }
  }

  appendMessage(m, scroll = true) {
    if (!this.msgs || this.msgs.querySelector(`[data-id="${m._id}"]`)) return;
    const me = window.__me;
    const mine = m.mine !== undefined ? m.mine : (me && String(m.senderId) === String(me._id));
    const cls = m.senderType === 'system' ? 'system' : mine ? 'mine' : 'theirs';
    const el = document.createElement('div');
    el.className = `msg ${cls}`;
    el.dataset.id = m._id;
    el.innerHTML = html`${m.body}${cls !== 'system' ? html`<div class="meta">${cls === 'theirs' ? 'فريق الدعم · ' : ''}${ago(m.createdAt)}</div>` : ''}`.s;
    this.msgs.append(el);
    if (scroll) this.scroll();
    if (cls === 'theirs') { $('#typing', this.root) && ($('#typing', this.root).textContent = ''); api.post(`/api/support/conversations/${this.current}/read`).catch(() => {}); }
  }
  showTyping() {
    const t = $('#typing', this.root);
    if (!t) return;
    t.textContent = 'فريق الدعم يكتب الآن…';
    clearTimeout(this.tt);
    this.tt = setTimeout(() => { t.textContent = ''; }, 2500);
  }
  scroll() { if (this.msgs) this.msgs.scrollTop = this.msgs.scrollHeight; }
}
