/* Versión móvil: los datos se guardan en este teléfono (sin servidor).
   Tiene las mismas reglas que server.js y la misma forma de uso para la página. */
window.crearBase = function (onStatus) {
  'use strict';
  const KEY = 'ronda-cafe-movil';
  const ICONS = ['taza', 'solo', 'leche', 'llevar', 'cafetera', 'grano', 'infusion'];
  const subs = { people: [], rounds: [], settings: [] };

  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const reject = message => { const e = new Error(message); e.userMessage = message; throw e; };
  // Precio de un café en céntimos: entre 0,05 € y 20 €.
  const isPrice = v => Number.isInteger(v) && v >= 5 && v <= 2000;

  function load() {
    const text = localStorage.getItem(KEY);
    if (!text) return { people: {}, rounds: {}, settings: {} };
    const d = JSON.parse(text);
    if (!d.people || !d.rounds) throw new Error('formato no reconocido');
    d.settings = d.settings || {};
    return d;
  }

  const emit = data => Object.keys(subs).forEach(name => {
    const docs = Object.entries(data[name]).map(([id, d]) => ({ id, data: () => d }));
    subs[name].forEach(fn => fn({ docs }));
  });

  function cleanPerson(d) {
    const name = String(d.name || '').trim().slice(0, 40);
    if (!name) reject('Falta el nombre.');
    const person = { name, active: d.active !== false, createdAt: Number(d.createdAt) || Date.now() };
    const drink = String(d.drink || '').trim().slice(0, 40);
    if (drink) person.drink = drink;
    if (ICONS.includes(d.icon)) person.icon = d.icon;
    if (Number.isInteger(d.color) && d.color >= 0 && d.color < 8) person.color = d.color;
    if (d.guest === true) person.guest = true;
    for (const key of ['prevPaid', 'prevTaken'])
      if (Number.isInteger(d[key]) && d[key] > 0 && d[key] <= 100000) person[key] = d[key];
    return person;
  }

  function cleanRound(d, people) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) reject('Falta el día.');
    if (!Object.hasOwn(people, d.payer)) reject('Quien paga ya no está en la lista.');
    if (people[d.payer].guest) reject('Un invitado no puede pagar: solo toma cafés.');
    const cups = {};
    for (const [id, n] of Object.entries(d.cups || {})) {
      if (!Object.hasOwn(people, id)) reject('Alguien de la ronda ya no está en la lista.');
      if (!Number.isInteger(n) || n < 1 || n > 20) reject('Número de cafés no válido.');
      cups[id] = n;
    }
    if (!Object.keys(cups).length) reject('Falta apuntar algún café.');
    const round = { date: d.date, payer: d.payer, cups, createdAt: Number(d.createdAt) || Date.now() };
    if (isPrice(d.price)) round.price = d.price;
    return round;
  }

  async function write(collection, id, op, body) {
    const state = load();   // por si se ha cambiado en otra pestaña
    const docs = state[collection];
    const exists = Object.hasOwn(docs, id);

    if (collection === 'settings') {
      if (!isPrice(body?.cents)) reject('El precio tiene que estar entre 0,05 € y 20 €.');
      docs[id] = { cents: body.cents };
    } else if (op === 'delete') {
      if (collection === 'people' && Object.values(state.rounds).some(r => r.payer === id || Object.hasOwn(r.cups, id)))
        reject('Tiene rondas apuntadas. Márcalo como «Ya no viene».');
      if (collection === 'people' && (docs[id]?.prevPaid || docs[id]?.prevTaken))
        reject('Tiene cafés de antes. Márcalo como «Ya no viene».');
      delete docs[id];
    } else {
      if (op === 'update' && !exists) reject('Ese registro ya no existe.');
      const merged = op === 'update' ? { ...docs[id], ...body } : { ...body };
      if (collection === 'rounds') {
        // Cada ronda se queda con el precio del día en que se apuntó; corregirla no lo cambia.
        merged.price = exists ? docs[id].price : state.settings.price?.cents;
        docs[id] = cleanRound(merged, state.people);
      } else {
        const person = cleanPerson(merged);
        const same = n => n.toLocaleLowerCase('es') === person.name.toLocaleLowerCase('es');
        const renamed = !exists || docs[id].name !== person.name;
        if (renamed && Object.entries(docs).some(([other, p]) => other !== id && same(p.name))) reject('Ya hay alguien con ese nombre.');
        docs[id] = person;
      }
    }

    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { reject('No se ha podido guardar: el móvil no deja escribir datos (¿navegación privada o sin espacio?).'); }
    emit(state);
  }

  const doc = (collection, id) => ({
    set: d => write(collection, id, 'set', d),
    update: d => write(collection, id, 'update', d),
    delete: () => write(collection, id, 'delete')
  });

  return {
    doc: path => doc(...path.split('/')),
    collection: name => ({
      doc: () => doc(name, newId()),
      add: d => doc(name, newId()).set(d),
      onSnapshot: fn => { subs[name].push(fn); }
    }),
    start() {
      const read = () => {
        try {
          const data = load();
          onStatus(true);
          emit(data);
        } catch (e) {
          onStatus(false);   // datos ilegibles: no se toca nada para no perderlos
        }
      };
      read();
      window.addEventListener('storage', e => { if (e.key === KEY) read(); });
      // Pide al móvil que no borre los datos para liberar espacio.
      navigator.storage?.persist?.();
    }
  };
};
