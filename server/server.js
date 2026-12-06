require('dotenv').config();
const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const admin = require('firebase-admin');

/* ============ CONEXIÓN A LAS BASES DE DATOS (valores en server/.env) ============ */
// 1) SUPABASE (SQL): URL y service_role key
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
// 2) FIREBASE (NoSQL): archivo JSON de la cuenta de servicio
// En la nube (Render): pega el contenido completo del JSON en la variable FIREBASE_SERVICE_ACCOUNT_JSON.
// En tu computadora: usa el archivo indicado en FIREBASE_SERVICE_ACCOUNT.
const firebaseKey = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
  : require(path.resolve(__dirname, process.env.FIREBASE_SERVICE_ACCOUNT));
admin.initializeApp({ credential: admin.credential.cert(firebaseKey) });
const db = admin.firestore();
/* ================================================================================ */

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

const wrap = f => (q, s) => f(q, s).catch(e => s.status(500).json({ error: e.message }));

// AUTENTICACIÓN: valida el token de Supabase Auth y carga el rol desde la tabla usuarios
async function auth(req, res, next) {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  const { data, error } = await sb.auth.getUser(t);
  if (error || !data.user) return res.status(401).json({ error: 'No autenticado' });
  let { data: u } = await sb.from('usuarios').select('*').eq('id', data.user.id).maybeSingle();
  if (!u) {
    const r = await sb.from('usuarios').insert({ id: data.user.id, nombre: data.user.email.split('@')[0], correo: data.user.email, rol: 'cliente' }).select().single();
    u = r.data;
  }
  req.user = u; next();
}
// ROLES Y PERMISOS: lista los roles permitidos por ruta
const role = (...r) => (q, s, n) => (r.includes(q.user.rol) ? n() : s.status(403).json({ error: 'Tu rol no tiene permiso para esta acción' }));
const staff = role('admin', 'empleado'), soloAdmin = role('admin');

const notify = (usuario_id, tipo, reservacion_id, mensaje, detalle = {}) =>
  db.collection('notificaciones_y_actividad').add({ usuario_id, tipo, reservacion_id, mensaje, detalle, fecha: new Date().toISOString() });

app.get('/api/config', (q, s) => s.json({ url: process.env.SUPABASE_URL, anonKey: process.env.SUPABASE_ANON_KEY }));
app.get('/api/me', auth, (q, s) => s.json(q.user));

/* ---------- SALONES (SQL: datos base | Firestore: perfil flexible) ---------- */
app.get('/api/salones', auth, wrap(async (q, s) => {
  const { data, error } = await sb.from('salones').select('*').order('nombre');
  if (error) throw error;
  const docs = data.length ? await db.getAll(...data.map(x => db.collection('perfiles_salon').doc(x.id))) : [];
  s.json(data.map((x, i) => ({ ...x, perfil: docs[i].exists ? docs[i].data() : {} })));
}));
app.post('/api/salones', auth, soloAdmin, wrap(async (q, s) => {
  const { nombre, capacidad, precio_hora, descripcion, amenidades, reglas, ubicacion } = q.body;
  const { data, error } = await sb.from('salones').insert({ nombre, capacidad, precio_hora }).select().single();
  if (error) throw error;
  try { await db.collection('perfiles_salon').doc(data.id).set({ salon_id: data.id, descripcion, amenidades, reglas, ubicacion, actualizado_en: new Date().toISOString() }); }
  catch (e) { await sb.from('salones').delete().eq('id', data.id); throw e; } // revierte SQL si falla NoSQL
  s.json(data);
}));
app.put('/api/salones/:id', auth, soloAdmin, wrap(async (q, s) => {
  const { nombre, capacidad, precio_hora, descripcion, amenidades, reglas, ubicacion } = q.body;
  const { error } = await sb.from('salones').update({ nombre, capacidad, precio_hora }).eq('id', q.params.id);
  if (error) throw error;
  await db.collection('perfiles_salon').doc(q.params.id).set({ salon_id: q.params.id, descripcion, amenidades, reglas, ubicacion, actualizado_en: new Date().toISOString() }, { merge: true });
  s.json({ ok: true });
}));
app.delete('/api/salones/:id', auth, soloAdmin, wrap(async (q, s) => {
  const { error } = await sb.from('salones').delete().eq('id', q.params.id);
  if (error) throw new Error(error.code === '23503' ? 'Este salón tiene reservaciones; elimínalas primero' : error.message);
  await db.collection('perfiles_salon').doc(q.params.id).delete();
  s.json({ ok: true });
}));

/* ---------- RESERVACIONES (SQL: reservación | Firestore: notificaciones) ---------- */
app.get('/api/reservaciones', auth, wrap(async (q, s) => {
  let qry = sb.from('reservaciones').select('*, salones(nombre), usuarios(nombre)').order('fecha_inicio', { ascending: false });
  if (q.user.rol === 'cliente') qry = qry.eq('usuario_id', q.user.id);
  const { data, error } = await qry;
  if (error) throw error;
  s.json(data);
}));
app.post('/api/reservaciones', auth, wrap(async (q, s) => {
  const { salon_id, fecha_inicio, fecha_fin } = q.body;
  const { data: salon } = await sb.from('salones').select('nombre, precio_hora').eq('id', salon_id).single();
  const horas = (new Date(fecha_fin) - new Date(fecha_inicio)) / 36e5;
  const { data, error } = await sb.from('reservaciones')
    .insert({ usuario_id: q.user.id, salon_id, fecha_inicio, fecha_fin, total: Math.max(horas, 0) * salon.precio_hora }).select().single();
  if (error) return s.status(error.code === '23P01' ? 409 : 400).json({ error: error.code === '23P01' ? 'El salón ya está reservado en ese horario' : error.message });
  await notify(q.user.id, 'reservacion_creada', data.id, `Reservación en ${salon.nombre} registrada`,
    { salon: salon.nombre, fecha_evento: fecha_inicio, horas, total: data.total });
  s.json(data);
}));
app.put('/api/reservaciones/:id', auth, staff, wrap(async (q, s) => {
  const { data, error } = await sb.from('reservaciones').update({ estado: q.body.estado }).eq('id', q.params.id).select().single();
  if (error) throw error;
  await notify(data.usuario_id, 'estado_actualizado', data.id, `Tu reservación ahora está ${data.estado}`,
    { estado_nuevo: data.estado, fecha_evento: data.fecha_inicio });
  s.json(data);
}));
app.delete('/api/reservaciones/:id', auth, wrap(async (q, s) => {
  const { data: r } = await sb.from('reservaciones').select('usuario_id').eq('id', q.params.id).single();
  if (!r || (q.user.rol === 'cliente' && r.usuario_id !== q.user.id)) return s.status(403).json({ error: 'No puedes eliminar esta reservación' });
  const { error } = await sb.from('reservaciones').delete().eq('id', q.params.id);
  if (error) throw error;
  const snap = await db.collection('notificaciones_y_actividad').where('reservacion_id', '==', q.params.id).get();
  const batch = db.batch(); snap.forEach(d => batch.delete(d.ref)); await batch.commit();
  s.json({ ok: true });
}));

/* ---------- ACTIVIDAD (Firestore) ---------- */
app.get('/api/actividad', auth, wrap(async (q, s) => {
  let ref = db.collection('notificaciones_y_actividad');
  if (q.user.rol !== 'admin') ref = ref.where('usuario_id', '==', q.user.id);
  const snap = await ref.get();
  s.json(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 15));
}));

app.listen(process.env.PORT || 3000, () => console.log('Servidor en http://localhost:' + (process.env.PORT || 3000)));
