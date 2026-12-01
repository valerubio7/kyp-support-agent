import { describe, expect, it } from 'bun:test';
import { validatePlan } from '../../src/cases/plan.js';
import { threadErrors } from '../../src/cases/plan-rules.js';

const plan = (steps: unknown[], over: Record<string, unknown> = {}) => ({ wants_now: 'cobrar', steps, panel_questions: [], ...over });
const msg = { type: 'customer_message', text: 'hola' };
const wait = { type: 'wait', wait_for: 'customer', reason: 'espera comprobante' };
const pay = { type: 'manual', action: 'register_payment', amount: 1500.5, account: 'mp-1' };
const errors = (input: unknown) => {
  const r = validatePlan(input);
  if (r.ok) throw new Error('se esperaba un plan inválido');
  return r.errors;
};

describe('validatePlan (S3)', () => {
  it('acepta un plan válido con todos los tipos y devuelve el plan tipado', () => {
    const input = plan(
      [
        { type: 'panel_question', question: '¿cuenta?', options: ['a', 'b'] },
        pay,
        { type: 'manual', action: 'dispatch', group_id: 'g1' },
        { type: 'backoffice_change', action: 'update_shipping', fields: { calle: 'x' } },
        { type: 'backoffice_change', action: 'create_ticket', ticket_type: 'reclamo', summary: 's' },
        msg,
        wait,
      ],
      { panel_questions: [{ question: '¿ok?' }, { question: '¿otra?', options: ['si', 'no'] }] },
    );
    const r = validatePlan(input);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.plan).toEqual(input);
  });

  it('acepta team_message (sin consulta al panel)', () => {
    expect(validatePlan(plan([{ type: 'team_message', to: 'Ana', text: 'está armado?' }, msg, wait])).ok).toBe(true);
  });

  it('rechaza un tipo de paso desconocido', () => {
    expect(errors(plan([{ type: 'borrar_todo' }])).length).toBeGreaterThan(0);
  });

  it('rechaza una acción fuera de la lista blanca (manual y backoffice_change)', () => {
    expect(errors(plan([{ type: 'manual', action: 'refund', amount: 1 }])).length).toBeGreaterThan(0);
    expect(errors(plan([{ type: 'backoffice_change', action: 'delete_customer' }])).length).toBeGreaterThan(0);
  });

  it('rechaza montos no positivos o no numéricos', () => {
    for (const amount of [0, -5, '100', Number.NaN])
      expect(errors(plan([{ ...pay, amount }])).length).toBeGreaterThan(0);
  });

  it('rechaza campos que faltan o sobran, y la salida que no es un plan', () => {
    expect(errors(plan([{ type: 'wait', wait_for: 'nadie', reason: 'x' }])).length).toBeGreaterThan(0);
    expect(errors(plan([{ ...msg, extra: 1 }])).length).toBeGreaterThan(0);
    expect(errors({ wants_now: 'x' }).length).toBeGreaterThan(0);
    expect(errors('hola').length).toBeGreaterThan(0);
  });

  it('el mensaje a la clienta tiene que ir último en su tramo', () => {
    const e = errors(plan([msg, pay]));
    expect(e).toEqual([expect.stringMatching(/mensaje a la clienta.*último/i)]);
    expect(errors(plan([msg, msg])).length).toBe(1);
    expect(errors(plan([msg, { type: 'team_message', to: 'Ana', text: 'x' }, wait])).length).toBe(1);
  });

  it('un mensaje antes de un wait, con pasos después del wait, es válido', () => {
    expect(validatePlan(plan([pay, msg, wait, pay, msg])).ok).toBe(true);
    expect(validatePlan(plan([msg])).ok).toBe(true);
    expect(validatePlan(plan([msg, wait])).ok).toBe(true);
  });

  it('errores en español y reportados todos juntos', () => {
    const e = errors(plan([{ type: 'borrar_todo' }, { ...pay, amount: -1 }]));
    expect(e.length).toBeGreaterThanOrEqual(2);
    expect(e.every((x) => typeof x === 'string' && x.length > 0)).toBe(true);
  });

  describe('S8 ítem 2: sin guía ni plazo de despacho en el mensaje a la clienta', () => {
    const say = (text: string) => plan([{ type: 'customer_message', text }]);
    it.each(['te pasamos la guía en cuanto salga', 'en breve se despacha', 'sale mañana', 'sale el lunes', 'despachamos el martes'])('rechaza %j', (t) => {
      expect(errors(say(t)).join(' ')).toMatch(/Paso 1/);
    });
    it.each(['ya la pasamos a despacho', 'listo, ya cargué tu pago 💕', 'te aviso apenas lo confirme'])('acepta %j', (t) => {
      expect(validatePlan(say(t)).ok).toBe(true);
    });
    it('solo mira los mensajes a la clienta', () => {
      expect(validatePlan(plan([{ type: 'team_message', to: 'Ana', text: 'sale mañana?' }])).ok).toBe(true);
    });
  });

  describe('S8 ítem 3: una sola consulta (panel primero)', () => {
    const q = { type: 'panel_question', question: '¿video?' };
    const tm = { type: 'team_message', to: 'Ana', text: '¿hay video?' };
    it('panel_question + team_message en el mismo plan → inválido', () => {
      expect(errors(plan([q, tm])).join(' ')).toContain('panel');
    });
    it('panel_questions (respaldo) + team_message → inválido', () => {
      expect(errors(plan([tm], { panel_questions: [{ question: '¿video?' }] })).join(' ')).toContain('panel');
    });
    it('solo uno de los dos es válido', () => {
      expect(validatePlan(plan([q])).ok).toBe(true);
      expect(validatePlan(plan([tm])).ok).toBe(true);
    });
  });

  describe('S8: esperar al equipo exige una pregunta (threadErrors)', () => {
    const waitTeam = { type: 'wait', wait_for: 'team', reason: 'respuesta' };
    const facts = (pendingQuestion = false) => ({ messageIds: new Set<string>(), teamContacts: [{ name: 'Ana', phone: '1' }], pendingQuestion });
    const check = (steps: unknown[], over: Record<string, unknown> = {}, pending = false) => {
      const r = validatePlan(plan(steps, over));
      if (!r.ok) throw new Error(r.errors.join('|'));
      return threadErrors(r.plan, facts(pending));
    };
    it('wait team sin panel_question ni team_message → inválido', () => {
      expect(check([msg, waitTeam]).join(' ')).toContain('Paso 2: esperar al equipo sin preguntarle nada: agregá la pregunta al panel');
    });
    it.each([
      ['panel_question', [{ type: 'panel_question', question: '¿está armado?' }, msg, waitTeam], {}],
      ['team_message', [{ type: 'team_message', to: 'Ana', text: '¿está armado?' }, msg, waitTeam], {}],
      ['panel_questions', [msg, waitTeam], { panel_questions: [{ question: '¿está armado?' }] }],
    ])('wait team con %s → válido', (_n, steps, over) => {
      expect(check(steps as unknown[], over)).toEqual([]);
    });
    it('wait team sin pregunta nueva pero con una pendiente del plan anterior → válido', () => {
      expect(check([msg, waitTeam], {}, true)).toEqual([]);
    });
    it('wait customer no necesita pregunta', () => {
      expect(check([msg, wait])).toEqual([]);
    });
  });

  it.each(['salió el viernes 27', 'se despachó el 27/11', 'tu pedido ya salió el viernes 27 💕'])('S8: fecha pasada de despacho %j es válida', (t) => {
    expect(validatePlan(plan([{ type: 'customer_message', text: t }])).ok).toBe(true);
  });

  describe('S8 ítem 2 (endurecido): promesas de despacho/llegada y guía', () => {
    const say = (text: string) => plan([{ type: 'customer_message', text }]);
    const reject = ['saldrá mañana', 'Saldrá el lunes', 'se despachará el lunes', 'sale\nmañana', 'te lo mandamos el lunes', 'lo mandamos mañana', 'va a salir mañana', 'se va a despachar mañana', 'estará lista el martes', 'sale el 15/12', 'despachamos el 15', 'sale a la tarde', 'te llega el martes', 'llega mañana', 'te llega en 72hs', 'llega en 3 días', 'la recibís el martes', 'el código de rastreo', 'te mando el rastreo', 'el número de envío', 'el nro de seguimiento', 'te pasamos la gui\u0301a', 'sale ma\u006e\u0303ana'.replace('\u006e\u0303', 'n\u0303')];
    it.each(reject)('rechaza %j', (t) => {
      expect(errors(say(t)).join(' ')).toMatch(/Paso 1/);
    });
    const accept = ['salió el viernes 27', 'ya la pasamos a despacho', 'ya la pasamos a despacho hoy', 'hoy la pasamos a despacho', 'salió ayer', 'salió hace 2 días', 'Se despachó el martes', 'mañana te confirmo', 'mañana te confirmo si sale', 'seguía pendiente tu pago', 'te voy a guiar', 'tu pedido ya salió el viernes 27 💕'];
    it.each(accept)('acepta %j', (t) => {
      expect(validatePlan(say(t)).ok).toBe(true);
    });
  });

  describe('S8 ítem 2: pasado fechado vs promesa ambigua (primera persona del plural)', () => {
    const say = (text: string) => plan([{ type: 'customer_message', text }]);
    it.each(['lo despachamos el viernes 27', 'la mandamos el lunes 24 por correo', 'te lo enviamos ayer', 'lo despachamos el 27/11', 'te lo mandamos anteayer', 'lo despachamos la semana pasada', 'lo despachamos hace 3 días'])('acepta %j', (t) => {
      expect(validatePlan(say(t)).ok).toBe(true);
    });
    it.each(['despachamos el martes', 'te lo mandamos el lunes', 'despachamos el 15', 'lo mandamos mañana', 'despachamos en 2 días'])('rechaza %j', (t) => {
      expect(errors(say(t)).join(' ')).toMatch(/Paso 1/);
    });
  });
});

describe('team_task y acciones anunciadas (S9)', () => {
  const task = { type: 'manual', action: 'team_task', description: 'Sumar 4 musculosas beige a la bolsa y armar la boleta', details: { bolsa: 'g7', cantidad: 4 } };
  const real = 'Te sumo 4 musculosas beige a la bolsa. Dejame armarte la boleta actualizada y te la paso.';

  it('team_task válido se acepta (con y sin details)', () => {
    expect(validatePlan(plan([task, msg, wait])).ok).toBe(true);
    expect(validatePlan(plan([{ type: 'manual', action: 'team_task', description: 'Llamar a la clienta' }, msg, wait])).ok).toBe(true);
  });

  it('team_task con descripción vacía, sin descripción o con details inválidos se rechaza', () => {
    expect(errors(plan([{ ...task, description: '' }])).length).toBeGreaterThan(0);
    expect(errors(plan([{ type: 'manual', action: 'team_task' }])).length).toBeGreaterThan(0);
    expect(errors(plan([{ ...task, details: { a: { b: 1 } } }])).length).toBeGreaterThan(0);
  });

  it('el caso real: anuncia sumar productos sin ningún paso que lo haga → inválido, en español', () => {
    const e = errors(plan([{ type: 'customer_message', text: real }, wait]));
    expect(e).toEqual(['Paso 1: el mensaje a la clienta anuncia una acción ("te sumo") pero el plan no tiene ningún paso manual o backoffice_change que la haga: agregá un team_task con lo que el equipo tiene que hacer']);
  });

  it('el mismo mensaje con un team_task o un backoffice_change en el plan → válido', () => {
    expect(validatePlan(plan([task, { type: 'customer_message', text: real }, wait])).ok).toBe(true);
    expect(validatePlan(plan([{ type: 'backoffice_change', action: 'create_ticket', ticket_type: 't', summary: 's' }, { type: 'customer_message', text: real }, wait])).ok).toBe(true);
  });

  it.each(['Te agrego un talle M.', 'Te armo la boleta.', 'te cambio el talle', 'Te anulo el pedido', 'Te cancelo la compra', 'Te reservo uno', 'Te separo dos', 'Te modifico la dirección', 'Te cargo el pago', 'TE SUMO 2'])(
    'anuncia %p sin paso → inválido',
    (text) => expect(errors(plan([{ type: 'customer_message', text }, wait])).join(' ')).toContain('anuncia una acción'),
  );

  it.each(['¿Querés que te sume 4 musculosas?', 'Si querés te las sumo a la bolsa.', 'Si querés te armo la boleta y listo', 'Querés que te cambie el talle?', 'Estoy averiguando el stock, te aviso.'])(
    'oferta o pregunta %p → válido sin paso',
    (text) => expect(validatePlan(plan([{ type: 'customer_message', text }, wait])).ok).toBe(true),
  );

  it.each(['Te las sumo a la bolsa.', 'Te lo cambio por un M.', 'Te la anulo hoy.', 'Te los agrego.', 'Te sumo las 4, ¿te parece?', 'Te sumo las 4, ¿ok?', 'Te las agrego, te parece?'])(
    'anuncio con pronombre o con una pregunta de confirmación %p sin paso → inválido',
    (text) => expect(errors(plan([{ type: 'customer_message', text }, wait])).join(' ')).toContain('anuncia una acción'),
  );

  it.each(['Si querés te las sumo a la bolsa.', '¿Te las sumo?', 'te las sumo?', '¿Querés que te lo cambie?'])(
    'oferta o pregunta con pronombre %p → válido sin paso',
    (text) => expect(validatePlan(plan([{ type: 'customer_message', text }, wait])).ok).toBe(true),
  );
});

