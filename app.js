import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

/* ---------- utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const slotDate = (day, t) => { const [y, m, d] = day.split('-').map(Number); const [hh, mm] = t.split(':').map(Number); return new Date(y, m - 1, d, hh, mm); };
const isPast = (day, t) => slotDate(day, t) < new Date();
const CUT_MIN = 30, BLOCK_EMAIL = 'bloqueo@peluqueria.local';
const isBlock = b => b && b.email === BLOCK_EMAIL;
const isFri = day => parseYmd(day).getDay() === 5;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const fmtDay = s => cap(parseYmd(s).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }));
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cleanSlots = a => [...new Set((a || []).filter(t => typeof t === 'string' && TIME_RE.test(t)))].sort();
const money = cents => ((Number(cents) || 0) / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const cmpB = (a, b) => (a.day + a.slot).localeCompare(b.day + b.slot);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

/* ---------- estado ---------- */
const configured = SUPABASE_URL && !SUPABASE_URL.includes('TU-PROYECTO') && !SUPABASE_ANON_KEY.startsWith('PEGA');
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const DEFAULTS = { title: 'Cortes de pelo', price_cents: 1000, contact: '', friday_slots: ['15:50', '16:20', '16:50', '17:20'] };
let settings = { ...DEFAULTS }, overrides = {}, taken = new Set();
let adminBookings = [], myBookings = [], myIds = store.get('peluIds', []).filter(i => UUID_RE.test(i));
let isAdmin = false, loaded = false, errMsg = '', tab = 'reservar';

const slotsFor = day => (day in overrides) ? overrides[day] : (isFri(day) ? settings.friday_slots : []);
const abk = () => new Map(adminBookings.map(b => [b.day + '_' + b.slot, b]));
const bookedTimes = day => adminBookings.filter(b => b.day === day).map(b => b.slot);
const saveIds = () => store.set('peluIds', myIds);

function upcomingFridays(n) {
  const out = [], d = new Date(); d.setHours(0, 0, 0, 0);
  while (d.getDay() !== 5) d.setDate(d.getDate() + 1);
  for (let i = 0; i < n; i++) { out.push(ymd(d)); d.setDate(d.getDate() + 7); }
  return out;
}
function allDays() {
  const today = ymd(new Date()), set = new Set(upcomingFridays(52));
  Object.keys(overrides).forEach(k => { if (k >= today) set.add(k); });
  return [...set].sort();
}

const ICON = {
  cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h8M18 7h2M4 17h2M12 17h8"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>'
};

/* ---------- hoja inferior, aviso, confirmación ---------- */
function openSheet(title, ...content) {
  $('#sheet').replaceChildren(h('h3', { text: title }), ...content);
  $('#backdrop').hidden = false;
  document.body.classList.add('lock');
}
function closeSheet() { $('#backdrop').hidden = true; document.body.classList.remove('lock'); }
$('#backdrop').addEventListener('click', e => { if (e.target.id === 'backdrop') closeSheet(); });
window.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

let toastT = null;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 4200);
}
async function guard(btn, fn) {
  if (btn) btn.disabled = true;
  try { await fn(); }
  catch (e) {
    console.error(e);
    toast(e && e.userMessage ? e.userMessage : 'No se ha podido completar. Inténtalo de nuevo.');
  } finally { if (btn) btn.disabled = false; }
}
function confirmSheet(msg, okLabel, fn) {
  const ok = h('button', { class: 'btn danger-fill', onclick: () => guard(ok, async () => { await fn(); closeSheet(); }) }, okLabel);
  openSheet('¿Seguro?', h('p', { text: msg }), h('div', { class: 'row' }, ok, h('button', { class: 'btn ghost', onclick: closeSheet }, 'Volver')));
}
const must = r => { if (r.error) throw r.error; return r.data; };

/* ---------- carga de datos ---------- */
async function loadPublic() {
  const today = ymd(new Date());
  const [s, o, t] = await Promise.all([
    sb.from('settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('day_overrides').select('*').gte('day', today),
    sb.rpc('taken_slots', { from_date: today })
  ]);
  const sd = must(s), od = must(o), td = must(t);
  if (sd) settings = { ...DEFAULTS, ...sd, friday_slots: cleanSlots(sd.friday_slots) };
  overrides = {}; (od || []).forEach(r => { overrides[r.day] = cleanSlots(r.slots); });
  taken = new Set((td || []).map(r => r.day + '_' + r.slot));
}
async function loadMine() {
  if (!myIds.length) { myBookings = []; return; }
  myBookings = must(await sb.rpc('my_bookings', { ids: myIds })) || [];
}
async function loadAdmin() {
  if (!isAdmin) { adminBookings = []; return; }
  adminBookings = must(await sb.from('bookings').select('*').gte('day', ymd(new Date())).in('status', ['pending', 'paid']).order('day').order('slot')) || [];
  const now = new Date();
  adminBookings = adminBookings.filter(b => b.status === 'paid' || (b.expires_at && new Date(b.expires_at) > now));
}
async function refresh() {
  try {
    await loadPublic(); await loadMine(); await loadAdmin();
    loaded = true; errMsg = '';
  } catch (e) {
    console.error(e);
    errMsg = 'No se han podido cargar los datos. Comprueba tu conexión.';
  }
  render();
}

/* ---------- acceso del peluquero ---------- */
async function checkOwner() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { isAdmin = false; return; }
  const { data } = await sb.rpc('is_owner');
  isAdmin = data === true;
}
function openLogin() {
  if (isAdmin) { toast('Ya has entrado como peluquero'); return; }
  const email = h('input', { class: 'inp', type: 'email', autocomplete: 'email', placeholder: 'tu@email.com' });
  const pass = h('input', { class: 'inp', type: 'password', autocomplete: 'current-password', placeholder: 'Contraseña' });
  const send = h('button', { class: 'btn', onclick: () => guard(send, async () => {
    const v = email.value.trim();
    if (!EMAIL_RE.test(v)) { toast('Escribe un email válido'); return; }
    if (!pass.value) { toast('Escribe tu contraseña'); return; }
    const { error } = await sb.auth.signInWithPassword({ email: v, password: pass.value });
    if (error) throw { userMessage: 'Email o contraseña incorrectos.' };
    await checkOwner();
    if (!isAdmin) { await sb.auth.signOut(); throw { userMessage: 'Esta cuenta no es la del peluquero.' }; }
    closeSheet(); await refresh(); toast('Has entrado como peluquero');
  }) }, 'Entrar');
  openSheet('Acceso peluquero', h('label', { text: 'Email' }), email, h('label', { text: 'Contraseña' }), pass,
    h('div', { class: 'row' }, send, h('button', { class: 'btn ghost', onclick: closeSheet }, 'Cancelar')));
}

/* ---------- llamadas a la función de reservas ---------- */
async function callApi(body) {
  const { data, error } = await sb.functions.invoke('reservar', { body });
  if (error) {
    let msg = 'No se ha podido completar. Inténtalo de nuevo.';
    try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) {}
    throw { userMessage: msg };
  }
  return data;
}

/* ---------- vista: reservar ---------- */
function viewReservar() {
  const wrap = h('div');
  const mine = new Set(myBookings.filter(b => b.status === 'paid' || b.status === 'pending').map(b => b.day + '_' + b.slot));
  let any = false;
  for (const day of allDays()) {
    const slots = slotsFor(day);
    if (!slots.length) continue;
    const last = slots[slots.length - 1];
    if (new Date() >= new Date(slotDate(day, last).getTime() + CUT_MIN * 60000)) continue; // el día desaparece cuando termina el último corte
    any = true;
    const free = slots.filter(t => !taken.has(day + '_' + t) && !isPast(day, t)).length;
    wrap.append(h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', { text: fmtDay(day) }),
        h('span', { class: 'pill' + (free ? '' : ' warn'), text: free ? `${free} ${free === 1 ? 'hueco' : 'huecos'}` : 'Completo' })),
      h('div', { class: 'slots' }, slots.map(t => {
        const key = day + '_' + t;
        if (mine.has(key)) return h('button', { class: 'slot mine', onclick: () => setTab('citas') }, h('b', { text: t }), h('small', { text: 'Tu cita' }));
        if (taken.has(key)) return h('button', { class: 'slot taken', disabled: true }, h('b', { text: t }), h('small', { text: 'Ocupado' }));
        if (isPast(day, t)) return h('button', { class: 'slot taken', disabled: true }, h('b', { text: t }), h('small', { text: 'Pasado' }));
        return h('button', { class: 'slot', onclick: () => openBook(day, t) }, h('b', { text: t }), h('small', { text: 'Libre' }));
      }))));
  }
  if (!any) wrap.append(h('div', { class: 'empty' }, h('h2', { text: 'No hay huecos por ahora' }), h('p', { class: 'muted', text: 'Cuando se abra una fecha nueva aparecerá aquí.' })));
  return wrap;
}
function openBook(day, slot) {
  const name = h('input', { class: 'inp', type: 'text', maxlength: '40', autocomplete: 'given-name', placeholder: 'Tu nombre', value: store.get('peluName', '') });
  const email = h('input', { class: 'inp', type: 'email', autocomplete: 'email', placeholder: 'tu@email.com', value: store.get('peluEmail', '') });
  const ok = h('button', { class: 'btn', onclick: () => doBook(day, slot, name.value, email.value, ok) }, `Pagar ${money(settings.price_cents)} y reservar`);
  openSheet('Reservar cita',
    h('p', { text: `${fmtDay(day)} a las ${slot}` }),
    h('label', { text: 'Nombre' }), name,
    h('label', { text: 'Email (para el recibo)' }), email,
    h('p', { class: 'pay', text: `Pagas ${money(settings.price_cents)} con tarjeta antes de venir. El hueco se te guarda 30 minutos mientras pagas.` }),
    h('div', { class: 'row' }, ok, h('button', { class: 'btn ghost', onclick: closeSheet }, 'Volver')));
}
function doBook(day, slot, rawName, rawEmail, btn) {
  const name = rawName.trim(), email = rawEmail.trim();
  if (!name) { toast('Escribe tu nombre'); return; }
  if (!EMAIL_RE.test(email)) { toast('Escribe un email válido'); return; }
  return guard(btn, async () => {
    store.set('peluName', name); store.set('peluEmail', email);
    const data = await callApi({ action: 'create', day, slot, name, email });
    if (!data || !UUID_RE.test(data.booking_id) || typeof data.url !== 'string' || !data.url.startsWith('https://checkout.stripe.com/')) {
      throw { userMessage: 'No se ha podido iniciar el pago.' };
    }
    myIds.push(data.booking_id); saveIds();
    location.href = data.url;
  });
}

/* ---------- vista: mis citas ---------- */
function viewCitas() {
  const list = myBookings.filter(b => b.status !== 'expired').sort(cmpB);
  const wrap = h('div');
  if (!list.length) return h('div', { class: 'empty' }, h('h2', { text: 'Aún no tienes citas' }), h('p', { class: 'muted', text: 'Reserva un hueco y aparecerá aquí.' }),
    h('button', { class: 'btn', onclick: () => setTab('reservar') }, 'Ver huecos'));
  const labels = { paid: ['ok', 'Pagada'], pending: ['warn', 'Esperando el pago'], cancelled: ['warn', 'Cancelada'] };
  list.forEach(b => {
    const [cls, txt] = labels[b.status] || ['', b.status];
    wrap.append(h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', { text: fmtDay(b.day) }), h('span', { class: 'pill ' + cls, text: txt })),
      h('div', { class: 'big', text: b.slot }),
      h('p', { class: 'muted', style: 'margin:0', text: `A nombre de ${b.name}` }),
      b.status === 'cancelled' && h('p', { class: 'pay', text: 'Esta cita se ha cancelado. Si habías pagado, recibirás la devolución.' })));
  });
  wrap.append(h('p', { class: 'hint', style: 'text-align:center', text: settings.contact ? `Para cambiar o cancelar una cita, contacta con ${settings.contact}.` : 'Para cambiar o cancelar una cita, habla con quien te corta el pelo.' }));
  return wrap;
}

/* ---------- vista: agenda (peluquero) ---------- */
function viewAgenda() {
  const up = adminBookings.filter(b => !isPast(b.day, b.slot));
  const real = up.filter(b => !isBlock(b));
  const paid = real.filter(b => b.status === 'paid').length;
  const wrap = h('div', null,
    h('div', { class: 'summary' },
      h('div', { class: 'stat' }, h('b', { text: paid }), h('span', { text: paid === 1 ? 'cita pagada' : 'citas pagadas' })),
      h('div', { class: 'stat' }, h('b', { text: real.length - paid }), h('span', { text: 'esperando pago' }))),
    h('button', { class: 'btn', style: 'width:100%;margin-bottom:14px', onclick: () => openDaySheet(null) }, '+ Añadir día'));
  for (const day of allDays()) wrap.append(agendaCard(day));
  return wrap;
}
function agendaCard(day) {
  const times = cleanSlots([...slotsFor(day), ...bookedTimes(day)]);
  const over = day in overrides, fri = isFri(day), closed = !slotsFor(day).length;
  const tag = closed ? 'Cerrado' : over ? (fri ? 'Cambiado' : 'Día extra') : 'Estándar';
  const map = abk();
  return h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', { text: fmtDay(day) }), h('span', { class: 'pill' + (closed ? ' warn' : ''), text: tag })),
    times.length ? h('div', null, times.map(t => {
      const b = map.get(day + '_' + t);
      const blk = isBlock(b);
      return h('div', { class: 'arow' + (isPast(day, t) ? ' past' : '') },
        h('b', { class: 't', text: t }),
        b ? h('span', { class: 'who', text: blk ? 'Reservada por ti' : b.name }) : h('span', { class: 'muted', text: 'Libre' }),
        b ? h('span', { class: 'pill ' + (blk || b.status === 'paid' ? 'ok' : 'warn'), text: blk ? 'Bloqueada' : b.status === 'paid' ? 'Pagada' : 'Sin pagar' })
          : (isPast(day, t) ? h('span') : h('button', { class: 'btn small ghost', onclick: () => blockSlot(day, t) }, 'Reservar')),
        b ? h('button', { class: 'x', 'aria-label': blk ? 'Liberar ' + t : 'Cancelar cita de ' + b.name, onclick: () => cancelBooking(b) }, '×') : h('span'));
    })) : h('p', { class: 'muted', style: 'margin:0', text: 'Sin cortes este día.' }),
    h('div', { class: 'row' }, h('button', { class: 'btn small ghost', onclick: () => openDaySheet(day) }, 'Editar horas')));
}
function blockSlot(day, t) {
  guard(null, async () => {
    must(await sb.from('bookings').insert({ day, slot: t, name: 'Reservado', email: BLOCK_EMAIL, status: 'paid' }));
    toast('Hora reservada'); await refresh();
  });
}
function cancelBooking(b) {
  if (isBlock(b)) {
    confirmSheet(`¿Liberar la hora ${b.slot} del ${fmtDay(b.day)}? Volverá a aparecer libre para tus amigos.`, 'Sí, liberar', async () => {
      must(await sb.from('bookings').update({ status: 'cancelled' }).eq('id', b.id));
      toast('Hora liberada'); await refresh();
    });
    return;
  }
  const msg = b.status === 'paid'
    ? `¿Cancelar la cita de ${b.name} (${fmtDay(b.day)}, ${b.slot})? Ya la ha pagado: tendrás que devolverle el dinero desde el panel de Stripe.`
    : `¿Cancelar la cita de ${b.name} (${fmtDay(b.day)}, ${b.slot})?`;
  confirmSheet(msg, 'Sí, cancelar', async () => {
    must(await sb.from('bookings').update({ status: 'cancelled' }).eq('id', b.id));
    toast('Cita cancelada'); await refresh();
  });
}

/* editor de horas (días y ajustes) */
function slotEditor(state, isLocked) {
  const chips = h('div', { class: 'chips' });
  const one = h('input', { class: 'inp', type: 'time', 'aria-label': 'Hora' });
  const from = h('input', { class: 'inp', type: 'time', value: '15:50', 'aria-label': 'Desde' });
  const to = h('input', { class: 'inp', type: 'time', value: '17:20', 'aria-label': 'Hasta' });
  const every = h('select', { class: 'inp', 'aria-label': 'Cada' }, [20, 25, 30, 40, 45, 60].map(n => h('option', { value: n, selected: n === 30 }, n + ' min')));
  const mins = s => { const [a, b] = s.split(':').map(Number); return a * 60 + b; };
  const hhmm = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  function draw() {
    state.slots = cleanSlots(state.slots);
    chips.replaceChildren(...(state.slots.length ? state.slots.map(t => {
      const locked = isLocked(t);
      return h('span', { class: 'chip' + (locked ? ' locked' : '') }, t,
        locked ? h('em', { text: 'reservada' }) : h('button', { 'aria-label': 'Quitar ' + t, onclick: () => { state.slots = state.slots.filter(x => x !== t); draw(); } }, '×'));
    }) : [h('span', { class: 'muted', text: 'Sin horas todavía' })]));
  }
  const addOne = h('button', { class: 'btn small', onclick: () => {
    if (!TIME_RE.test(one.value)) { toast('Elige una hora'); return; }
    state.slots.push(one.value); one.value = ''; draw();
  } }, 'Añadir');
  const addRange = h('button', { class: 'btn small ghost', style: 'margin-top:10px', onclick: () => {
    if (!TIME_RE.test(from.value) || !TIME_RE.test(to.value)) { toast('Pon hora de inicio y de fin'); return; }
    const f = mins(from.value), t = mins(to.value), step = Number(every.value);
    if (t < f) { toast('La hora final debe ser posterior a la inicial'); return; }
    for (let m = f, n = 0; m <= t && n < 40; m += step, n++) state.slots.push(hhmm(m));
    draw();
  } }, 'Añadir varias');
  const box = h('div', null,
    h('label', { text: 'Horas de corte' }), chips,
    h('label', { text: 'Añadir una hora' }), h('div', { class: 'addrow' }, one, addOne),
    h('label', { text: 'Añadir varias seguidas' }),
    h('div', { class: 'grid3' }, h('div', null, h('label', { text: 'Desde' }), from), h('div', null, h('label', { text: 'Hasta' }), to), h('div', null, h('label', { text: 'Cada' }), every)),
    addRange);
  draw();
  return { el: box, redraw: draw };
}
function openDaySheet(day) {
  const isNew = !day;
  const state = { day: day || '', slots: day ? [...slotsFor(day)] : [] };
  const locked = t => !!state.day && bookedTimes(state.day).includes(t);
  const ed = slotEditor(state, locked);
  const dayInp = isNew ? h('input', { class: 'inp', type: 'date', min: ymd(new Date()), onchange: e => {
    state.day = e.target.value;
    if (state.day && state.day in overrides) state.slots = [...overrides[state.day]];
    else if (state.day && isFri(state.day) && !state.slots.length) state.slots = [...settings.friday_slots];
    ed.redraw();
  } }) : null;
  const write = async slots => {
    must(await sb.from('day_overrides').upsert({ day: state.day, slots: cleanSlots(slots) }));
    closeSheet(); await refresh();
  };
  const save = h('button', { class: 'btn', onclick: () => {
    if (!state.day) { toast('Elige un día'); return; }
    if (state.day < ymd(new Date())) { toast('Elige hoy o un día futuro'); return; }
    if (bookedTimes(state.day).some(t => !state.slots.includes(t))) { toast('Hay citas en horas que has quitado'); return; }
    guard(save, async () => { await write(state.slots); toast('Guardado'); });
  } }, 'Guardar');
  const extra = [];
  if (!isNew) {
    extra.push(h('button', { class: 'btn ghost', onclick: ev => {
      if (bookedTimes(day).length) { toast('Cancela antes las citas de ese día'); return; }
      guard(ev.currentTarget, async () => { await write([]); toast('Día cerrado'); });
    } }, 'Cerrar el día'));
    if (day in overrides) extra.push(h('button', { class: 'btn ghost', onclick: ev => {
      const res = isFri(day) ? settings.friday_slots : [];
      if (bookedTimes(day).some(t => !res.includes(t))) { toast('Hay citas fuera del horario estándar; cancélalas primero'); return; }
      guard(ev.currentTarget, async () => {
        must(await sb.from('day_overrides').delete().eq('day', day));
        closeSheet(); toast(isFri(day) ? 'Vuelve el horario estándar' : 'Día eliminado'); await refresh();
      });
    } }, isFri(day) ? 'Volver al horario estándar' : 'Eliminar este día'));
  }
  openSheet(isNew ? 'Añadir día' : fmtDay(day),
    isNew && h('label', { text: 'Día', style: 'margin-top:0' }), dayInp,
    ed.el,
    h('div', { class: 'row' }, save, ...extra, h('button', { class: 'btn ghost', onclick: closeSheet }, 'Cancelar')));
}

/* ---------- vista: ajustes (peluquero) ---------- */
function viewAjustes() {
  const state = { slots: [...settings.friday_slots] };
  const title = h('input', { class: 'inp', type: 'text', maxlength: '40', value: settings.title });
  const price = h('input', { class: 'inp', type: 'text', inputmode: 'decimal', value: String(settings.price_cents / 100).replace('.', ',') });
  const contact = h('input', { class: 'inp', type: 'text', maxlength: '60', placeholder: 'Ej. WhatsApp 600 123 456', value: settings.contact });
  const ed = slotEditor(state, () => false);
  const save = h('button', { class: 'btn', style: 'width:100%;margin-top:18px', onclick: () => {
    const p = Number(price.value.replace(',', '.'));
    if (!isFinite(p) || p < 0.5) { toast('El precio mínimo es 0,50 €'); return; }
    guard(save, async () => {
      must(await sb.from('settings').upsert({ id: 1, title: title.value.trim() || DEFAULTS.title, price_cents: Math.round(p * 100), contact: contact.value.trim(), friday_slots: cleanSlots(state.slots) }));
      toast('Ajustes guardados'); await refresh();
    });
  } }, 'Guardar ajustes');
  const out = h('button', { class: 'btn ghost', style: 'width:100%;margin-top:10px', onclick: () => guard(out, async () => { await sb.auth.signOut(); toast('Has salido'); }) }, 'Salir del modo peluquero');
  return h('div', null, h('section', { class: 'card' },
    h('label', { text: 'Título', style: 'margin-top:0' }), title,
    h('label', { text: 'Precio del corte (€)' }), price,
    h('label', { text: 'Contacto para dudas o cambios' }), contact,
    h('h2', { text: 'Horario estándar de los viernes', style: 'margin-top:22px' }),
    h('p', { class: 'hint', text: 'Se aplica a todos los viernes que no hayas cambiado en la Agenda.' }),
    ed.el, save), out);
}

/* ---------- pintado general ---------- */
function setTab(t) { tab = t; render(); window.scrollTo(0, 0); }
function renderTabs() {
  const items = isAdmin
    ? [['agenda', 'Agenda', ICON.list], ['reservar', 'Reservar', ICON.cal], ['citas', 'Mis citas', ICON.check], ['ajustes', 'Ajustes', ICON.sliders]]
    : [['reservar', 'Reservar', ICON.cal], ['citas', 'Mis citas', ICON.check]];
  $('#tabs').replaceChildren(...items.map(([id, label, svg]) => {
    const b = h('button', { class: 'tab' + (tab === id ? ' on' : ''), 'aria-current': tab === id ? 'page' : null, onclick: () => setTab(id) });
    b.insertAdjacentHTML('afterbegin', svg);
    b.append(label);
    return b;
  }));
}
function render() {
  $('#title').textContent = settings.title || DEFAULTS.title;
  $('#eyebrow').textContent = isAdmin && (tab === 'agenda' || tab === 'ajustes') ? 'Panel del peluquero' : 'Peluquería en casa';
  $('#ownerLink').hidden = isAdmin;
  renderTabs();
  let v;
  if (!configured) v = h('div', { class: 'note err', text: 'Falta configurar la app: abre config.js y pon la URL y la anon key de tu proyecto de Supabase.' });
  else if (!loaded) v = h('div', { class: 'muted center', text: errMsg || 'Cargando…' });
  else {
    if (tab === 'agenda' && !isAdmin) tab = 'reservar';
    v = ({ reservar: viewReservar, citas: viewCitas, agenda: viewAgenda, ajustes: viewAjustes }[tab] || viewReservar)();
  }
  $('#view').replaceChildren(...(errMsg && loaded ? [h('div', { class: 'note err', text: errMsg })] : []), v);
}

/* ---------- vuelta desde Stripe ---------- */
async function handleReturn() {
  const q = new URLSearchParams(location.search);
  const id = q.get('booking'), pago = q.get('pago');
  if (!id || !pago || !UUID_RE.test(id)) return;
  history.replaceState(null, '', location.pathname);
  if (!myIds.includes(id)) { myIds.push(id); saveIds(); }
  if (pago === 'ok') {
    tab = 'citas'; toast('¡Pago recibido! Confirmando tu cita…');
    for (let i = 0; i < 10; i++) {
      await refresh();
      if (myBookings.some(b => b.id === id && b.status === 'paid')) { toast('Tu cita está confirmada ✔'); return; }
      await new Promise(r => setTimeout(r, 2000));
    }
  } else {
    callApi({ action: 'release', booking_id: id }).catch(() => {});
    toast('Pago cancelado. El hueco se ha liberado.');
  }
}

/* ---------- arranque ---------- */
$('#ownerLink').addEventListener('click', () => configured && openLogin());
window.addEventListener('hashchange', () => { if (location.hash === '#admin' && configured && !isAdmin) openLogin(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

async function init() {
  render();
  if (!configured) return;
  await checkOwner();
  if (isAdmin) tab = 'agenda';
  await refresh();
  if (location.hash === '#admin' && !isAdmin) openLogin();
  handleReturn(); // sin esperar: va comprobando el pago en segundo plano
  sb.auth.onAuthStateChange(() => {
    setTimeout(async () => { const was = isAdmin; await checkOwner(); if (isAdmin && !was) tab = 'agenda'; if (!isAdmin && was) tab = 'reservar'; await refresh(); }, 0);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden && $('#backdrop').hidden) refresh(); }, 30000);
}
init();
